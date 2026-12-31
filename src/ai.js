import { AceStepWebGpu, requestAceDevice, inspectWebGpuSupport, PINNED_TURBO_REVISION } from "@zeon.net/ace-step-webgpu";
import { huggingFaceSource, turboSchedule } from "@zeon.net/ace-step-webgpu/core";

// ACE-Step 1.5 Turbo (4.8 GB) + Qwen3 text encoder (1.2 GB) + audio decoder.
export const MODEL_GB = 6.3;
const CACHE_NAME = "satire-studios-model-v1";
const BYTES_KEY = "satire.modelBytes";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const readBytes = () => { try { return Number(localStorage.getItem(BYTES_KEY)) || 0; } catch { return 0; } };
const writeBytes = (n) => { try { localStorage.setItem(BYTES_KEY, String(n)); } catch { /* private mode */ } };

export const storedModelBytes = readBytes;

export async function deleteModel() {
  await dispose();
  await caches.delete(CACHE_NAME);
  writeBytes(0);
}

const isSafari = () => /safari/i.test(navigator.userAgent) && !/chrome|chromium|edg|android/i.test(navigator.userAgent);
const within = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(() => r(null), ms))]);

/** Can AI run here? If not, `reason` says why and what to do about it. */
export async function checkSupport() {
  if (location.protocol === "file:") return { ok: false, reason: "AI can't run when you open the file directly. Put the site on GitHub Pages and open that link in Chrome." };
  let canStore = false;
  try { canStore = await caches.has(CACHE_NAME).then(() => true); } catch { /* blocked */ }
  if (!canStore || location.origin === "null") {
    return { ok: false, reason: "AI can't run inside this preview, because it blocks the model download. Put the site on GitHub Pages and open that link in Chrome. Instant and Quick effect work here." };
  }
  if (!navigator.gpu) {
    return { ok: false, reason: isSafari() ? "This version of Safari can't run the AI. Open this page in Chrome instead." : "This browser can't use your graphics chip for AI. Open this page in the latest Chrome or Edge." };
  }
  const adapter = await within(navigator.gpu.requestAdapter({ powerPreference: "high-performance" }), 8000);
  if (!adapter) return { ok: false, reason: "The browser couldn't reach a graphics chip. In Chrome, check that Settings > System > \"Use graphics acceleration when available\" is on, then restart Chrome. If it already is, this computer can't run the AI." };
  if (adapter.info?.isFallbackAdapter) return { ok: false, reason: "No graphics chip was found, so the AI would be far too slow here." };
  const report = await inspectWebGpuSupport({ powerPreference: "high-performance" });
  if (!report.supported) return { ok: false, reason: `This computer's graphics chip can't run the AI model. (${report.reasons.join(" ").slice(0, 200)})` };
  return { ok: true };
}

const BLOCK = 8 * 1024 * 1024;
const AHEAD = 6; // pieces downloaded at the same time
const STALL = 25000; // give up on a piece after this long with no data, then retry it

/**
 * Reads the model through the browser's Cache Storage.
 *
 * Big reads are split into 8 MB pieces that download several at a time. The
 * engine re-reads the 4.8 GB music model on every step. If a save fails and we
 * carried on, each step would download it all again, so a failed save stops
 * the song instead.
 */
