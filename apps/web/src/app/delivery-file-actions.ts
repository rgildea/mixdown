"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { getSessionUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { isSha256Hex } from "@/lib/sha256";
import { presignUpload, statObject } from "@/lib/r2";
import { sweepRemovedFiles } from "@/lib/delivery-files";
import { deleteFromStorageSoon, reserveStorage } from "@/lib/storage";
import { UPLOAD_EXPIRED } from "@/lib/storage-rules";
import { after } from "next/server";
import {
  checkDeliveryFile,
  DELIVERY_FILE_TOO_BIG,
  DELIVERY_FILE_TYPE,
  deliveryFilePrefix,
  isDeliveryFileKey,
  replacedBytes,
} from "@/lib/delivery-file-rules";
import type { Resigned, Result } from "@/app/projects/upload-actions";

// Extra files in a delivery (#358, ADR 0025), uploaded from the release page like a mix (ADR 0003): hash in the browser,
// a presigned PUT signed with the SHA-256 (60 minutes: up to 2 GB), re-signed for the same key on a retry (#21), then a
// finish that checks the stored object and adds it through add_delivery_file. Any type: stored and signed as
// application/octet-stream, and only ever downloaded (`Content-Disposition: attachment`, download_delivery_item).
// Server Actions are public endpoints with untrusted arguments: each one checks the session, the project (in the
// caller's own workspace, as uploads do) and every value; the database decides the caps and who may write.

const fail = (error: string, retryable = false) => ({ ok: false as const, error, retryable });
const failRestart = (error: string) => ({ ok: false as const, error, retryable: true, restart: true });
const PUT_SECONDS = 60 * 60;

/** A project the current user may add files to: visible through RLS AND in the user's own workspace. */
async function ownProject(projectId: unknown) {
  if (typeof projectId !== "string" || !isUuid(projectId)) return null;
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const { data } = await (await createClient())
    .from("projects")
    .select("id, workspace_id")
    .eq("id", projectId)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  return data;
}

/** The project's list (removed files left out), for the early 20 GB check; null if it couldn't be read. */
async function listed(projectId: string) {
  const { data, error } = await (await createClient())
    .from("delivery_files")
    .select("file_name, size_bytes")
    .eq("project_id", projectId)
    .is("removed_at", null);
  if (error) {
    console.error("delivery files: list", error.code, error.message);
    return null;
  }
  return data.map((f) => ({ name: f.file_name, size: f.size_bytes }));
}

type FileInput = { projectId: string; filename: string; size: number; sha256: string };

/** Starts an upload: the key and a PUT signed with the file's size and SHA-256. */
export async function createDeliveryFileUrl(
  input: FileInput,
): Promise<Result<{ url: string; key: string; contentType: string; checksum: string }>> {
  const shape = checkDeliveryFile({ name: input?.filename, size: input?.size });
  if (!shape.ok) return fail(shape.error);
  if (!isSha256Hex(input.sha256)) return fail("Invalid upload.");
  const project = await ownProject(input.projectId);
  if (!project) return fail("Project not found.");
  const files = await listed(project.id);
  if (!files) return fail("Couldn't start the upload. Try again.", true);
  // Early and friendly: add_delivery_file decides, after the upload.
  const sum = files.reduce((n, f) => n + f.size, 0) - replacedBytes(files, input.filename);
  const cap = checkDeliveryFile({ name: input.filename, size: input.size }, sum);
  if (!cap.ok) return fail(cap.error);

  const key = `${deliveryFilePrefix(project)}${randomUUID()}`;
  // Room in the workspace, reserved before anything is signed (ADR 0027): the database decides.
  const reserved = await reserveStorage([{ key, size: input.size }], input.size);
  if (!reserved.ok) return reserved;
  try {
    const { url, checksum } = await presignUpload(key, DELIVERY_FILE_TYPE, input.size, input.sha256, { expiresIn: PUT_SECONDS });
    return { ok: true, url, key, contentType: DELIVERY_FILE_TYPE, checksum };
  } catch (e) {
    console.error("createDeliveryFileUrl:", e);
    return fail("Couldn't start the upload. Try again.", true);
  }
}

/**
 * A failed PUT, signed again for the SAME key (#21, ADR 0003 step 3), with `If-None-Match: *`: the key must be one of
 * this project's, no delivery file may hold it, and an object already there (a PUT whose response was lost) comes back
 * as `stored`.
 */
