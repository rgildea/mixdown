// What the Share dialog shows (#615), on the project page and from a row of the Projects page.
import { expect, test } from "@playwright/test";
import { shareDetails, versionEmailList } from "../src/lib/share-details-rules";

type Input = Parameters<typeof shareDetails>[0];
const AT = "2026-12-20T10:00:00Z";
const project: Input["project"] = { id: "p1", title: "Night drive", client_access: "listen", payment_required: false, first_shared_at: null };
const noLink: Input["link"] = { link: null, closed: false, revokedAt: null, versionEmails: [] };
const row = { id: "l1", token: "tok", client_message: null, clients_can_comment: true, expires_at: null, password_set_at: null };
const live: Input["link"] = { ...noLink, link: row };
const details = (over: Partial<Input> = {}) =>
  shareDetails({ project, clientName: "J.M.", link: noLink, delivery: null, baseUrl: "https://mixdown.test", ...over });

test("never shared: no link, comments on, and Get paid still to answer", () => {
  expect(details()).toEqual({
    projectId: "p1",
    projectTitle: "Night drive",
    clientName: "J.M.",
    url: null,
    linkId: null,
    message: null,
    clientsCanComment: true,
    closesAt: null,
    passwordOn: false,
    closed: false,
    revokedAt: null,
    filesReleased: false,
    versionEmails: [],
    access: { paid: null, access: "listen" },
    unpaidDelivery: false,
  });
});

test("a live link: its address on the site and its own settings", () => {
  const emails = [{ userId: "u1", email: "client@example.test", since: AT }];
  const link = { ...row, client_message: "Loud, please", clients_can_comment: false, password_set_at: AT };
  expect(details({ link: { ...live, link, versionEmails: emails } })).toMatchObject({
    url: "https://mixdown.test/s/tok",
    linkId: "l1",
    message: "Loud, please",
    clientsCanComment: false,
    passwordOn: true,
    closed: false,
    versionEmails: emails,
  });
});

test("a link past its closing date keeps its address and date, and says it's closed", () => {
  expect(details({ link: { ...live, link: { ...row, expires_at: AT }, closed: true } })).toMatchObject({
    url: "https://mixdown.test/s/tok",
    closesAt: AT,
    closed: true,
  });
});

test("a revoked link leaves only when it was revoked", () => {
  expect(details({ link: { ...noLink, revokedAt: AT } })).toMatchObject({ url: null, linkId: null, revokedAt: AT });
});

test("Get paid is unanswered until the first share, whatever the column's default says", () => {
  for (const payment_required of [true, false]) {
    expect(details({ project: { ...project, payment_required } }).access.paid).toBeNull();
    expect(details({ project: { ...project, payment_required, first_shared_at: AT } }).access.paid).toBe(payment_required);
  }
});

test("client access: each known value is kept, an unknown one is Listen only", () => {
  for (const access of ["listen", "open", "preview"]) {
    expect(details({ project: { ...project, client_access: access } }).access.access).toBe(access);
  }
  expect(details({ project: { ...project, client_access: "everything" } }).access.access).toBe("listen");
});

test("a delivery waits for payment only while payment is required and not marked paid", () => {
  const cases = [
    { payment: "required", paid_at: null, unpaid: true },
    { payment: "required", paid_at: AT, unpaid: false },
    { payment: "free", paid_at: null, unpaid: false },
  ];
  for (const { unpaid, ...delivery } of cases) {
    expect(details({ delivery })).toMatchObject({ filesReleased: true, unpaidDelivery: unpaid });
  }
});

test("version emails: one line per address, in any case, with the first date; rows without an address are left out", () => {
  expect(
    versionEmailList([
      { user_id: "u1", notify_email: "Client@example.test", notify_since: AT },
      { user_id: "u2", notify_email: "client@example.test", notify_since: "2026-12-21T10:00:00Z" },
      { user_id: "u3", notify_email: "other@example.test", notify_since: AT },
      { user_id: "u4", notify_email: null, notify_since: null },
    ]),
  ).toEqual([
    { userId: "u1", email: "Client@example.test", since: AT },
    { userId: "u3", email: "other@example.test", since: AT },
  ]);
});
