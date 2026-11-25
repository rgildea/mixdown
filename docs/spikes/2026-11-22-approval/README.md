# Spike: product design for approval (#95)

> **Amended 2026-11-23 (#85, PR #175):** approvers are now guests with a personal approver link, not an email
> sign-in. Decisions 3, 4 and 14 and the invite/sign-in parts of frames 2 and 5 are superseded; see ADR 0015.
>
> **2026-11-25: the whole approver model here is superseded by ADR 0020** (anyone with the review link submits a review: approve or request changes per track). Kept for the record.

Date: 2026-11-22 · Worked through with Ryan in a project thread · Blocks #93 · Data and security rules: ADR 0015

## Question
What does "approved" mean on a song that keeps getting new versions, who may approve, and how do the
**current** (#90, the engineer's pointer) and **approved** (the client's pointer) markers show side by side?

## Decisions (Ryan, 2026-11-22)

| # | Decision |
|---|---|
| 1 | **An approval is a fact about a version, and nothing the engineer does later erases it.** A new upload, or "Make vN current", keeps the approval and shows the gap: "Approved v3 · v4 in review". No auto-unapprove, no warn-and-confirm. |
| 2 | **Only the current version can be approved.** Approving it replaces the previous approval as the song's approved version; the history keeps both. |
| 3 | **Listeners aren't approvers.** For a band, one point of contact's approval is the one that counts. Each song has **one approver**, invited by email by the engineer, who **signs in** to approve. Everyone else on the share link sees the status but has no Approve control. |
| 4 | **Engineers can invite approvers from the app** (new scope). Pre-private-beta this is Ryan's own testing; in private beta, engineers may invite their real stakeholders. |
| 5 | **Approval is per song.** A project counts as approved when all its songs are; no project-level flag for now (#89). |
| 6 | **No "Request changes" button in #93.** Comments are the request. A `later` issue can design rounds. |
| 7 | **Markers.** The share link keeps playing current. Approved gets a green **Approved** tag beside the amber **Current** tag (picker trigger and options); a version that is both shows only Approved. Song list tag: Approved / In review; status line under the song title: "Approved v3 by R.S. · Nov 21 · In review v4". |
| 8 | **Approve step:** a confirm dialog naming the version, "approving as", and the open comment count (once resolve, #115, exists). Unresolved comments never block approval. |
| 9 | **Withdraw:** only the approver can withdraw, back to In review; both entries stay in the history. The engineer can't clear an approval. Changing the approver keeps it, marked as a former approver's, until a newer version is approved; a removed approver can't withdraw. |
| 10 | **Record:** approver name and email, time, version, SHA-256 of the file. The hash is computed in the uploader's browser next to the peaks (ADR 0010), so audio never goes through the server; it is the engineer's browser that vouches for it. |
| 11 | **Emails** (built after the email ADR, #120): the engineer on approve and withdraw; the approver on invite and when the version they'd approve changes ("v4 is ready for your approval"). |
| 12 | **Words:** "Approve", "Approved", "In review". "Final" only in the confirm text; no "sign-off" in the app. |
| 13 | **Later, not now:** many approvers where any one may approve (still one approved flag per song) is a lifted limit, not a redesign. Consensus is out of scope; if it ever comes, the song's approved pointer becomes a cached result of a rule over the approvals log. No UI for either now. |
| 14 | **Invites:** the guard trigger refuses password signups, so the app can allowlist an approver before their account exists without the service-role key (ADR 0015, option A). |

Mockups below approved by Ryan (2026-11-22, project thread).

### Also decided (Ryan, 2026-11-22)
- **`success-line` token** for the Approved tag's border: dark `#2f5c42`, light `#a9d3b8`. Added to `globals.css` and
  `docs/design-system.md` by the story that first shows the tag.
- **Changing the approver keeps the existing approval**; the new approver approves from the current version on.

## States

```mermaid
stateDiagram-v2
  [*] --> NoApprover
  NoApprover --> Invited: engineer invites approver (email)
  Invited --> InReview: approver signs in
  Invited --> NoApprover: engineer cancels invite
  InReview --> Approved: approver approves the current version
  Approved --> ApprovedWithGap: new upload / "Make vN current" (approval kept)
  ApprovedWithGap --> Approved: approver approves the new current version (replaces vN)
  ApprovedWithGap --> Approved: engineer makes the approved version current again
  Approved --> InReview: approver withdraws
  ApprovedWithGap --> InReview: approver withdraws
  note right of ApprovedWithGap: "Approved v3 · v4 in review"
```

Every transition into or out of Approved writes a row to the approvals log. Changing the approver keeps the
current state.

## Screens (mockups)
`mock.html` renders every frame in both themes; PNGs alongside (`*-dark.png`, `*-light.png`).

| Frame | File | What it shows |
|---|---|---|
| 1 | `song-page-gap` | Engineer song page: status line under the title; picker with Current on v4, Approved on v3 |
| 2 | `approver-panel` | "Approver" card below Share: invite form (name, email); then the approver with the approval history |
| 3 | `listen-approver` | `/listen` signed in as the approver: "v4 is ready for your approval" band, **Approve v4** as the view's one primary |
| 4 | `listen-approved` | `/listen` on the approved version: "You approved v4 · Nov 22, 18:02", **Withdraw approval** link |
| 5 | `listen-others` | `/listen` for everyone else: status only ("waiting on Rae S."), plus "Rae S.? Sign in to approve" |
| 6 | `approve-dialog` | Confirm: version, approving as, open comments |
| 7 | `song-list` | Song list tags: Approved (+ "v4 in review"), In review, none (no approver) |

## What changes in #93
Replace "approvers can approve the most recent version" with decision 2, add decisions 1, 3, 7–12, link this doc
and ADR 0015, and depend on ADR 0015 instead of #85 (the wider role matrix stays in #85). The data sketch
becomes ADR 0015's tables. Emails move to a follow-up behind #120. Proposed split:
1. Approver invite + sign-in (ADR 0015 migration, approver card, pgTAP + raw-API tests).
2. Approve / withdraw + markers (approvals log, pointer, tags, status lines, dialog).
3. File checksum at upload (could ride with 2).
4. Approval emails (after #120).
