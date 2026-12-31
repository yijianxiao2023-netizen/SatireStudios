// Instant mode: composes a song, then "performs" it with recordings of real
// instruments. Each player has their own timing, touch and mistakes-in-miniature.
// No AI, no vocals.

const RATE = 48000;
const rng = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

// Who plays in each genre. Drum rows are 16 steps per bar: X loud, x normal, o soft, g ghost.
const GENRES = {
  Pop: { bpm: [92, 116], feel: 1, bands: [
    { keys: "ballad", guitar: "strum", bass: "bass", lead: "piano" },
    { keys: "pulse", guitar: "pick", bass: "bass", lead: "electric" },
  ], kick: ["x.....x.x.......", "x.....x.x..x...."], snare: ["....X..g....X...", "....X..g.g..X..g"], hat: "x.o.x.o.x.o.x.o.", words: /\bpop|catchy|radio/ },
  "Hip-hop": { bpm: [80, 94], feel: 1.3, lag: 0.014, bands: [
    { keys: "chops", bass: "sub", lead: "piano" }, { keys: "chops", strings: true, bass: "sub", lead: "electric" }, { keys: "chops", bass: "sub", lead: "violin" },
  ], kick: ["X..x..x...x.....", "X......x..x..x.."], snare: ["....X.......X...", "....X.......X..g"], hat: "x.oxx.o.x.oxo.x.", swing: 0.12, words: /hip.?hop|\brap|trap|\bdrill|beat\b/ },
  Electronic: { bpm: [120, 128], feel: 0.25, bands: [{ synth: true, keys: "pulse", bass: "synth", lead: "saw" }], kick: ["X...X...X...X..."], snare: ["....x.......x..."], hat: "..x...x...x...xo", words: /\bedm|house|techno|electro|club|dance|synthwave|rave/ },
  Rock: { bpm: [112, 138], feel: 1, bands: [{ guitar: "amp", bass: "bass", lead: "amp" }, { guitar: "amp", keys: "ballad", bass: "bass", lead: "amp" }],
    kick: ["X.....x.X.x.....", "X..x..x.X......."], snare: ["....X.......X...", "....X..g....X..g"], hat: "X.x.X.x.X.x.X.x.", words: /rock|punk|metal|grunge/ },
  "Lo-fi": { bpm: [70, 80], feel: 1.6, lag: 0.02, bands: [
    { keys: "jazzy", bass: "upright", lead: "acoustic" }, { keys: "jazzy", bass: "bass", lead: "piano" }, { keys: "jazzy", bass: "upright", lead: "sax" },
  ], kick: ["x......x..x.....", "x.x....x..x....."], snare: ["....x.......x..g", "....x..g....x..."], hat: "x.o.x.o.x.o.x.oo", swing: 0.24, words: /lo.?fi|study|chillhop|cozy/ },
  Country: { bpm: [92, 112], feel: 1.1, bands: [{ guitar: "strum", bass: "upright", lead: "violin" }, { guitar: "strum", bass: "bass", lead: "acoustic" }, { guitar: "pick", bass: "upright", lead: "violin" }],
    kick: ["x.......x.......", "x.......x.x....."], snare: ["....x.......x...", "....x.g.....x.g."], hat: "o.x.o.x.o.x.o.x.", words: /country|folk|acoustic|banjo|western/ },
  Jazz: { bpm: [104, 132], feel: 1.4, bands: [{ keys: "comp", bass: "walk", lead: "sax" }, { keys: "comp", bass: "walk", lead: "trumpet" }, { keys: "comp", bass: "walk", lead: "piano" }],
    kick: ["o.......o.......", "o.........o....."], snare: [".......g......g.", "...g......g....."], hat: "", ride: "x...x..ox...x..o", swing: 0.3, words: /jazz|swing|blues|bossa/ },
  Cinematic: { bpm: [66, 84], feel: 1.5, bands: [{ strings: true, keys: "arp", bass: "cello", lead: "violin", brass: true }, { strings: true, keys: "arp", bass: "cello", lead: "piano", brass: true }],
    kick: ["X.......x......."], snare: ["................"], hat: "", words: /cinematic|orchestra|epic|movie|film|classical|trailer/ },
};
const MOODS = {
  Happy:     { minor: false, tempo: 1.05, bright: 1.2, words: /happy|joy|fun|summer|upbeat|sunny/ },
  Sad:       { minor: true, tempo: 0.88, bright: 0.7, words: /sad|cry|heartbreak|lonely|rain|miss/ },
  Chill:     { minor: false, tempo: 0.93, bright: 0.8, words: /chill|calm|relax|soft|sleep|peace/ },
  Energetic: { minor: true, tempo: 1.08, bright: 1.3, words: /energetic|hype|fast|power|workout|driving/ },
  Dark:      { minor: true, tempo: 0.95, bright: 0.7, words: /dark|evil|scary|night|haunt|moody/ },
  Dreamy:    { minor: false, tempo: 0.93, bright: 0.9, wet: 1.7, words: /dream|space|float|cloud|magic|ethereal/ },
};
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const PROGS = {
  major: [[0, 4, 5, 3], [0, 5, 3, 4], [3, 4, 5, 0], [0, 3, 5, 4], [0, 2, 3, 4]],
  minor: [[0, 5, 2, 6], [0, 3, 5, 6], [0, 6, 5, 6], [5, 6, 0, 0], [0, 2, 6, 3]],
  jazz: [[1, 4, 0, 5], [0, 5, 1, 4], [2, 5, 1, 4]],
};

