// The MP3 preview copy (#455, ADR 0025), for browsers that can't encode AAC. Placeholder until the LAME encoder is
// added: no copy, so the version shows "Preview copy missing".
export const encodeMp3: (
  channels: Float32Array[],
  sampleRate: number,
  onProgress: (fraction: number) => void,
) => Promise<Uint8Array[] | null> = async () => null;
