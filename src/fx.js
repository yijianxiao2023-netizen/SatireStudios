// Quick effects: remix any song without the AI model.
const RATE = 48000;
export const EFFECTS = {
  "Slowed + reverb": { speed: 0.84, reverb: 0.5, seconds: 3.4, top: 9000, bass: 2 },
  "Sped up": { speed: 1.24, treble: 1.5 },
  "Lo-fi tape": { speed: 0.94, top: 3600, low: 90, reverb: 0.12, seconds: 1.1, wow: true, crackle: true, drive: 1.6 },
  "Big hall": { speed: 1, reverb: 0.65, seconds: 4 },
  "Bass boost": { speed: 1, bass: 9, drive: 1.3 },
};

/** `source` is planar 48 kHz stereo. */
export async function applyEffect(song, source, { signal, onStatus }) {
  const fx = EFFECTS[song.effect];
  onStatus({ stage: "Remixing", fraction: 0.3 });
  const n = source.length / 2;
  const a = Math.floor(song.from * RATE);
  const b = Math.min(n, Math.floor(song.to * RATE));
  const tail = fx.reverb ? fx.seconds * 0.7 : 0;
  const seconds = (b - a) / RATE / fx.speed + tail;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const buffer = ctx.createBuffer(2, b - a, RATE);
  buffer.copyToChannel(source.subarray(a, b), 0);
  buffer.copyToChannel(source.subarray(n + a, n + b), 1);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = fx.speed;
  let node = src;
  const add = (next) => { node.connect(next); node = next; };
  const eq = (type, frequency, gain = 0) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.gain.value = gain; add(f); };
  if (fx.wow) { // the slow pitch wobble of a worn tape
    const lfo = ctx.createOscillator(); const depth = ctx.createGain();
    lfo.frequency.value = 0.55; depth.gain.value = 9;
    lfo.connect(depth).connect(src.detune); lfo.start();
  }
  if (fx.low) eq("highpass", fx.low);
  if (fx.top) eq("lowpass", fx.top);
  if (fx.bass) eq("lowshelf", 110, fx.bass);
  if (fx.treble) eq("highshelf", 6000, fx.treble);
  if (fx.drive) {
    const pre = ctx.createGain(); pre.gain.value = 0.7; add(pre);
    const shaper = ctx.createWaveShaper();
    shaper.curve = Float32Array.from({ length: 2048 }, (_, i) => Math.tanh((i / 1023.5 - 1) * fx.drive) / Math.tanh(fx.drive));
    add(shaper);
  }
  node.connect(ctx.destination);
  if (fx.reverb) {
    const ir = ctx.createBuffer(2, Math.ceil(RATE * fx.seconds), RATE);
    for (let c = 0; c < 2; c += 1) {
      const d = ir.getChannelData(c);
      let low = 0;
      for (let i = 0; i < d.length; i += 1) { const x = i / d.length; low += (0.45 - 0.3 * x) * (Math.random() * 2 - 1 - low); d[i] = low * Math.exp(-6 * x); }
    }
    const verb = ctx.createConvolver(); verb.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = fx.reverb;
    node.connect(verb).connect(wet).connect(ctx.destination);
  }
  if (fx.crackle) {
    const dust = ctx.createBuffer(2, ctx.length, RATE);
    for (let c = 0; c < 2; c += 1) { const d = dust.getChannelData(c); for (let i = 0; i < d.length; i += 1) d[i] = (Math.random() - 0.5) * 0.004 + (Math.random() < 0.00012 ? (Math.random() - 0.5) * 0.14 : 0); }
    const s = ctx.createBufferSource(); s.buffer = dust; s.connect(ctx.destination); s.start();
  }
  src.start();
  const audio = await ctx.startRendering();
  signal.throwIfAborted();
  const pcm = new Float32Array(audio.length * 2);
  pcm.set(audio.getChannelData(0), 0);
  pcm.set(audio.getChannelData(1), audio.length);
  let peak = 0;
  for (const x of pcm) if (Math.abs(x) > peak) peak = Math.abs(x);
  if (peak > 0) for (let i = 0; i < pcm.length; i += 1) pcm[i] *= 0.92 / peak;
  return { pcm, sampleRate: RATE, seed: song.seed };
}
