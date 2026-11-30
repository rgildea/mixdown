// MD5 of an AIFF's PCM (#305, ADR 0021): the incremental hasher the AIFF copy uses, checked against Node's own MD5.
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { isMd5Hex, Md5 } from "../src/lib/md5";

const node = (d: Uint8Array) => createHash("md5").update(d).digest("hex");
const ascii = (s: string) => new TextEncoder().encode(s);

test("known vectors (RFC 1321 test suite)", () => {
  expect(new Md5().digestHex()).toBe("d41d8cd98f00b204e9800998ecf8427e");
  expect(new Md5().update(ascii("abc")).digestHex()).toBe("900150983cd24fb0d6963f7d28e17f72");
  expect(new Md5().update(ascii("message digest")).digestHex()).toBe("f96b697d7cb7938d525a2f31aaf161d0");
  expect(
    new Md5().update(ascii("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).digestHex(),
  ).toBe("57edf4a22be3c955ac49da2e2107b67a");
});

test("lengths around the 64-byte block and the 56-byte padding boundary match Node", () => {
  for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 100_000]) {
    const d = randomBytes(n);
    expect(new Md5().update(d).digestHex(), `${n} bytes`).toBe(node(d));
  }
});

test("the same bytes give the same hash however they are split across updates", () => {
  const d = randomBytes(5000);
  for (const step of [1, 3, 63, 64, 65, 999, 4999]) {
    const h = new Md5();
    for (let i = 0; i < d.length; i += step) h.update(d.subarray(i, i + step));
    expect(h.digestHex(), `step ${step}`).toBe(node(d));
  }
});

test("a hasher can't be used after its digest", () => {
  const h = new Md5();
  h.digestHex();
  expect(() => h.update(ascii("x"))).toThrow();
  expect(() => h.digestHex()).toThrow();
});

test("isMd5Hex: 32 lowercase hex characters only", () => {
  expect(isMd5Hex("d41d8cd98f00b204e9800998ecf8427e")).toBe(true);
  expect(isMd5Hex("D41D8CD98F00B204E9800998ECF8427E")).toBe(false);
  expect(isMd5Hex("d41d8cd98f00b204e9800998ecf8427")).toBe(false);
  expect(isMd5Hex(null)).toBe(false);
});
