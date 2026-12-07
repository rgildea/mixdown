# Mockups: mark a delivery paid (#94)

- Date: 2026-12-07 (Sprint 12, epic #527). Status: **approved** (RG, 2026-12-07): as drawn, and a paid delivery carries over to a re-release that requires payment (decision 1, recommended).
- Follows ADR 0025 (`deliveries.paid_at`, `paid_marked_by`; the studio marks it paid by hand, unmarking allowed and
  logged) and the approved #528 pass (delivery page B, the client's "Ready once paid" Files card, built in #359).
- Every frame in dark and light, desktop (1280) and phone (iPhone 13). Here: desktop in both themes and phone in dark,
  at half size in `frames/`. All four of each, full size: the project's Library, `94-mark-paid/`.
- Made with `scripts/mock-page.tsx` (copy to `apps/web/src/app/mock94/page.tsx`, `next dev -p 3094`) and
  `scripts/shots.js`: the real tokens and components with made-up data. No local stack needed. Copy is a proposal.

## Studio: the delivery page

| State | Frames |
| --- | --- |
| Released with Require payment, **waiting for payment**: an amber block under the meta line, **Mark as paid** is the page's one primary action. One click, no confirm (it can be undone). | [desktop dark](frames/94-unpaid-desktop-dark.png), [light](frames/94-unpaid-desktop-light.png), [phone](frames/94-unpaid-phone-dark.png) |
| **Paid**: "Marked paid Dec 6, 15:10 by R.G.", the client can download; **Mark as unpaid…** as a quiet link. | [desktop dark](frames/94-paid-desktop-dark.png), [light](frames/94-paid-desktop-light.png), [phone](frames/94-paid-phone-dark.png) |
| **Mark as unpaid…** confirm: downloads lock again, files already taken stay, the record keeps both changes. | [desktop dark](frames/94-unmark-desktop-dark.png), [light](frames/94-unmark-desktop-light.png), [phone](frames/94-unmark-phone-dark.png) |

A free delivery shows no payment block (as today).

## Studio: the project header

While a required delivery is unpaid, the header's **● Delivered** button reads **● Waiting for payment** with an amber
dot, and the meta line's tag reads "Delivered Dec 6 · waiting for payment", so an unpaid delivery is visible without
opening it. Once paid, both go back to what #103 shows.
[unpaid desktop dark](frames/94-header-unpaid-desktop-dark.png), [light](frames/94-header-unpaid-desktop-light.png),
[phone](frames/94-header-unpaid-phone-dark.png); [paid desktop dark](frames/94-header-paid-desktop-dark.png),
[phone](frames/94-header-paid-phone-dark.png).

## Client

Nothing new to draw: unpaid is #359's **Ready once paid** card
([frame](../528-delivery/frames/359-client-paid-desktop-dark.png)); paid is the same Files card as a free release
([frame](../528-delivery/frames/359-client-released-desktop-dark.png)). The Share panel's "Not while the released files
wait for payment" hint (#427) clears once paid.

## Decisions for RG

1. **Release again after the client paid.** ADR 0025 makes the payment choice explicit at every release, so a re-release
   (a fixed master, an extra file) would lock a client who already paid. Recommendation: when the delivery being replaced
   was paid, the new one is **paid already** (carried over, shown as "Paid on the Dec 6 release"); otherwise unpaid.
   The other option: every release starts unpaid and the studio marks it again.
2. **The log.** "Unmarking is logged": each mark and unmark writes a row (who, when, paid or not) to a small
   `delivery_payments` table, members read only; the page shows the latest. The download log view (#360) can show them later.
3. **Left out:** an amount or payment method (ADR 0025 has no price), an email to the client on unlock (the
   files-ready email is #456), a payment provider (#361).
