// "Client says they've paid" email (#728, ADR 0014 point 13).
import { expect, test } from "@playwright/test";
import { paymentClaimedSubject, renderPaymentClaimedEmail } from "../src/lib/email-templates";

const URL = "https://mixdown.test/projects/p1/delivery";

test("the subject names the client, or says your client", () => {
  expect(paymentClaimedSubject("Night drive", { name: "J.M." })).toBe("J.M. says they've paid for Night drive");
  expect(paymentClaimedSubject("Night drive", { name: null })).toBe("Your client says they've paid for Night drive");
});

test("it says the files are still locked and links to the Delivery page only", () => {
  const mail = renderPaymentClaimedEmail({ project_title: "Night drive", studio: "Studio A", claim: { name: "J.M." } }, URL);
  for (const part of [mail.text, mail.html]) {
    expect(part).toContain("The files are still locked.");
    expect(part).toContain("mark the delivery paid");
    expect(part).toContain(URL);
    expect(part).toContain("member of Studio A");
    expect(part).not.toContain("/s/");
  }
});

test("the client's name and the project title are escaped", () => {
  const { html } = renderPaymentClaimedEmail({ project_title: "<b>Mix</b>", studio: null, claim: { name: '<img src="x">' } }, URL);
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<b>Mix");
  expect(html).toContain("&lt;img");
});
