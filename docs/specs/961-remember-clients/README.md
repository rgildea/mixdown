# Remember a client across devices (spike #961)

- Date: 2026-12-29 (Sprint 22, epic #973). Mockups and a throwaway prototype, no app code.
- Result: [ADR 0034](../../adr/0034-client-accounts.md), **Accepted** 2026-12-29. It answers the issue's twelve questions.

## Mockups
The real pages on the local stack, with the new parts drawn in (`scripts/`). Copy is a proposal.

| | Desktop | Phone |
|---|---|---|
| Landing page for each visitor, and signing in | [dark](frames/landing-desktop-dark.webp), [light](frames/landing-desktop-light.webp) | [dark](frames/landing-phone-dark.webp), [light](frames/landing-phone-light.webp) |
| The offer, after a review is sent | [dark](frames/offer-desktop-dark.webp), [light](frames/offer-desktop-light.webp) | [dark](frames/offer-phone-dark.webp), [light](frames/offer-phone-light.webp) |
| A second device, before and after signing in | [dark](frames/second-device-desktop-dark.webp), [light](frames/second-device-desktop-light.webp) | [dark](frames/second-device-phone-dark.webp), [light](frames/second-device-phone-light.webp) |
| The email | [dark](frames/email-desktop-dark.webp), [light](frames/email-desktop-light.webp) | [dark](frames/email-phone-dark.webp), [light](frames/email-phone-light.webp) |
| The approval record | [dark](frames/record-desktop-dark.webp), [light](frames/record-desktop-light.webp) | [dark](frames/record-phone-dark.webp), [light](frames/record-phone-light.webp) |

Not drawn: the sign-in dialog opened from the name field (the landing page's two steps in our usual dialog), the
password link's landing (the same line under its button), and the Delete account confirmation.

## Prototype
[`prototype/proto.sql`](prototype/proto.sql) is the database half of the ADR.
[`prototype/probe.mts`](prototype/probe.mts) drives it through the raw Auth and REST APIs on the local stack, with "Confirm
email" on as in production. All 34 checks passed on 2026-12-29:

- **Registering** keeps the user id, the name and the comments, and makes no studio.
- **Signing in on a second device** reaches the same account, and the first device stays signed in.
- **A review asking for changes** goes through from the phone when the comment came from the laptop. Today it is refused.
- **What a guest did moves over** once, only with the secret and only to a signed-in account. Play times add up.
- **Refused:** creating an account with an uninvited address (by password or by link), a client password, a second
  address, and accepting the Terms or making a profile, a workspace or a project as a client.
- **Deleting the account** leaves the approval, with its name and no user.

Also found:
- With "Confirm email" off, Supabase makes a guest permanent without sending a code. The prototype's guard refuses that,
  because it looks for a code that was sent.
- Two guests asking for one address: the first to type a code gets it, and the other's code fails. The page should then
  offer a new code, which signs them in.
- The sign-in email can show only a code when it is asked for from a review page and keep the engineers' link otherwise:
  the template can tell by the return address.
- The database tests still hold: with the prototype in place, 4 of 1,808 fail. Two look for the guard's old
  wording (the change is still refused) and two want the prototype's functions documented.

## Not checked
- **Real phones.** The issue asks for a link and a code to be tried on an iPhone and an Android phone. RG chose to do that
  with the first build story (#434). The case for a code doesn't rest on that test (ADR point 5), but whether the phone
  fills the code in, and whether the page is still there after a trip to the mail app, does need one. Until then the
  build must keep the "type the code" step across a reload.
- **The hosted project:** its email limits and its code length (#976).
- A client who is later invited getting a studio (ADR point 23): the prototype doesn't change `invite_user`. The probe
  only shows that they have none before that.
- The own-studio exception (ADR point 15): written, not tried.
- Moving an address for updates, and email waiting to be sent, along with a guest's access. The prototype leaves both out.
