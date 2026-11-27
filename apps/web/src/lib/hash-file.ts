// Browser-only: the SHA-256 of a mix file, read in 2 MB slices so a 500 MB WAV never freezes the tab (#170). Each
// slice's read is async, so the tab runs between slices; no setTimeout yield, which a background tab would clamp to
// 1 s per slice (minutes for a big file). Never throws: a file the browser can't read returns null, and the upload stops
// there ("Couldn't read the file"), since the upload URL needs the hash.
import { Sha256 } from "./sha256";

const CHUNK_BYTES = 2 * 1024 * 1024;

export async function hashFile(file: Blob): Promise<string | null> {
  try {
    const hash = new Sha256();
    for (let at = 0; at < file.size; at += CHUNK_BYTES) {
      hash.update(new Uint8Array(await file.slice(at, at + CHUNK_BYTES).arrayBuffer()));
    }
    return hash.digestHex();
  } catch (e) {
    console.warn("couldn't hash the mix", e);
    return null;
  }
}
