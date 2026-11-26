// SHA-256 of an upload (#170): the incremental hasher the browser runs in 2 MB slices, checked against Node's own
// SHA-256, the hex format rule the server and the database enforce, and the base64 form storage uses.
import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { isSha256Hex, Sha256, sha256Base64ToHex, sha256HexToBase64 } from "../src/lib/sha256";

const node = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
const ascii = (s: string) => new TextEncoder().encode(s);

test("known vectors (FIPS 180-4 examples)", () => {
  expect(new Sha256().digestHex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(new Sha256().update(ascii("abc")).digestHex()).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  expect(new Sha256().update(ascii("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).digestHex()).toBe(
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
});

test("lengths around the 64-byte block and the 56-byte padding boundary match Node", () => {
  for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000]) {
    const d = randomBytes(n);
    expect(new Sha256().update(d).digestHex(), `${n} bytes`).toBe(node(d));
  }
});

test("the same bytes give the same hash however they are split across updates", () => {
  const d = randomBytes(5000);
  for (const step of [1, 3, 63, 64, 65, 999, 4999]) {
    const h = new Sha256();
    for (let i = 0; i < d.length; i += step) h.update(d.subarray(i, i + step));
    expect(h.digestHex(), `step ${step}`).toBe(node(d));
  }
});

test("empty updates change nothing", () => {
  const d = randomBytes(100);
  expect(new Sha256().update(new Uint8Array()).update(d).update(new Uint8Array()).digestHex()).toBe(node(d));
});

test("2 MB slices of a 5 MB file (the browser's chunk size, with a short last slice) match Node", () => {
  const d = randomBytes(5 * 1024 * 1024 + 17);
  const h = new Sha256();
  for (let i = 0; i < d.length; i += 2 * 1024 * 1024) h.update(d.subarray(i, i + 2 * 1024 * 1024));
  expect(h.digestHex()).toBe(node(d));
});

test("a hasher can't be reused after its digest", () => {
  const h = new Sha256();
  h.digestHex();
  expect(() => h.digestHex()).toThrow();
  expect(() => h.update(ascii("x"))).toThrow();
});

test("isSha256Hex accepts only 64 lowercase hex characters", () => {
  expect(isSha256Hex(node(ascii("abc")))).toBe(true);
  expect(isSha256Hex("0".repeat(64))).toBe(true);
  expect(isSha256Hex("A".repeat(64))).toBe(false); // uppercase: the stored form is lowercase only
  expect(isSha256Hex("0".repeat(63))).toBe(false);
  expect(isSha256Hex("0".repeat(65))).toBe(false);
  expect(isSha256Hex("g".repeat(64))).toBe(false);
  expect(isSha256Hex(` ${"0".repeat(63)}`)).toBe(false);
  expect(isSha256Hex(`${"0".repeat(64)}\n`)).toBe(false); // `$` must not match before a trailing newline
  expect(isSha256Hex("")).toBe(false);
  expect(isSha256Hex(null)).toBe(false);
  expect(isSha256Hex(undefined)).toBe(false);
  expect(isSha256Hex(123)).toBe(false);
  expect(isSha256Hex(["0".repeat(64)])).toBe(false);
});

test("hex and storage's base64 checksum convert both ways, matching Node", () => {
  for (const d of [new Uint8Array(), ascii("abc"), randomBytes(1000)]) {
    const hex = node(d);
    const b64 = createHash("sha256").update(d).digest("base64");
    expect(sha256HexToBase64(hex)).toBe(b64);
    expect(sha256Base64ToHex(b64)).toBe(hex);
  }
});

test("sha256HexToBase64 refuses anything but a lowercase hex SHA-256", () => {
  expect(() => sha256HexToBase64("A".repeat(64))).toThrow();
  expect(() => sha256HexToBase64("0".repeat(63))).toThrow();
});

test("sha256Base64ToHex returns null for anything that isn't a base64 SHA-256", () => {
  const sha1 = createHash("sha1").update("abc").digest("base64"); // 20 bytes: another algorithm's checksum
  for (const bad of [undefined, null, "", sha1, "A".repeat(44), "A".repeat(43) + "!", `${"A".repeat(43)}=\n`, 42]) {
    expect(sha256Base64ToHex(bad), String(bad)).toBeNull();
  }
});