export const GENRE_NAMES = Object.keys(GENRES);
export const MOOD_NAMES = Object.keys(MOODS);
const findIn = (table, text) => Object.keys(table).find((k) => table[k].words.test(text.toLowerCase()));

// ---- Recordings ----
let bank;
const decoded = new Map();
async function decode(name) {
  if (!decoded.has(name)) decoded.set(name, (async () => {
    bank ??= JSON.parse(document.getElementById("sounds").textContent);
    const ctx = new OfflineAudioContext(1, 1, RATE);
    const one = async (b64) => {
      const buffer = await ctx.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
      const d = buffer.getChannelData(0);
      let peak = 0;
      for (const x of d) if (Math.abs(x) > peak) peak = Math.abs(x);
      let on = 0;
      while (on < d.length && Math.abs(d[on]) < peak * 0.02) on += 1;
      return { buffer, on: Math.max(0, on / RATE - 0.002) };
    };
    if (name === "drums") {
      return Object.fromEntries(await Promise.all(Object.entries(bank.drums).map(async ([k, list]) => [k, await Promise.all(list.map(one))])));
    }
    return Promise.all(bank[name].map(async ([midi, cents, b64]) => ({ midi: midi + cents / 100, ...(await one(b64)) })));
  })());
  return decoded.get(name);
}

