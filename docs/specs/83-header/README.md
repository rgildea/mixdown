# #83 Site header on the client review page: mockups

Control room mockups for the Sprint 9 stretch story #83 (epic #362), both themes, desktop and phone. `mock.html`
renders every frame (`?theme=dark|light`); each PNG is one frame, named `83-<option>-<view>-<theme>.png`.
Status: **approved: option A, with both open questions as recommended (RG, 2026-12-02).** The B frames stay for the record.

Today the review link (`/review/{project}`), its approval record, the link's landing page and the "not available"
pages show only the Mixdown mark. A studio member who opens the link ("Preview as client", or a bookmark) has no way
back to the project and no sign out, and the page looks like a different site from the rest of the app.

## A (recommended): your own header for studio members, the mark for clients
- **Studio member** (`83-a-studio`, `83-a-phone-studio`): the same `SiteHeader` as Projects and Profile (mark to
  Projects, Profile, email, Sign out). Under it, a "Client preview" line with **Back to project**. The rest of the page
  is exactly what the client sees. Hidden when printing.
- **Client** (`83-a-client`, `83-a-phone-client`): the mark (not a link) with the same rule under it as every other
  page, nothing else. No sign out: a client's access is the browser session the link made, so signing out would end it
  and their comments would no longer be theirs to edit or delete. Never shows an email. The studio's name stays in the
  "From" line (#80).
- Same client bar on the approval record, the `/s/…` landing page and the not-available pages.

## B: one compact bar with a menu
- **Studio member** (`83-b-studio`): Back to project in the bar and an Account menu (email, Projects, Profile, Sign
  out). Shorter, but nothing says it's the client's page, and it's a second header to keep in step.
- **Client** (`83-b-client`, `83-b-leave`): their comment name opens a menu (Approval record, Terms and privacy, Leave
  this review…). Leave asks first, then ends the browser session.

## Open questions for RG
1. **DECIDED (RG, 2026-12-02): as recommended.** **Client sign out.** Recommendation: none (A). A shared-computer "Leave" (B) can be its own `later` story if a
   client asks.
2. **DECIDED (RG, 2026-12-02): as recommended.** **Where the preview line links.** Recommendation: Back to this project (not Projects), since that's where
   "Preview as client" was pressed.