class StoredSource {
  constructor(base, onBytes) {
    this.base = base;
    this.id = base.id;
    this.onBytes = onBytes;
    this.busy = new Map();
    this.sizes = new Map();
  }
  #url(key) { return `https://model.invalid/${encodeURIComponent(this.id)}/${encodeURIComponent(key)}`; }
  async #save(key, data) {
    const cache = await caches.open(CACHE_NAME);
    try {
      await cache.put(this.#url(key), new Response(data));
    } catch (cause) {
      const error = new Error("storage-full", { cause });
      error.name = "StorageFullError";
      throw error;
    }
    writeBytes(readBytes() + data.byteLength);
  }
  async #saved(key) {
    const hit = await (await caches.open(CACHE_NAME)).match(this.#url(key));
    return hit?.arrayBuffer();
  }
  async #cached(key, load) {
    const hit = await this.#saved(key);
    if (hit) return hit;
    const data = await load();
    await this.#save(key, data);
    return data;
  }
  async #retry(load, signal) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await load();
      } catch (error) {
        if (signal?.aborted || attempt >= 5 || error?.name === "StorageFullError" || error?.status === 404 || error?.status === 403) throw error;
        await wait(1000 * 2 ** attempt);
        signal?.throwIfAborted();
      }
    }
  }
  /** Downloads bytes start..end, counting them as they arrive. */
  async #fetch(path, start, end, signal) {
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal?.addEventListener("abort", abort, { once: true });
    let timer = setTimeout(abort, STALL);
    let got = 0;
    try {
      const response = await fetch(this.base.url(path), { headers: { range: `bytes=${start}-${end - 1}` }, signal: stop.signal });
      if (response.status !== 206) {
        const error = new Error(`Could not fetch ${path}: HTTP ${response.status}`);
        error.name = "ModelSourceError"; error.status = response.ok ? undefined : response.status;
        throw error;
      }
      const out = new Uint8Array(end - start);
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(timer);
        timer = setTimeout(abort, STALL);
        if (got + value.length > out.length) throw new Error("fetch: too much data");
        out.set(value, got);
        got += value.length;
        this.onBytes(value.length);
      }
      if (got !== out.length) throw new Error("fetch: piece ended early");
      return out.buffer;
    } catch (error) {
      if (got) this.onBytes(-got);
      stop.abort();
      if (signal?.aborted) throw error;
      if (error.name === "AbortError") { const slow = new Error("fetch: download stalled"); slow.name = "ModelSourceError"; throw slow; }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
  async #size(path, signal) {
    if (!this.sizes.has(path)) this.sizes.set(path, (await this.stat(path, signal)).byteLength);
    return this.sizes.get(path);
  }
  /** One 8 MB piece. `keep` false only makes sure it is saved. */
  async #block(path, index, size, signal, keep) {
    const key = `block:${path}#${index}`;
    if (this.busy.has(key)) return this.busy.get(key);
    const work = (async () => {
      if (!keep && await (await caches.open(CACHE_NAME)).match(this.#url(key))) return undefined;
      const hit = await this.#saved(key);
      if (hit) return hit;
      const start = index * BLOCK;
      const data = await this.#retry(() => this.#fetch(path, start, Math.min(size, start + BLOCK), signal), signal);
      await this.#save(key, data);
      return data;
    })();
    this.busy.set(key, work);
    try { return await work; } finally { this.busy.delete(key); }
  }
  async readText(path, signal) {
    const data = await this.#cached(`text:${path}`, async () =>
      new TextEncoder().encode(await this.#retry(() => this.base.readText(path, signal), signal)).buffer);
    return new TextDecoder().decode(data);
  }
  async readJson(path, signal) { return JSON.parse(await this.readText(path, signal)); }
  async readRange(path, start, end, signal) {
    const whole = `${path}@${start}-${end}`; // also how older versions saved big reads
    if (end - start < 1024 * 1024) return this.#cached(whole, () => this.#retry(() => this.#fetch(path, start, end, signal), signal));
    const old = await this.#saved(whole);
    if (old) return old;
    const size = await this.#size(path, signal);
    const first = Math.floor(start / BLOCK);
    const last = Math.floor((end - 1) / BLOCK);
    // Start on the next pieces too. They fail quietly here and are retried when needed.
    for (let i = last + 1; i < first + AHEAD && i * BLOCK < size; i += 1) this.#block(path, i, size, signal, false).catch(() => {});
    const out = new Uint8Array(end - start);
    let next = first;
    const worker = async () => {
      while (next <= last) {
        const i = next;
        next += 1;
        const data = new Uint8Array(await this.#block(path, i, size, signal, true) ?? await this.#block(path, i, size, signal, true));
        const at = i * BLOCK;
        const from = Math.max(start, at); const to = Math.min(end, at + data.length);
        out.set(data.subarray(from - at, to - at), from - start);
      }
    };
    await Promise.all(Array.from({ length: Math.min(AHEAD, last - first + 1) }, worker));
    return out.buffer;
  }
  async stat(path, signal) {
    const data = await this.#cached(`stat:${path}`, async () =>
      new TextEncoder().encode(JSON.stringify(await this.#retry(() => this.base.stat(path, signal), signal))).buffer);
    return JSON.parse(new TextDecoder().decode(data));
  }
}

/** Turns raw byte counts into "how much, how fast, how long". */
function downloadMeter(onStatus) {
  let total = readBytes();
  let recent = [];
  let shown = 0;
  return (n) => {
    total += n;
    const now = performance.now();
    recent.push([now, n]);
    if (now - shown < 400) return;
    shown = now;
    recent = recent.filter(([t]) => now - t < 15000);
    const span = Math.max(2000, now - recent[0][0]);
    onStatus({ download: { bytes: total, speed: (recent.reduce((a, [, b]) => a + b, 0) / span) * 1000 } });
  };
}

let session = null;
let onBytes = () => {};

async function dispose() {
  const old = session;
  session = null;
  if (!old) return;
  try { old.engine?.dispose(); } catch { /* device already gone */ }
  try { old.context.destroy(); } catch { /* device already gone */ }
}

async function getSession() {
  if (session) return session;
  const gpuErrors = [];
  const context = await requestAceDevice({
    powerPreference: "high-performance",
    requiredLimits: (l) => ({ maxBufferSize: l.maxBufferSize, maxStorageBufferBindingSize: l.maxStorageBufferBindingSize }),
    onUncapturedError: (e) => gpuErrors.push(e.message || String(e)),
  });
  const next = { context, gpuErrors, lost: false, engine: null };
  context.lost.then(() => { next.lost = true; if (session === next) session = null; });
  const source = (subdirectory) => new StoredSource(
    huggingFaceSource({ repo: "ACE-Step/Ace-Step1.5", revision: PINNED_TURBO_REVISION, subdirectory }),
    (n) => onBytes(n),
  );
  next.engine = await AceStepWebGpu.create({
    device: context.device,
    sources: { qwen: source("Qwen3-Embedding-0.6B"), ace: source("acestep-v15-turbo"), vae: source("vae") },
  });
  session = next;
  return next;
}

const isLost = (error, current) => current?.lost || current?.gpuErrors.length > 0 || /device (was |is )?lost|mapAsync|out of memory/i.test(error?.message ?? "");

function friendly(error, current) {
  if (error?.name === "StorageFullError") {
    return new Error(`Your browser ran out of space for the model. Free up about ${Math.ceil(MODEL_GB) + 1} GB on this computer and try again. What's already downloaded is saved.`);
  }
  if (isLost(error, current)) {
    const detail = current?.gpuErrors[0] ? ` (${current.gpuErrors[0].slice(0, 160)})` : "";
    return new Error(`Your graphics chip ran out of memory or stopped. Reload this page, close other tabs and apps, pick a shorter length, and try again. Your download is saved.${detail}`);
  }
  if (error?.status >= 400 && error.status < 500) {
    return new Error(`The site that hosts the model refused the download (error ${error.status}). Try again later.`);
  }
  if (error?.name === "ModelSourceError" || /fetch/i.test(error?.message ?? "")) {
    return new Error("The model download was interrupted. Check your internet and press the button again. It picks up where it stopped.");
  }
  return new Error(`The AI stopped with an error: ${error?.message ?? error}`);
}

const speed = (song) => (song.fast ? { schedule: turboSchedule({ inferSteps: 4 }) } : {});

/** Resolves to { pcm (planar stereo), sampleRate, seed }. */
export const generate = (song, tools) => run(song, tools, (engine, common) => engine.generate({
  prompt: song.prompt,
  lyrics: song.instrumental ? "[Instrumental]" : song.lyrics,
  durationSeconds: song.seconds,
  language: song.languageCode,
  seed: song.seed,
  ...speed(song),
  ...(song.bpm ? { bpm: song.bpm } : {}),
  ...common,
}));

const FRAME = 1920; // samples per model frame at 48 kHz
const CONTEXT = 8; // seconds of the real song the AI hears on each side

/** The part of a song the model can read. Kept, so changing the words again skips this step. */
const heard = new WeakMap();
async function listen(engine, source, part, start, { signal, onStatus }) {
  if (!heard.has(source)) heard.set(source, new Map());
  const kept = heard.get(source);
  const key = `${start}+${part.length}`;
  if (!kept.has(key)) {
    const step = (done, total) => onStatus({ stage: `Listening to the original, piece ${done + 1} of ${total}`, fraction: 0.01 + 0.19 * (done / total) });
    onStatus({ stage: "Listening to the original", fraction: 0.01 });
    kept.set(key, await engine.encodeAudio(part, { sampleRate: 48000, channels: 2, isPlanar: true, signal, onProgress: step }));
  }
  return kept.get(key);
}

/**
 * New words for one part of a song. The AI rewrites the part while hearing the
 * original on both sides, which is what holds on to the singer's voice.
 * `source` is planar 48 kHz stereo. Resolves to the full song.
 */
export async function newWords(song, source, tools) {
  const n = source.length / 2;
  const start = Math.floor((Math.max(0, song.from - CONTEXT) * 48000) / FRAME) * FRAME;
  const frames = Math.floor((Math.min(n, (song.to + CONTEXT) * 48000) - start) / FRAME);
  const size = frames * FRAME;
  const part = new Float32Array(size * 2);
  part.set(source.subarray(start, start + size), 0);
  part.set(source.subarray(n + start, n + start + size), size);
  const from = song.from - start / 48000;
  const to = Math.min(song.to - start / 48000, size / 48000);
  const out = await run(song, tools, async (engine, common) => engine.repaint({
    sourceLatents: await listen(engine, source, part, start, tools),
    sourcePcm: part,
    prompt: song.prompt, lyrics: song.lyrics, language: song.languageCode, seed: song.seed,
    startSeconds: from, endSeconds: to, repaintMode: "balanced",
    ...speed(song), ...common,
  }));
  const pcm = source.slice();
  const m = out.pcm.length / 2;
  const fade = 2400;
  for (let c = 0; c < 2; c += 1) for (let i = 0; i < Math.min(size, m); i += 1) {
    const inn = start === 0 ? 1 : Math.min(1, i / fade);
    const end = start + size >= n - FRAME ? 1 : Math.min(1, (size - 1 - i) / fade);
    const mix = Math.min(inn, end);
    const at = c * n + start + i;
    pcm[at] = pcm[at] * (1 - mix) + out.pcm[c * m + i] * mix;
  }
  return { ...out, pcm };
}

/** Performs a song again with new lyrics, a new style or both, in one pass. */
export function perform(song, source, tools) {
  const n = source.length / 2;
  const start = Math.floor(song.from * 48000);
  const size = Math.floor((Math.min(n, song.to * 48000) - start) / FRAME) * FRAME;
  const part = new Float32Array(size * 2);
  part.set(source.subarray(start, start + size), 0);
  part.set(source.subarray(n + start, n + start + size), size);
  return run(song, tools, async (engine, common) => engine.cover({
    sourceLatents: await listen(engine, source, part, start, tools),
    prompt: song.prompt, lyrics: song.instrumental ? "[Instrumental]" : song.lyrics, language: song.languageCode, seed: song.seed,
    audioCoverStrength: song.keep / 100,
    ...speed(song), ...common,
  }));
}

async function run(song, { signal, onStatus }, work) {
  const steps = song.fast ? 4 : 8;
  const base = song.mode === "remix" ? 0.2 : 0.02;
  onBytes = downloadMeter(onStatus);
  let current;
  try {
    if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
    onStatus({ stage: "Starting your graphics chip" });
    current = await getSession();
    current.gpuErrors.length = 0;
    const result = await work(current.engine, {
      signal,
      onProgress: (stage, done, total) => {
        if (stage === "cover-hints") onStatus({ stage: "Learning the tune", fraction: base + 0.02 });
        if (stage === "conditioning") onStatus({ stage: "Reading your description", fraction: base });
        else if (stage.startsWith("dit.step.")) {
          const step = Number(stage.split(".")[2]);
          onStatus({ stage: `Making the music, step ${step} of ${steps}`, fraction: base + 0.04 + (0.78 - base) * ((step - 1 + done / total) / steps) });
        } else if (stage === "vae") onStatus({ stage: "Turning it into sound", fraction: 0.82 + 0.16 * (done / total) });
      },
    });
    signal.throwIfAborted();
    if (current.gpuErrors.length) throw new Error("gpu");
    let peak = 0;
    for (let i = 0; i < result.pcm.length; i += 7) {
      const v = Math.abs(result.pcm[i]);
      if (Number.isNaN(v)) { peak = 0; break; }
      if (v > peak) peak = v;
    }
    if (peak < 1e-4) throw new Error("the song came out silent. Try again or pick a shorter length.");
    return { pcm: result.pcm, sampleRate: result.sampleRate, seed: result.seed };
  } catch (error) {
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    console.error(error, current?.gpuErrors);
    const out = friendly(error, current);
    if (isLost(error, current)) await dispose();
    throw out;
  } finally {
    onBytes = () => {};
  }
}
