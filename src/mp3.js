import { Mp3Encoder } from "@breezystack/lamejs";

/** Turns one of our 16-bit stereo WAVs into a 192 kbps MP3. */
export async function wavToMp3(wav, onProgress) {
  const bytes = await wav.arrayBuffer();
  const rate = new DataView(bytes).getUint32(24, true);
  const both = new Int16Array(bytes, 44);
  const n = both.length / 2;
  const left = new Int16Array(n);
  const right = new Int16Array(n);
  for (let i = 0; i < n; i += 1) { left[i] = both[i * 2]; right[i] = both[i * 2 + 1]; }
  const encoder = new Mp3Encoder(2, rate, 192);
  const parts = [];
  const size = 1152;
  let rested = performance.now();
  for (let i = 0; i < n; i += size) {
    const chunk = encoder.encodeBuffer(left.subarray(i, i + size), right.subarray(i, i + size));
    if (chunk.length) parts.push(new Uint8Array(chunk));
    if (performance.now() - rested > 40) { // let the page breathe
      onProgress(i / n);
      await new Promise((r) => setTimeout(r, 0));
      rested = performance.now();
    }
  }
  const end = encoder.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: "audio/mpeg" });
}