export async function generate(song, { signal, onStatus }) {
  onStatus({ stage: "Writing the song", fraction: 0.08 });
  const rand = rng(song.seed);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const wobble = () => (rand() + rand() + rand()) / 1.5 - 1; // about -1..1, mostly near 0
  const genreName = song.genre || findIn(GENRES, song.description) || "Pop";
  const moodName = song.mood || findIn(MOODS, song.description) || pick(["Happy", "Chill", "Energetic"]);
  const g = GENRES[genreName];
  const m = MOODS[moodName];
  const band = pick(g.bands);
  const written = /\b(\d{2,3})\s*bpm\b/i.exec(song.description);
  const wanted = song.bpm || (written ? Number(written[1]) : 0);
  const bpm = Math.min(200, Math.max(50, wanted || Math.round((g.bpm[0] + rand() * (g.bpm[1] - g.bpm[0])) * m.tempo)));
  const scale = m.minor ? MINOR : MAJOR;
  const key = 43 + Math.floor(rand() * 9);
  const step = 60 / bpm / 4;
  const barLen = step * 16;
  const TAIL = 2.6;
  const bars = Math.max(2, Math.round((song.seconds - TAIL) / barLen));
  const jazzy = genreName === "Jazz" || genreName === "Lo-fi";
  const progs = genreName === "Jazz" ? PROGS.jazz : m.minor ? PROGS.minor : PROGS.major;
  const verseProg = pick(progs);
  const chorusProg = pick(progs.filter((p) => p !== verseProg));
  const note = (degree) => key + 12 * Math.floor(degree / 7) + scale[((degree % 7) + 7) % 7];

  // Song shape.
  const sections = [];
  const intro = bars >= 12 ? 4 : bars >= 8 ? 2 : 0;
  const outro = bars >= 16 ? 2 : 1;
  for (let b = 0; b < bars; b += 1) {
    if (b < intro) sections.push("intro");
    else if (b >= bars - outro) sections.push("outro");
    else sections.push(Math.floor((b - intro) / (bars < 18 ? 4 : 8)) % 2 ? "chorus" : "verse");
  }
  // Tempo breathes: a touch quicker in choruses, slowing into the ending.
  const live = genreName !== "Electronic";
  const barAt = [0.05];
  let drift = 0;
  for (let b = 0; b < bars; b += 1) {
    drift = drift * 0.7 + wobble() * 0.003;
    const slow = live ? (b === bars - 2 ? 1.05 : b === bars - 1 ? 1.12 : 1) : 1;
    barAt.push(barAt[b] + barLen * (live ? (sections[b] === "chorus" ? 0.99 : 1) * (1 + drift) * slow : 1));
  }
  const total = barAt[bars] + TAIL;
  const at = (bar, s) => {
    const off = s % 4;
    const swung = g.swing ? (off === 2 ? g.swing * 1.33 : off % 2 ? g.swing * 0.7 : 0) : 0;
    const b = Math.min(bar + Math.floor(s / 16), bars - 1);
    return barAt[b] + ((s - (b - bar) * 16 + swung) / 16) * (barAt[b + 1] - barAt[b]);
  };
  // Each player drifts ahead and behind the beat in their own slow way.
  const player = (spread, lean = 0) => {
    let d = 0;
    return (t) => { d = d * 0.75 + wobble() * spread * 0.55; return Math.max(0, t + (d + wobble() * spread * 0.3 + lean) * g.feel); };
  };

  onStatus({ stage: "Tuning the instruments", fraction: 0.15 });
  const need = new Set(["drums"]);
  if (band.keys && !band.synth) need.add("piano");
  if (band.guitar) need.add(band.guitar === "amp" ? "electric" : "acoustic");
  if (band.strings) { need.add("violin"); need.add("cello"); }
  if (band.brass) need.add("trumpet");
  const bassSet = { bass: "bass", upright: "upright", walk: "upright", cello: "cello" }[band.bass];
  if (bassSet) need.add(bassSet);
  const leadSet = band.lead === "saw" ? null : band.lead === "amp" ? "electric" : band.lead;
  if (leadSet) need.add(leadSet);
  const inst = Object.fromEntries(await Promise.all([...need].map(async (n) => [n, await decode(n)])));
  signal.throwIfAborted();
  onStatus({ stage: "Rehearsing", fraction: 0.3 });
  await new Promise((r) => setTimeout(r, 0));

  // ---- Mixing desk ----
  const ctx = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
  const master = ctx.createGain();
  const tape = ctx.createWaveShaper();
  tape.curve = Float32Array.from({ length: 2048 }, (_, i) => { const x = i / 1023.5 - 1; return Math.tanh(x * 1.5) / Math.tanh(1.5); });
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 2.5; comp.attack.value = 0.02; comp.release.value = 0.22;
  const air = ctx.createBiquadFilter();
  air.type = "highshelf"; air.frequency.value = 6500; air.gain.value = genreName === "Lo-fi" ? -13 : (m.bright - 1) * 8;
  master.connect(comp).connect(air).connect(tape).connect(ctx.destination);
  master.gain.setValueAtTime(0.62, 0);
  master.gain.setValueAtTime(0.62, total - 1.6);
  master.gain.linearRampToValueAtTime(0, total - 0.02);

  // Two spaces: the room everyone stands in, and a longer hall for leads and strings.
  const space = (seconds, dark, level) => {
    const ir = ctx.createBuffer(2, Math.ceil(RATE * seconds), RATE);
    for (let c = 0; c < 2; c += 1) {
      const d = ir.getChannelData(c);
      for (let e = 0; e < 9; e += 1) d[Math.floor(RATE * (0.006 + rand() * 0.045))] += (rand() - 0.5) * 1.4;
      let low = 0;
      for (let i = Math.floor(RATE * 0.02); i < d.length; i += 1) {
        const x = i / d.length;
        low += (dark * (1 - x * 0.75)) * ((rand() * 2 - 1) - low);
        d[i] += low * Math.exp(-5.5 * x) * 0.6;
      }
    }
    const conv = ctx.createConvolver(); conv.buffer = ir;
    const cut = ctx.createBiquadFilter(); cut.type = "highpass"; cut.frequency.value = 180;
    const out = ctx.createGain(); out.gain.value = level;
    conv.connect(cut).connect(out).connect(master);
    return conv;
  };
  const room = space(0.55, 0.5, 0.5);
  const hall = space(2.4, 0.38, 0.55 * (m.wet || 1) * (genreName === "Cinematic" ? 1.5 : 1));
  const channel = (level, pan, { roomSend = 0.3, hallSend = 0.1, low = 0, chain } = {}) => {
    const input = ctx.createGain();
    const out = ctx.createGain(); out.gain.value = level;
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    let node = input;
    if (chain) { node.connect(chain.in); node = chain.out; }
    if (low) { const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = low; node.connect(f); node = f; }
    node.connect(out).connect(p).connect(master);
    for (const [dest, amount] of [[room, roomSend], [hall, hallSend]]) if (amount) { const s = ctx.createGain(); s.gain.value = amount; p.connect(s).connect(dest); }
    return { in: input, out, level };
  };
  // Guitar amp: drive, then a speaker cabinet.
  const amp = (gain) => {
    const pre = ctx.createGain(); pre.gain.value = gain;
    const tight = ctx.createBiquadFilter(); tight.type = "highpass"; tight.frequency.value = 110;
    const tube = ctx.createWaveShaper(); tube.oversample = "2x";
    tube.curve = Float32Array.from({ length: 2048 }, (_, i) => { const x = i / 1023.5 - 1; return Math.tanh(x * 3 + 0.25 * x * x) * 0.8; });
    const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 1900; mid.gain.value = 4; mid.Q.value = 0.8;
    const cab = ctx.createBiquadFilter(); cab.type = "lowpass"; cab.frequency.value = 4300; cab.Q.value = 0.9;
    const cab2 = ctx.createBiquadFilter(); cab2.type = "lowpass"; cab2.frequency.value = 6000;
    pre.connect(tight).connect(tube).connect(mid).connect(cab).connect(cab2);
    return { in: pre, out: cab2 };
  };

  // Notes are handed to the browser about a second before they sound. Giving it
  // the whole song at once makes it juggle thousands of silent notes.
  const queue = [];
  const later = (t, fn) => queue.push({ t, fn });

  // Play one recorded note. Softer notes are darker, like the real thing.
  const play = (set, dest, t, dur, midi, vel, o = {}) => later(t, () => {
    if (t >= total) return;
    const ordered = [...set].sort((a, b) => Math.abs(a.midi - midi) - Math.abs(b.midi - midi));
    const s = ordered[Math.min(o.take || 0, ordered.length - 1)];
    const src = ctx.createBufferSource(); src.buffer = s.buffer;
    const cents = (o.cents || 0) + wobble() * (o.loose ?? 3);
    const rate = 2 ** ((midi - s.midi + cents / 100) / 12);
    src.playbackRate.value = rate;
    if (o.slide) { // reach up into the note
      src.playbackRate.setValueAtTime(rate * 2 ** (-o.slide / 12), t);
      src.playbackRate.setTargetAtTime(rate, t + 0.015, 0.03);
    }
    const tone = ctx.createBiquadFilter(); tone.type = "lowpass"; tone.Q.value = 0.3;
    tone.frequency.value = Math.min(18000, (900 + vel * vel * 13000 + hz(midi) * 2) * (o.bright || 1) * (0.92 + rand() * 0.16));
    const amt = ctx.createGain();
    const attack = o.attack || 0.002; const release = o.release || 0.09;
    const level = (o.gain || 1) * vel ** 1.4;
    amt.gain.setValueAtTime(0, t);
    amt.gain.linearRampToValueAtTime(level * (o.swell ? 0.6 : 1), t + attack);
    if (o.swell) { amt.gain.linearRampToValueAtTime(level, t + dur * 0.5); amt.gain.linearRampToValueAtTime(level * 0.8, t + Math.max(attack + 0.01, dur * 0.95)); }
    const stopAt = t + Math.max(attack + 0.01, dur);
    amt.gain.setTargetAtTime(0, stopAt, release / 3);
    src.connect(tone).connect(amt).connect(dest);
    src.start(t, s.on); src.stop(stopAt + release * 2.5);
  });
  // A group of players, never perfectly together.
  const group = (set, dest, t, dur, midi, vel, o = {}) => {
    for (let k = 0; k < 3; k += 1) play(set, dest[k % dest.length].in, Math.max(0, t + wobble() * 0.022), dur + wobble() * 0.05, midi, vel, { attack: 0.11 + rand() * 0.07, release: 0.5, swell: true, take: k, cents: (k - 1) * 6, loose: 5, gain: 0.62, ...o });
  };
  const synth = (dest, t, dur, freq, { gain, type = "sawtooth", voices = 1, spread = 10, cutoff = 2500, sweep, attack = 0.005, release = 0.12 }) => later(t, () => {
    if (t >= total) return;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.setValueAtTime(Math.min(15000, cutoff * m.bright), t);
    if (sweep) f.frequency.setTargetAtTime(cutoff * sweep, t, 0.12);
    const v = ctx.createGain();
    v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(gain, t + attack); v.gain.setTargetAtTime(0, t + dur, release / 3);
    f.connect(v).connect(dest);
    for (let i = 0; i < voices; i += 1) {
      const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = freq;
      osc.detune.value = voices > 1 ? (i / (voices - 1) - 0.5) * 2 * spread : 0;
      osc.connect(f); osc.start(t); osc.stop(t + dur + release * 2);
    }
  });

  // ---- Drummer ----
  const kitLevel = { Jazz: 0.42, "Lo-fi": 0.55, Country: 0.55, Rock: 0.95, Cinematic: 0.8 }[genreName] ?? 0.75;
  const kick = channel(kitLevel, 0, { roomSend: 0.12, hallSend: genreName === "Cinematic" ? 0.5 : 0 });
  const snare = channel(kitLevel * 0.8, 0.06, { roomSend: 0.4, hallSend: 0.08, low: 120 });
  const cym = channel(kitLevel * 0.4, 0.28, { roomSend: 0.25, hallSend: 0.02, low: 350 });
  const toms = channel(kitLevel * 0.75, -0.2, { roomSend: 0.4, hallSend: 0.12 });
  const drummer = player(0.006, g.lag || 0);
  let lastHit = {};
  const hit = (dest, piece, t, vel, o = {}) => later(t, () => {
    if (t >= total) return;
    const list = inst.drums[piece];
    let i = Math.floor(rand() * list.length);
    if (list.length > 1 && i === lastHit[piece]) i = (i + 1) % list.length; // never the same recording twice running
    lastHit[piece] = i;
    const src = ctx.createBufferSource(); src.buffer = list[i].buffer;
    src.playbackRate.value = (o.rate || 1) * (1 + wobble() * 0.012);
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = Math.min(19000, 2200 + vel * 16000);
    const v = ctx.createGain(); v.gain.setValueAtTime(vel ** 1.5 * (o.gain || 1), t);
    if (o.choke) v.gain.setTargetAtTime(0, t + o.choke, 0.03);
    src.connect(f).connect(v).connect(dest.in);
    src.start(t, list[i].on);
  });
  const thump = (t, vel, deep) => later(t, () => { // low-end weight under the recorded kick
    if (t >= total) return;
    const o = ctx.createOscillator(); const v = ctx.createGain();
    o.frequency.setValueAtTime(deep ? 130 : 105, t); o.frequency.exponentialRampToValueAtTime(deep ? 46 : 52, t + 0.07);
    v.gain.setValueAtTime(vel * 0.5, t); v.gain.exponentialRampToValueAtTime(0.001, t + (deep ? 0.35 : 0.2));
    o.connect(v).connect(kick.in); o.start(t); o.stop(t + 0.4);
  });
  const LOUD = { X: 0.98, x: 0.8, o: 0.52, g: 0.3 };
  const kickRow = pick(g.kick); const snareRow = pick(g.snare); const kickAlt = pick(g.kick);
  const drumBar = (bar, part) => {
    const next = sections[bar + 1];
    const fill = live && next && next !== part && genreName !== "Jazz" && genreName !== "Cinematic";
    const big = part === "chorus";
    const push = big ? 1 : 0.86;
    const phraseEnd = bar % 4 === 3;
    for (let s = 0; s < 16; s += 1) {
      const t = drummer(at(bar, s));
      const vel = (c) => Math.min(1, (LOUD[c] || 0) * push * (0.93 + rand() * 0.12));
      if (fill && s >= 10) {
        const i = s - 10;
        const piece = genreName === "Lo-fi" || genreName === "Hip-hop" ? "snare" : i < 2 ? "snare" : i < 4 ? "tomHigh" : "tomLow";
        if (!(i === 1 || (genreName === "Lo-fi" && i % 2))) hit(piece === "snare" ? snare : toms, piece, t, (0.5 + i * 0.07) * push);
        if (s === 10 || s === 14) hit(kick, "kick", t, 0.6);
        continue;
      }
      const kr = phraseEnd ? kickAlt : kickRow;
      if (kr[s] !== ".") { const v = vel(kr[s]); hit(kick, "kick", t, v); if (genreName !== "Jazz") thump(t, v, genreName === "Hip-hop" || !live || genreName === "Cinematic"); duck(t); }
      const c = snareRow[s];
      if (c !== ".") {
        if (c === "g") hit(snare, "snare", t, vel(c), { gain: 0.8 });
        else if ((genreName === "Lo-fi" || genreName === "Country" || moodName === "Chill" || moodName === "Sad") && !big && genreName !== "Rock") hit(snare, "stick", t, vel(c) * 0.9);
        else hit(snare, "snare", t, vel(c));
      }
      if (g.hat && g.hat[s] !== ".") {
        const open = phraseEnd && s === 14 && live;
        const v = vel(g.hat[s]) * (s % 4 === 0 ? 1 : 0.82);
        if (genreName === "Rock" && big && s % 4 === 0) hit(cym, "ride", t, v, { gain: 0.8 });
        else hit(cym, open ? "open" : "hat", t, v, { choke: open ? step * 1.6 : 0 });
      }
      if (g.ride && g.ride[s] !== ".") hit(cym, "ride", t, vel(g.ride[s]) * 0.85, { gain: 0.9 });
      if (genreName === "Jazz" && (s === 4 || s === 12)) hit(cym, "pedal", t, 0.55);
    }
    if (big && sections[bar - 1] !== "chorus" && genreName !== "Jazz") hit(cym, "open", drummer(at(bar, 0)), 0.95, { gain: 1.3, rate: 0.72 });
  };

  // ---- Rest of the band ----
  const pianoL = channel(0.55, -0.22, { roomSend: 0.3, hallSend: 0.2, low: genreName === "Hip-hop" ? 140 : 60 });
  const pianoR = channel(0.55, 0.22, { roomSend: 0.3, hallSend: 0.22, low: 90 });
  const strum = channel(0.42, 0.38, { roomSend: 0.35, hallSend: 0.08, low: 110 });
  const strum2 = channel(0.36, -0.42, { roomSend: 0.35, hallSend: 0.08, low: 130 });
  const ampL = channel(0.17, -0.7, { roomSend: 0.3, hallSend: 0.05, chain: band.guitar === "amp" ? amp(5) : undefined });
  const ampR = channel(0.17, 0.7, { roomSend: 0.3, hallSend: 0.05, chain: band.guitar === "amp" ? amp(5.6) : undefined });
  const strings = [channel(0.34, -0.5, { hallSend: 0.45 }), channel(0.34, 0, { hallSend: 0.45 }), channel(0.34, 0.5, { hallSend: 0.45 })];
  const brass = [channel(0.26, 0.35, { hallSend: 0.5 }), channel(0.26, 0.5, { hallSend: 0.5 })];
  const low = channel({ sub: 0.3, synth: 0.32, bass: 0.62, upright: 0.7, walk: 0.72, cello: 0.5 }[band.bass], 0, { roomSend: 0.08, hallSend: band.bass === "cello" ? 0.4 : 0 });
  const synthL = channel(0.4, -0.35, { hallSend: 0.25 }); const synthR = channel(0.4, 0.35, { hallSend: 0.25 });
  const leadLevel = { piano: 1, acoustic: 0.95, electric: 1.05, violin: 0.98, sax: 0.7, trumpet: 0.62, amp: 0.21, saw: 0.58 }[band.lead];
  const lead = channel(leadLevel, 0.08, { roomSend: 0.25, hallSend: 0.32, low: 120, chain: band.lead === "amp" ? amp(7) : undefined });
  function duck(t) {
    if (live) return;
    for (const c of [synthL, synthR, low]) { c.out.gain.setValueAtTime(c.level * 0.3, t); c.out.gain.linearRampToValueAtTime(c.level, t + step * 2.8); }
  }
  const pianist = player(0.011, (g.lag || 0) * 0.5);
  const guitarist = player(0.009);
  const guitarist2 = player(0.012);
  const bassist = player(0.007, 0.003);
  const soloist = player(0.016, 0.007);

  let hand = [60, 64, 67];
  const voicing = (root, colour) => { // move each finger as little as possible
    const degrees = colour ? [root + 2, root + 4, root + 6, root + 8] : [root, root + 2, root + 4];
    const centre = hand.reduce((a, b) => a + b, 0) / hand.length * 0.75 + 63 * 0.25;
    hand = degrees.map((d) => { let n = note(d); while (n < centre - 6) n += 12; while (n > centre + 6) n -= 12; return n; }).sort((a, b) => a - b);
    return [...new Set(hand)];
  };
  const press = (t, dur, notes, vel) => notes.forEach((n, i) => {
    const top = i === notes.length - 1;
    play(inst.piano, n < 60 ? pianoL.in : pianoR.in, Math.max(0, t + i * (0.003 + rand() * 0.007)), dur, n, vel * (top ? 1.06 : 0.86 + rand() * 0.1), { release: 0.35 });
  });
  const lowRoot = (root, lo, hi) => { let n = note(root); while (n >= hi) n -= 12; while (n < lo) n += 12; return n; };
  const guitarShape = (root) => { // root, fifth, octave, third, fifth
    const r = lowRoot(root, 40, 52);
    const third = note(root + 2) - note(root); const fifth = note(root + 4) - note(root);
    return [r, r + fifth, r + 12, r + 12 + third, r + 12 + fifth, r + 24].filter((n) => n <= 76);
  };
  const strumChord = (dest, who, t0, dur, shape, vel, up) => {
    const strings6 = up ? [...shape].reverse().slice(0, 3 + Math.floor(rand() * 2)) : shape.slice(rand() < 0.3 ? 1 : 0);
    let t = who(t0) - (up ? 0.008 : 0.014);
    for (const n of strings6) { play(inst.acoustic, dest.in, Math.max(0, t), dur, n, vel * (0.82 + rand() * 0.2), { release: 0.12, bright: up ? 1.25 : 1 }); t += (up ? 0.006 : 0.009) + rand() * 0.007; }
  };
  const powerChord = (root, t0, len, vel, muted) => {
    const r = lowRoot(root, 40, 52);
    for (const [dest, who, take] of [[ampL, guitarist, 0], [ampR, guitarist2, 1]]) {
      const t = who(t0);
      [r, r + 7, r + 12].forEach((n, i) => play(inst.electric, dest.in, Math.max(0, t + i * 0.003), muted ? Math.min(len, 0.11) : len, n, vel * (0.92 + rand() * 0.12), { take, bright: muted ? 0.35 : 1.1, release: muted ? 0.05 : 0.09, gain: muted ? 1.2 : 1 }));
    }
  };

  // Melody: an idea, an answer, the idea again, then a resolution. With breaths.
  const rhythm = (busy) => {
    const out = [];
    let s = pick(busy ? [0, 0, 2] : [0, 2, 4]);
    const stop = 24 + pick([0, 2, 4]);
    while (s < stop) {
      const len = s % 4 ? pick([2, 2, 2, 4]) : pick(busy ? [2, 2, 3, 4, 4] : [2, 4, 4, 6]);
      out.push({ s, len });
      s += len + (rand() < (busy ? 0.08 : 0.18) ? 2 : 0);
    }
    out.at(-1).len = Math.max(4, 30 - out.at(-1).s);
    return out;
  };
  const contour = (n) => { let d = 0; let back = 0; return Array.from({ length: n }, () => { const now = d; const move = back || pick([-1, -1, 1, 1, 1, 0, 2, -2, 3]); back = Math.abs(move) > 2 ? -Math.sign(move) : 0; d += move; if (Math.abs(d) > 5) { d -= Math.sign(d) * 3; } return now; }); };
  const idea = (busy) => { const r = rhythm(busy); const r2 = rhythm(busy); return { a: { r, c: contour(r.length) }, b: { r: r2, c: contour(r2.length) } }; };
  const themes = { verse: idea(false), chorus: idea(true) };
  const HOME = { piano: 72, acoustic: 67, electric: 67, violin: 74, sax: 65, trumpet: 68, amp: 69, saw: 74 }[band.lead];
  const degreeNear = (midi) => { let best = 0; for (let d = 0; d < 36; d += 1) if (Math.abs(note(d) - midi) < Math.abs(note(best) - midi)) best = d; return best; };
  const chordTone = (deg, root) => { for (const k of [0, 1, -1, 2, -2]) if ([0, 2, 4].includes((((deg + k - root) % 7) + 7) % 7)) return deg + k; return deg; };
  let previous = null;
  const sing = (t0, dur, midi, vel, joined) => {
    const t = soloist(t0);
    const o = { release: 0.12 };
    const slide = !joined && rand() < 0.3 ? 0.4 + rand() * 0.6 : 0;
    if (band.lead === "saw") synth(lead.in, t, dur * 0.85, hz(midi), { gain: 0.22 * vel, voices: 5, spread: 15, cutoff: 4800, release: 0.16 });
    else if (band.lead === "piano") { play(inst.piano, lead.in, t, dur * 1.1, midi, vel, { release: 0.3 }); if (vel > 0.82 && rand() < 0.25) play(inst.piano, lead.in, t + 0.006, dur, midi - 12, vel * 0.6, { release: 0.3 }); }
    else if (["violin", "sax", "trumpet"].includes(band.lead)) play(inst[band.lead], lead.in, t, dur * (joined ? 1.03 : 0.93), midi, vel, { attack: band.lead === "violin" ? 0.05 : 0.025, release: band.lead === "violin" ? 0.22 : 0.1, slide, swell: dur > 0.7, loose: 7 });
    else play(inst[leadSet], lead.in, t, dur, midi, vel, { ...o, slide: slide * 0.7 });
    previous = midi;
  };

  for (let bar = 0; bar < bars; bar += 1) {
    const part = sections[bar];
    const last = bar === bars - 1;
    const big = part === "chorus";
    const quiet = part === "intro" || part === "outro";
    const root = last ? 0 : (big ? chorusProg : verseProg)[bar % 4];
    // Phrases rise and fall over four bars, and later sections push harder.
    const arc = [0, 0.03, 0.05, 0.02][bar % 4] + (bar / bars) * 0.05;
    const v = (big ? 0.84 : quiet ? 0.56 : 0.68) + arc;
    const chordTime = at(bar, 0);
    const length = barAt[bar + 1] - barAt[bar];

    if (!last && (!quiet || (part === "intro" && bar >= intro / 2 && genreName !== "Cinematic" && intro > 0 && genreName !== "Rock"))) drumBar(bar, part);
    if (genreName === "Cinematic" && big) { for (const s of [0, 6, 8, 14]) hit(toms, "tomLow", drummer(at(bar, s)), s % 8 ? 0.6 : 0.92, { rate: 0.7 }); }
    if (last && genreName !== "Cinematic") { hit(kick, "kick", drummer(chordTime), 0.75); hit(cym, "ride", drummer(chordTime), 0.6); }

    if (band.keys && !band.synth) {
      const colour = jazzy || moodName === "Dreamy";
      const notes = voicing(root, colour);
      const bassNote = lowRoot(root, 36, 48);
      const t = (s) => pianist(at(bar, s));
      if (last) { press(t(0), length + TAIL, [bassNote, bassNote + 12, ...notes], v * 0.95); }
      else if (band.keys === "ballad") {
        press(t(0), length, [bassNote, ...(big ? [bassNote + 12] : [])], v * 0.9);
        for (const [s, a] of big ? [[0, 1], [4, 0.8], [8, 0.95], [12, 0.8], [14, 0.62]] : pick([[[0, 1], [8, 0.75]], [[0, 1], [6, 0.7], [8, 0.8]]])) press(t(s), step * 6, notes, v * a);
      } else if (band.keys === "pulse") {
        press(t(0), length, [bassNote], v * 0.9);
        for (let s = 0; s < 16; s += quiet ? 8 : 4) press(t(s), step * 3.6, notes, v * (s % 8 ? 0.76 : 0.92));
      } else if (band.keys === "chops") for (const [s, a] of pick([[[0, 1], [7, 0.75], [10, 0.85]], [[0, 1], [3, 0.7], [10, 0.85]]])) press(t(s), step * (s ? 3 : 5), notes, v * a);
      else if (band.keys === "jazzy") for (const [s, a] of pick([[[0, 1], [10, 0.7]], [[0, 1], [7, 0.65]], [[0, 0.95], [6, 0.6], [11, 0.7]]])) press(t(s), step * (s ? 5 : 9), notes, v * 0.92 * a);
      else if (band.keys === "comp") for (const s of pick([[0, 6], [6, 14], [3, 10], [2, 8], [6]])) press(t(s), step * pick([1.6, 3, 4]), notes, v * (0.62 + rand() * 0.25));
      else { // arp
        const run = [bassNote, ...notes, notes[0] + 12, notes.at(-1), notes.at(-2)];
        for (let s = 0; s < 16; s += 2) press(t(s), step * 7, [run[(s / 2) % run.length]], v * (s % 8 ? 0.62 : 0.78));
      }
    }
    if (band.guitar === "strum") {
      const shape = guitarShape(root);
      if (last) strumChord(strum, guitarist, chordTime, length + TAIL, shape, v, false);
      else {
        const pattern = quiet ? [[0, 1], [8, 0.8], [14, 0.6, 1]] : [[0, 1], [4, 0.78], [6, 0.6, 1], [10, 0.68, 1], [12, 0.85], [14, 0.6, 1]];
        for (const [s, a, up] of pattern) { if (rand() < 0.05 && s) continue; strumChord(strum, guitarist, at(bar, s), step * 3.6, shape, v * a, up); if (big) strumChord(strum2, guitarist2, at(bar, s), step * 3.6, shape, v * a * 0.9, up); }
      }
    } else if (band.guitar === "pick") {
      const shape = guitarShape(root);
      if (last) strumChord(strum, guitarist, chordTime, length + TAIL, shape, v * 0.9, false);
      else [0, 3, 2, 4, 0, 3, 4, 3].forEach((i, k) => play(inst.acoustic, strum.in, guitarist(at(bar, k * 2)), step * 6, shape[Math.min(k === 4 ? 1 : i, shape.length - 1)], v * (k % 4 ? 0.78 : 1) * (0.93 + rand() * 0.12), { release: 0.25 }));
      if (big) for (const [s, a, up] of [[0, 1], [6, 0.6, 1], [12, 0.8]]) strumChord(strum2, guitarist2, at(bar, s), step * 5, shape, v * a * 0.85, up);
    } else if (band.guitar === "amp") {
      if (last) powerChord(root, chordTime, length + TAIL, 0.9);
      else if (big) for (const [s, l] of [[0, 5.6], [6, 1.7], [8, 5.6], [14, 1.7]]) powerChord(root, at(bar, s), l * step, v);
      else if (quiet) powerChord(root, chordTime, length * 0.96, v);
      else for (let s = 0; s < 16; s += 2) powerChord(root, at(bar, s), (s === 6 || s === 14 ? 1.8 : 1) * step, v * (s % 4 ? 0.85 : 1), !(s === 6 || s === 14));
    }
    if (band.strings && (genreName === "Cinematic" || big)) {
      const parts = [root, root + 4, root + 2, root + 7].map((d, i) => { let n = note(d); const lo = [45, 52, 60, 67][i]; while (n < lo) n += 12; while (n >= lo + 12) n -= 12; return n; });
      const hold = last ? length + 1.2 : length * 1.02;
      parts.forEach((n, i) => { if (quiet && i === 3 && !last) return; group(i < 2 ? inst.cello : inst.violin, strings, chordTime, Math.min(hold, i < 2 ? 3.1 : 4.6), n, v * (i === 3 ? 0.8 : 0.9)); });
    }
    if (band.brass && big) for (const [s, l, d] of [[0, 6, 0], [8, 6, 2]]) group(inst.trumpet, brass, at(bar, s), l * step, lowRoot(root + d, 55, 67), v * 0.85, { attack: 0.05, release: 0.25 });
    if (band.synth) {
      const notes = voicing(root, false);
      const hits = last ? [[0, 16]] : big ? [[0, 2.6], [3, 2.6], [6, 3], [10, 2.6], [13, 2.6]] : [[0, 15.5]];
      for (const [s, l] of hits) notes.forEach((n, i) => synth((i % 2 ? synthR : synthL).in, at(bar, s), l * step * 0.9, hz(n), { gain: 0.15, voices: 5, spread: 14, cutoff: big ? 3200 : 1100 + bar * 40, sweep: big ? 0.5 : 0, attack: big ? 0.004 : 0.2, release: 0.25 }));
    }

    // Bass
    if (!(part === "intro" && bar < intro / 2)) {
      const nextRoot = bar + 1 < bars - 1 ? (sections[bar + 1] === "chorus" ? chorusProg : verseProg)[(bar + 1) % 4] : 0;
      const [lo, hi] = band.bass === "cello" ? [36, 48] : band.bass === "sub" ? [31, 43] : [28, 40];
      const r = lowRoot(root, lo, hi);
      const deg = (d) => r + note(root + d) - note(root);
      const target = lowRoot(nextRoot, lo, hi);
      const into = target + (target > r ? -1 : 1) * (rand() < 0.5 ? 1 : 2);
      const line = last ? [[0, 16 + TAIL / step, r, 1]]
        : band.bass === "walk" ? [[0, 3.8, r, 1], [4, 3.8, deg(pick([1, 2])), 0.85], [8, 3.8, deg(pick([4, 2, 3])), 0.95], [12, 3.8, into, 0.85]]
        : band.bass === "cello" ? [[0, 15.8, r, 0.9]]
        : band.bass === "sub" ? kickRow.split("").flatMap((c, s) => (c === "." ? [] : [[s, 3.6, r, s ? 0.85 : 1]]))
        : band.bass === "synth" ? [2, 6, 10, 14].map((s) => [s, 1.7, r, 1])
        : genreName === "Rock" ? [0, 2, 4, 6, 8, 10, 12, 14].map((s) => [s, 1.8, s === 14 ? into : r, s % 4 ? 0.85 : 1])
        : genreName === "Country" ? [[0, 6, r, 1], [8, 5.5, deg(4) > hi + 3 ? deg(4) - 12 : deg(4), 0.88], ...(bar % 2 ? [[14, 1.8, into, 0.72]] : [])]
        : genreName === "Lo-fi" ? [[0, 6.5, r, 1], [10, 3, deg(pick([4, 0])), 0.75], ...(rand() < 0.4 ? [[14, 1.8, into, 0.65]] : [])]
        : [[0, 5.2, r, 1], [6, 1.7, r, 0.78], [8, 3.6, r, 0.92], ...(big ? [[12, 1.8, deg(4), 0.8]] : []), [14, 1.8, rand() < 0.5 ? into : r + 12, 0.75]];
      for (const [s, l, n, a] of line) {
        const t = live ? bassist(at(bar, s)) : at(bar, s);
        const d = l * step;
        if (band.bass === "sub") synth(low.in, t, Math.min(d, 1.6), hz(n), { gain: 0.8 * a, type: "triangle", cutoff: 420, release: 0.18 });
        else if (band.bass === "synth") synth(low.in, t, d, hz(n + 12), { gain: 0.6 * a, cutoff: 900, sweep: 0.45, voices: 2, spread: 5 });
        else if (band.bass === "cello") group(inst.cello, [low], t, Math.min(d, 3.1), n, 0.8 * a, { gain: 0.5 });
        else play(inst[bassSet], low.in, t, d, n, Math.min(1, (0.66 + v * 0.3) * a * (0.95 + rand() * 0.08)), { bright: 0.55, release: 0.07 });
      }
    }

    // Lead. It sits out intros, and drops back now and then to leave space.
    if (!quiet) {
      const theme = themes[big ? "chorus" : "verse"];
      const place = Math.floor(bar / 2) % 4;
      const half = bar % 2;
      const phrase = place === 1 ? theme.b : theme.a;
      const rest = !big && place === 3 && !jazzy && band.lead !== "piano";
      const base = degreeNear(HOME + (big ? 4 : 0));
      if (!rest) phrase.r.forEach((n, i) => {
        if (Math.floor(n.s / 16) !== half) return;
        const s = n.s % 16;
        const final = i === phrase.r.length - 1;
        let d = base + phrase.c[i] + (place === 2 && i > phrase.r.length / 2 ? 1 : 0);
        if (s % 8 === 0 || final || n.len >= 6) d = chordTone(d, root);
        if (place === 3 && final) d = chordTone(degreeNear(note(base)), 0) ;
        if (place === 3 && final) d = chordTone(d, root);
        const next = phrase.r[i + 1];
        const joined = i > 0 && phrase.r[i - 1].s + phrase.r[i - 1].len === n.s;
        const shape = Math.sin(((i + 0.5) / phrase.r.length) * Math.PI) * 0.1;
        const midi = note(d);
        if (jazzy && i && rand() < 0.14 && previous) sing(at(bar, s) - 0.07, 0.07, midi - 1, 0.5, true);
        sing(at(bar, s), Math.min(n.len, next ? next.s - n.s : n.len) * step, midi, Math.min(1, v + shape + (s % 4 ? -0.05 : 0.03) + wobble() * 0.04), joined);
      });
    }
  }

  signal.throwIfAborted();
  onStatus({ stage: "Recording the band", fraction: 0.45 });
  queue.sort((a, b) => a.t - b.t);
  let next = 0;
  const feed = (until) => { while (next < queue.length && queue[next].t < until) { queue[next].fn(); next += 1; } };
  if (ctx.suspend) {
    feed(1.2);
    for (let s = 1; s < total; s += 1) {
      ctx.suspend(s).then(() => {
        if (!signal.aborted) feed(s + 1.2);
        if (s % 3 === 0) onStatus({ stage: "Recording the band", fraction: 0.4 + (0.55 * s) / total });
        ctx.resume();
      });
    }
  } else feed(Infinity);
  const audio = await ctx.startRendering();
  signal.throwIfAborted();
  const n = audio.length;
  const pcm = new Float32Array(n * 2);
  pcm.set(audio.getChannelData(0), 0);
  pcm.set(audio.getChannelData(1), n);
  let peak = 0;
  for (const x of pcm) { const a = Math.abs(x); if (a > peak) peak = a; }
  if (peak > 0) for (let i = 0; i < pcm.length; i += 1) pcm[i] *= 0.92 / peak;
  return { pcm, sampleRate: RATE, seed: song.seed, genre: genreName, mood: moodName, bpm };
}
