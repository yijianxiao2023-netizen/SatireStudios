/** 16-bit stereo WAV from planar samples (all left, then all right). */
export function encodeWav(pcm, rate) {
  const n = pcm.length / 2;
  const view = new DataView(new ArrayBuffer(44 + n * 4));
  const text = (at, s) => { for (let i = 0; i < s.length; i += 1) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + n * 4, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, n * 4, true);
  const out = new Int16Array(view.buffer, 44);
  for (let i = 0; i < n; i += 1) {
    out[i * 2] = Math.max(-1, Math.min(1, pcm[i])) * 32767;
    out[i * 2 + 1] = Math.max(-1, Math.min(1, pcm[n + i])) * 32767;
  }
  return view.buffer;
}
