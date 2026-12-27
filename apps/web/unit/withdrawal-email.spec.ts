// The studio's email about withdrawn approvals (#349, ADR 0014 point 14).
import { expect, test } from "@playwright/test";
import { renderWithdrawalEmail, withdrawalLine, type EmailWithdrawnItem } from "../src/lib/email-templates";

const URL = "https://mixdown.test/projects/p1";
const item = (x: Partial<EmailWithdrawnItem> = {}): EmailWithdrawnItem => ({ n: 1, title: "Headlights", version_number: 2, client: "J.M.", withdrawn_by: null, ...x });

test("the line names one client, or counts them; a member's withdrawal isn't credited to the client", () => {
  expect(withdrawalLine([item()])).toBe("J.M. withdrew approval of Headlights");
  expect(withdrawalLine([item({ withdrawn_by: "A.L." })])).toBe("J.M.'s approval of Headlights was withdrawn");
  expect(withdrawalLine([item(), item({ n: 2 })])).toBe("J.M. withdrew 2 approvals");
  expect(withdrawalLine([item(), item({ client: "K.L." })])).toBe("2 approvals withdrawn");
  expect(withdrawalLine([item(), item({ n: 2, withdrawn_by: "A.L." })])).toBe("2 approvals withdrawn");
});

test("it lists each withdrawal and links to the project page only", () => {
  const mail = renderWithdrawalEmail(
    { project_title: "Night drive", studio: "Studio A", withdrawal: { no_longer_approved: false, items: [item(), item({ n: 2, title: "Overpass", withdrawn_by: "A.L." })] } },
    URL,
  );
  expect(mail.subject).toBe("Night drive: 2 approvals withdrawn");
  expect(mail.text).toContain("01 Headlights v2 · Approval withdrawn · J.M.\n");
  expect(mail.text).toContain("02 Overpass v2 · Approval withdrawn · J.M. · withdrawn by A.L.");
  for (const part of [mail.text, mail.html]) {
    expect(part).toContain(URL);
    expect(part).toContain("member of Studio A");
    expect(part).not.toContain("no longer fully approved");
    expect(part).not.toContain("/s/");
  }
});

test("it says when the project is no longer fully approved", () => {
  const mail = renderWithdrawalEmail({ project_title: "Night drive", studio: null, withdrawal: { no_longer_approved: true, items: [item()] } }, URL);
  for (const part of [mail.text, mail.html]) expect(part).toContain("Night drive is no longer fully approved.");
});

test("names and titles are escaped", () => {
  const { html } = renderWithdrawalEmail(
    { project_title: "<b>Mix</b>", studio: null, withdrawal: { no_longer_approved: true, items: [item({ client: '<img src="x">', title: "<i>One</i>" })] } },
    URL,
  );
  for (const raw of ["<img", "<b>Mix", "<i>One"]) expect(html).not.toContain(raw);
});