export async function resignDeliveryFile(input: FileInput & { key: string }): Promise<Result<{ original: Resigned }>> {
  const shape = checkDeliveryFile({ name: input?.filename, size: input?.size });
  if (!shape.ok) return fail(shape.error);
  if (!isSha256Hex(input.sha256)) return fail("Invalid upload.");
  const project = await ownProject(input.projectId);
  if (!project) return fail("Project not found.");
  if (!isDeliveryFileKey(input.key, project)) return fail("Invalid upload.");
  const { data: holder, error } = await (await createClient())
    .from("delivery_files")
    .select("id")
    .eq("object_key", input.key)
    .maybeSingle();
  if (error) {
    console.error("resignDeliveryFile: lookup", error.code, error.message);
    return fail("Couldn't start the upload. Try again.", true);
  }
  if (holder) return fail("This upload is already saved.");
  // A re-sign keeps its reservation live (ADR 0027): refused once the worker has it, so "Try again" starts over.
  const reserved = await reserveStorage([{ key: input.key, size: input.size }], input.size);
  if (!reserved.ok) return reserved;
  try {
    if (await statObject(input.key)) return { ok: true, original: { stored: true } };
    const signed = await presignUpload(input.key, DELIVERY_FILE_TYPE, input.size, input.sha256, {
      ifNoneMatch: true,
      expiresIn: PUT_SECONDS,
    });
    return { ok: true, original: { ...signed, contentType: DELIVERY_FILE_TYPE } };
  } catch (e) {
    console.error("resignDeliveryFile:", e);
    return fail("Couldn't start the upload. Try again.", true);
  }
}

/** Finishes an upload: the stored object must be exactly the file the URL was signed for, then the database adds it. */
export async function finishDeliveryFile(input: FileInput & { key: string }): Promise<Result<object>> {
  const shape = checkDeliveryFile({ name: input?.filename, size: input?.size });
  if (!shape.ok) return fail(shape.error);
  if (!isSha256Hex(input.sha256)) return fail("Invalid upload.");
  const project = await ownProject(input.projectId);
  if (!project) return fail("Project not found.");
  if (!isDeliveryFileKey(input.key, project)) return fail("Invalid upload.");

  let stored;
  try {
    stored = await statObject(input.key);
  } catch (e) {
    console.error("finishDeliveryFile: stat failed", e);
    return fail("Couldn't confirm the upload. Try again.", true);
  }
  if (!stored) return failRestart("The upload didn't reach storage. Try again.");
  if (stored.size !== input.size || stored.contentType !== DELIVERY_FILE_TYPE || !stored.sha256 || stored.sha256 !== input.sha256) {
    console.error("finishDeliveryFile: mismatch", { key: input.key, stored, expectedSize: input.size });
    return failRestart("The uploaded file doesn't match. Choose the file again.");
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("add_delivery_file", {
      p_project_id: project.id,
      p_object_key: input.key,
      p_file_name: input.filename,
      p_size: input.size,
      p_sha256: stored.sha256,
    })
    .maybeSingle();
  if (error) {
    // Refused for good. The object stays counted until the worker's check of abandoned uploads deletes it (ADR 0027).
    if (error.code === DELIVERY_FILE_TOO_BIG) return fail(`${input.filename} doesn't fit. ${error.message}.`);
    // The reservation is gone (the worker took the abandoned upload): start over under a new key.
    if (error.code === UPLOAD_EXPIRED) return failRestart("This upload took too long and has expired. Try again.");
    // Another file of the same name was added at the same moment: trying again replaces it.
    if (error.code === "23505") return fail("A file of the same name was just added. Try again to replace it.", true);
    if (error.code === "42501") return fail("Project not found.");
    console.error("finishDeliveryFile:", error.code, error.message);
    return fail("Couldn't save the upload. Try again.", true);
  }
  await sweepRemovedFiles(project.id); // retries a cleanup that failed after a release or withdraw
  // A replaced file's object is in the ledger now (ADR 0027): the worker deletes it.
  if (data?.replaced_key) after(deleteFromStorageSoon);
  return { ok: true };
}

/** Remove: `{ fileId }`. Deleted, or kept for the active delivery that lists it and left out of the next release. */
export async function removeDeliveryFile(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const { fileId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof fileId !== "string" || !isUuid(fileId)) return { ok: false, error: "Invalid request." };
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Sign in again." };
  const supabase = await createClient();
  const { data: file } = await supabase.from("delivery_files").select("project_id").eq("id", fileId).maybeSingle();
  const { data, error } = await supabase.rpc("remove_delivery_file", { p_file_id: fileId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "You can't remove this file." };
    console.error("removeDeliveryFile:", error.code, error.message);
    return { ok: false, error: "Couldn't remove the file. Try again." };
  }
  if (file) await sweepRemovedFiles(file.project_id); // retries a cleanup that failed after a release or withdraw
  // The deleted file's object is in the ledger now (ADR 0027): the worker deletes it.
  if (data) after(deleteFromStorageSoon);
  refresh();
  return { ok: true };
}
