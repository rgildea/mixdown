"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { parseRelease } from "@/lib/delivery-rules";
import { sweepRemovedFiles } from "@/lib/delivery-files";

// Release files (#103, ADR 0025): release, withdraw, and mark paid, as Server Actions that save through the definer
// functions and call refresh() (ADR 0022). They are public endpoints with untrusted arguments: each checks the session
// and the input's shape; release_delivery, withdraw_delivery and mark_delivery_paid decide who may (studio members
// only), claim_delivery_paid lets only a client (#728), and these only turn their refusals into messages. Next checks the Origin. A delivery render is declared at
// upload (#585, finishUpload), so no action marks one after the fact.

export type DeliveryResult = { ok: true } | { ok: false; error: string };

const BAD = { ok: false as const, error: "Invalid request." };
const ENDED = { ok: false as const, error: "Your session ended. Sign in again." };

/** Release (or release again): `{ projectId, payment, versions: [{ trackId, versionId }] }`. */
export async function releaseDelivery(input: unknown): Promise<DeliveryResult> {
  const parsed = parseRelease(input);
  if (!parsed) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const { error } = await (await createClient()).rpc("release_delivery", {
    p_project_id: parsed.projectId,
    p_payment: parsed.payment,
    p_versions: parsed.versions,
  });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "You can't release this project's files." };
    // 22023: the tracks changed since the page loaded (or the payment choice is missing). Its message says which.
    if (error.code === "22023") return { ok: false, error: error.message };
    // Require payment on an Open project (#427): the form disables the choice; this is a race or the raw API.
    if (error.code === "MX402") return { ok: false, error: "To require payment, turn off “Allow downloads before release” in Share first." };
    console.error("releaseDelivery:", error.code, error.message);
    return { ok: false, error: "Couldn't release the files. Try again." };
  }
  // Extra files removed while the replaced delivery listed them go now (#358).
  await sweepRemovedFiles(parsed.projectId);
  refresh();
  return { ok: true };
}

/** Withdraw the active delivery: `{ deliveryId }`. */
export async function withdrawDelivery(input: unknown): Promise<DeliveryResult> {
  const { deliveryId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof deliveryId !== "string" || !isUuid(deliveryId)) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const supabase = await createClient();
  const { data: delivery } = await supabase.from("deliveries").select("project_id").eq("id", deliveryId).maybeSingle();
  const { error } = await supabase.rpc("withdraw_delivery", { p_delivery_id: deliveryId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "You can't withdraw this delivery." };
    if (error.code === "22023") {
      refresh();
      return { ok: false, error: "This delivery was already withdrawn or replaced." };
    }
    console.error("withdrawDelivery:", error.code, error.message);
    return { ok: false, error: "Couldn't withdraw the delivery. Try again." };
  }
  // Extra files removed while it listed them go now (#358).
  if (delivery) await sweepRemovedFiles(delivery.project_id);
  refresh();
  return { ok: true };
}

/** Mark the active Require payment delivery paid or unpaid (#94): `{ deliveryId, paid }`. Logged by the database. */
export async function markDeliveryPaid(input: unknown): Promise<DeliveryResult> {
  const { deliveryId, paid } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof deliveryId !== "string" || !isUuid(deliveryId) || typeof paid !== "boolean") return BAD;
  if (!(await getSessionUser())) return ENDED;
  const { error } = await (await createClient()).rpc("mark_delivery_paid", { p_delivery_id: deliveryId, p_paid: paid });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "You can't change this delivery." };
    if (error.code === "MX410") {
      refresh();
      return { ok: false, error: "This delivery was withdrawn or replaced." };
    }
    // MX402: unpaid again while clients can download before release (Open), which Require payment never pairs with.
    if (error.code === "MX402") return { ok: false, error: "Turn off “Allow downloads before release” in Share first." };
    // 22023: a free delivery has nothing to pay; the page never offers it.
    if (error.code === "22023") return { ok: false, error: "This delivery is a free download." };
    console.error("markDeliveryPaid:", error.code, error.message);
    return { ok: false, error: "Couldn't save. Try again." };
  }
  refresh();
  return { ok: true };
}

/** The client's "I've paid" (#728): `{ deliveryId }`. Tells the studio, once; it unlocks nothing. */
export async function claimDeliveryPaid(input: unknown): Promise<DeliveryResult> {
  const { deliveryId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof deliveryId !== "string" || !isUuid(deliveryId)) return BAD;
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Open the review link again." };
  const { error } = await (await createClient()).rpc("claim_delivery_paid", { p_delivery_id: deliveryId });
  if (error) {
    // The link was turned off, closed or got a new password since the page loaded.
    if (error.code === "42501") return { ok: false, error: "This link no longer has access. Ask the studio for a new one." };
    // Withdrawn, or released again (free, or as a new delivery): the refreshed card says which.
    if (error.code === "MX410" || error.code === "22023") {
      refresh();
      return { ok: false, error: "The studio changed this delivery. Check the files again." };
    }
    console.error("claimDeliveryPaid:", error.code, error.message);
    return { ok: false, error: "Couldn't tell the studio. Try again." };
  }
  refresh();
  return { ok: true };
}

/** The studio's "Payment hasn't arrived" (#728): `{ deliveryId }`. Clears the client's claim; emails nobody. */
export async function clearPaymentClaim(input: unknown): Promise<DeliveryResult> {
  const { deliveryId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof deliveryId !== "string" || !isUuid(deliveryId)) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const { error } = await (await createClient()).rpc("clear_payment_claim", { p_delivery_id: deliveryId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "You can't change this delivery." };
    if (error.code === "MX410") {
      refresh();
      return { ok: false, error: "This delivery was withdrawn or replaced." };
    }
    console.error("clearPaymentClaim:", error.code, error.message);
    return { ok: false, error: "Couldn't save. Try again." };
  }
  refresh();
  return { ok: true };
}
