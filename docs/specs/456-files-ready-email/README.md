# #456 "Files are ready" email: mockups

Control room mockups for the files-ready email (ADR 0014 point 12, accepted in PR #587). `mock.html` renders every frame
(`?theme=dark|light`); each PNG is one frame, `<frame>-<theme>.png`. Emails are drawn with the app's tokens so both themes
show; the real email uses inline light values plus a dark media query, as the other emails do. Names follow #541's
walk-through (Paper Lanterns, Northside Studio, J.M.). Status: **approved as drawn (RG, 2026-12-08), the four calls included.**

## The email
- **Release** (`456-email`): subject and heading "Your files for Paper Lanterns are ready"; "From Northside Studio · 5
  tracks and 2 extra files, 30 MB"; each track with the file being delivered, then the extra files; one button, **Open
  your files**, to the live review link. No download links, versions or checksums.
- **Unpaid** (`456-unpaid`): "…are ready once paid", plus "The files unlock once Northside Studio marks your payment as
  received." Marking paid sends the release wording.
- **Subjects** (`456-subjects`): the cases side by side, including withdraw (no email).
- **Phone** (`456-phone`), drawn as a re-release ("Updated files for Paper Lanterns are ready").
- **Plain text** (`456-plain`).

## Around it
- **Opt-in** (`456-optin`): only the words change. "Want an email when there's a new version or your files are ready?
  Email me"; field label "Email for new versions and files"; on: "You'll get an email about new versions and your files";
  B keeps its heading and adds "…and when your files are ready".
- **Share dialog** (`456-share`): "New-version emails" becomes **Client emails**.
- **Unsubscribe** (`456-unsub`): "Stop emails about Paper Lanterns?"
- **Released panel** (`456-released`, #584): "Mixdown emails the 1 address that asked (j…@…) about 10 minutes after
  release; tell anyone else yourself"; unpaid: "…that they're ready once paid, and again when you mark it paid"; none:
  "Nobody asked for emails, so tell J.M. yourself."
- **Terms and privacy** (#222), text only: "If you ask for new-version emails" becomes "If you ask for emails about new
  versions and files"; the "emails you'd expect" list adds "your files are ready"; the removal line says "An address
  for client emails".

## Calls made in the drawing (RG to confirm)
1. An **unpaid re-release** combines two subjects: "Updated files for Paper Lanterns are ready once paid".
2. An **Updated** email lists the whole delivery, not what changed (deliveries keep no diff).
3. The Released panel doesn't say whether the email **has gone** (the send log keeps only address hashes), so its line
   is timeless: "about 10 minutes after release".
4. The share dialog's list heading becomes **Client emails**.
