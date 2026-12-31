import * as ai from "./ai.js";
import * as instant from "./instant.js";
import { allSongs, saveSong, removeSong } from "./store.js";
import { encodeWav } from "./wav.js";
import { wavToMp3 } from "./mp3.js";
import { Player } from "./player.js";
import { LANGUAGES, byName, askedFor, writtenIn, withoutLanguage } from "./languages.js";
import { EFFECTS, applyEffect } from "./fx.js";

const $ = (id) => document.getElementById(id);
const PLAY = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.5v15l13-7.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 2.5h4.5v15H4zM11.5 2.5H16v15h-4.5z"/></svg>';
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const gb = (n) => (n / 1e9).toFixed(1);
const newSeed = () => Math.floor(Math.random() * 2147483647);
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const recall = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

let songs = [];
let playing = null;
let job = null;
let support = { ok: false, checking: true, reason: "Checking your graphics chip..." };
const audio = new Player();

// ---- Form ----
function chips(box, name, names) {
  for (const value of names) {
    const label = document.createElement("label");
    const input = Object.assign(document.createElement("input"), { type: "checkbox", name, value });
    input.addEventListener("change", () => {
      if (input.checked) for (const o of box.querySelectorAll("input")) if (o !== input) o.checked = false;
    });
    label.append(input, Object.assign(document.createElement("span"), { textContent: value }));
    box.append(label);
  }
}
chips($("genres"), "genre", instant.GENRE_NAMES);
chips($("moods"), "mood", instant.MOOD_NAMES);
const SINGERS = { Female: "female vocal", Male: "male vocal", Duet: "male and female duet vocals" };
const VOICES = { Soft: "soft, intimate vocal", Breathy: "breathy vocal", Powerful: "powerful, emotional vocal", Raspy: "raspy vocal" };
chips($("singer"), "singer", Object.keys(SINGERS));
chips($("voice"), "voice", Object.keys(VOICES));
const chosen = (id) => $(id).querySelector(":checked")?.value ?? "";
const choose = (id, value) => { for (const o of $(id).querySelectorAll("input")) o.checked = o.value === value; };
const mode = () => document.querySelector("[name=mode]:checked").value;
const setMode = (m) => { document.querySelector(`[name=mode][value=${m}]`).checked = true; refresh(); };

for (const name of ["Intro", "Verse", "Pre-Chorus", "Chorus", "Bridge", "Outro"]) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: `+ ${name}` });
  b.addEventListener("click", () => {
    const box = $("lyrics");
    const before = box.value.slice(0, box.selectionStart).trimEnd();
    const after = box.value.slice(box.selectionEnd).trimStart();
    const head = `${before}${before ? "\n\n" : ""}[${name}]\n`;
    box.value = head + (after ? `\n\n${after}` : "");
    box.focus();
    box.setSelectionRange(head.length, head.length);
  });
  $("sections").append(b);
}

$("language").append(new Option("Auto", ""), ...LANGUAGES.map((l) => new Option(l.name, l.name)));
/** Picked in the menu, else asked for in the description, else what the text is written in. */
const autoLanguage = () => askedFor($("description").value) ?? writtenIn($("lyrics").value) ?? writtenIn($("description").value);
const songLanguage = () => byName($("language").value) ?? autoLanguage();

const STARTERS = [
  ["A bright summer road trip song", "Pop", "Happy"],
  ["Rainy window study beat", "Lo-fi", "Chill"],
  ["Fast night drive with heavy bass", "Electronic", "Energetic"],
  ["The hero walks into the final battle", "Cinematic", "Dark"],
];
for (const [text, genre, mood] of STARTERS) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: text });
  b.addEventListener("click", () => { $("description").value = text; choose("genres", genre); choose("moods", mood); $("make").focus(); });
  $("starters").append(b);
}

const checkAi = () => ai.checkSupport().catch(() => ({ ok: false, reason: "This browser couldn't check your graphics chip. Try the latest Chrome." }));

// ---- Remix ----
const KINDS = {
  "New lyrics": { max: 360, note: "Sings the whole song again with your words. It keeps the tune and timing. The singer should sound similar, but may not match exactly." },
  "New style": { max: 360, note: "Plays the song again in a different style. The voice will change more here." },
  "Fix one part": { max: 60, first: 10, note: "Changes the words in one part and keeps the rest exactly as it is. Best for matching the voice, because the AI hears the singer on both sides." },
  "Quick effect": { max: Infinity, note: "Works on any computer, with no download." },
};
let source = null; // { name, blob, pcm (planar 48 kHz stereo), seconds, mine }
let sourceTicket = 0;
const preview = new Player();
let previewTimer;
function pickOne(id, name, values) {
  for (const value of values) {
    const label = document.createElement("label");
    const input = Object.assign(document.createElement("input"), { type: "radio", name, value });
    label.append(input, Object.assign(document.createElement("span"), { textContent: value }));
    $(id).append(label);
  }
  $(id).querySelector("input").checked = true;
}
pickOne("kinds", "kind", Object.keys(KINDS));
pickOne("effects", "effect", Object.keys(EFFECTS));
pickOne("speed", "speed", ["Fast", "Best"]);
const kind = () => chosen("kinds");

function fitPart(moved) {
  if (!source) return;
  const from = $("from"); const to = $("to");
  from.max = to.max = Math.floor(source.seconds * 2) / 2;
  const longest = KINDS[kind()].max;
  const shortest = Math.min(3, source.seconds);
  let a = Number(from.value); let b = Number(to.value);
  if (moved === "to") { if (b - a > longest) a = b - longest; if (b - a < shortest) a = b - shortest; } else { if (b - a > longest) b = a + longest; if (b - a < shortest) b = a + shortest; }
  if (a < 0) { a = 0; b = Math.max(b, shortest); }
  if (b > Number(to.max)) { b = Number(to.max); a = Math.min(a, Math.max(0, b - shortest)); }
  from.value = a; to.value = b;
}
/** A sensible part to begin with: the whole song, or a short piece for a fix. */
function resetPart() {
  if (!source) return;
  $("from").max = $("to").max = Math.floor(source.seconds * 2) / 2;
  $("from").value = 0;
  $("to").value = Math.min(Number($("to").max), KINDS[kind()].first ?? KINDS[kind()].max);
  fitPart();
}
function stopPreview() { clearTimeout(previewTimer); preview.pause(); $("listen").textContent = "Listen to this part"; }

async function openSource(blob, name, mine) {
  const ticket = ++sourceTicket;
  showError("");
  stopPreview();
  $("sourceName").textContent = `Opening ${name}...`;
  try {
    if (blob.size > 150e6) throw new Error("big");
    const audioBuffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await blob.arrayBuffer());
    if (ticket !== sourceTicket) return false;
    if (audioBuffer.duration > 600) throw new Error("long");
    const n = audioBuffer.length;
    const pcm = new Float32Array(n * 2);
    pcm.set(audioBuffer.getChannelData(0), 0);
    pcm.set(audioBuffer.getChannelData(Math.min(1, audioBuffer.numberOfChannels - 1)), n);
    source = { name, blob, pcm, seconds: audioBuffer.duration, mine };
    preview.clear();
    $("rights").checked = false;
    resetPart();
    refresh();
    return true;
  } catch (error) {
    if (ticket !== sourceTicket) return false;
    source = null;
    refresh();
    showError(error.message === "long" ? "That song is over 10 minutes. Pick a shorter one."
      : error.message === "big" ? "That file is too big. Try an MP3 version."
      : "That file couldn't be opened. Try an MP3 or WAV.");
    return false;
  }
}
$("file").addEventListener("change", () => { const f = $("file").files[0]; if (f) openSource(f, f.name, false); $("file").value = ""; });
for (const e of ["dragover", "dragleave", "drop"]) $("drop").addEventListener(e, (ev) => {
  ev.preventDefault();
  $("drop").classList.toggle("over", e === "dragover");
  if (e === "drop" && ev.dataTransfer.files[0]) openSource(ev.dataTransfer.files[0], ev.dataTransfer.files[0].name, false);
});
for (const id of ["from", "to"]) $(id).addEventListener("input", () => { stopPreview(); fitPart(id); refresh(); });
for (const o of $("kinds").querySelectorAll("input")) o.addEventListener("change", () => {
  resetPart(); refresh();
});
$("listen").addEventListener("click", async () => {
  if (!preview.paused) { stopPreview(); return; }
  audio.pause();
  try {
    if (!preview.duration && !(await preview.load(source.blob))) return;
    preview.currentTime = Number($("from").value);
    preview.play();
    $("listen").textContent = "Stop";
    previewTimer = setTimeout(stopPreview, (Number($("to").value) - Number($("from").value)) * 1000);
  } catch { showError("This part couldn't be played."); }
});
const makeRemix = (song, tools) => (song.kind === "Quick effect" ? applyEffect : song.kind === "Fix one part" ? ai.newWords : ai.perform)(song, source.pcm, tools);

function refresh() {
  const isRemix = mode() === "remix";
  const part = isRemix && kind() === "Fix one part";
  const lyricsOnly = isRemix && kind() === "New lyrics";
  const words = part || lyricsOnly;
  const effect = isRemix && kind() === "Quick effect";
  const isAi = mode() === "ai" || (isRemix && !effect);
  $("remixBox").hidden = !isRemix;
  $("describeBox").hidden = $("genreBox").hidden = $("moodBox").hidden = effect;
  $("effectsBox").hidden = !effect;
  $("keepBox").hidden = !(isRemix && (kind() === "New style" || lyricsOnly));
  $("speedBox").hidden = !isAi;
  $("keepOut").textContent = `${$("keep").value}%`;
  $("lengthBox").hidden = isRemix;
  $("partBox").hidden = !(isRemix && source) || lyricsOnly;
  $("rightsRow").hidden = !(source && !source.mine);
  $("kindNote").textContent = KINDS[kind()].note;
  $("instrumentalRow").hidden = words;
  $("describeLabel").textContent = words ? "Describe how the song sounds now (optional)" : isRemix ? "Describe the new style" : "Describe your song";
  $("lyricsLabel").textContent = part ? "New words for this part" : lyricsOnly ? "Your new lyrics for the whole song" : "Lyrics";
  if (source) $("sourceName").textContent = `${source.name} (${clock(source.seconds)})`;
  else if (!$("sourceName").textContent.startsWith("Opening")) $("sourceName").textContent = "Drop an MP3 here, or press Remix on one of your songs.";
  const exact = (v) => `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, "0")}`;
  $("fromOut").textContent = exact(Number($("from").value));
  $("toOut").textContent = exact(Number($("to").value));
  const stored = ai.storedModelBytes();
  const ready = recall("satire.modelReady") === "1" && stored > 0;
  $("lyricsBox").hidden = !isAi;
  $("lyricsEditor").hidden = $("instrumental").checked && !words;
  $("secondsOut").textContent = clock(Number($("seconds").value));
  const t = Number($("tempo").value);
  $("tempoOut").textContent = t === 55 ? "Auto" : `${t} BPM`;
  const guess = autoLanguage();
  $("language").options[0].text = guess ? `Auto (${guess.name})` : "Auto";
  const note = $("modeNote");
  const wantsVocals = mode() === "instant" && askedFor($("description").value);
  note.hidden = !isAi && !wantsVocals;
  note.replaceChildren();
  if (wantsVocals) note.append(`Instant has no singing. Switch to AI for ${wantsVocals.name} vocals.`);
  if (isAi) {
    if (!support.ok) note.append(support.reason);
    else if (ready) note.append(`The model is saved on this computer (${gb(stored)} GB).`);
    else if (stored) note.append(`Download started: ${gb(stored)} of about ${ai.MODEL_GB} GB saved.`);
    else note.append(`Your first song downloads the model, about ${ai.MODEL_GB} GB. It downloads inside this page, not to your Downloads folder, and is saved for next time. You need about 8 GB of free space. Start with a short song.`);
    if (stored && !job) {
      const del = Object.assign(document.createElement("button"), { type: "button", className: "text", textContent: "Delete model" });
      confirmTwice(del, `Delete ${gb(stored)} GB?`, async () => { await ai.deleteModel(); remember("satire.modelReady", "0"); refresh(); });
      note.append(del);
    }
  }
  note.classList.toggle("blocked", isAi && !support.ok && !support.checking);
  $("make").disabled = Boolean(job);
  $("make").textContent = job ? (isRemix ? "Making your remix..." : "Making your song...") : isAi && support.ok && !ready ? `Download model and ${isRemix ? "remix" : "make song"}` : isRemix ? "Make remix" : "Make song";
}
for (const r of document.querySelectorAll("[name=mode]")) r.addEventListener("change", () => {
  remember("satire.mode", mode());
  stopPreview();
  if (mode() === "ai" && Number($("seconds").value) > 60) $("seconds").value = 30;
  if (!speedPicked) choose("speed", mode() === "ai" ? "Best" : "Fast");
  refresh();
});
for (const id of ["description", "lyrics", "language", "instrumental", "seconds", "tempo", "keep"]) $(id).addEventListener("input", refresh);

let speedPicked = false;
for (const o of $("speed").querySelectorAll("input")) o.addEventListener("change", () => { speedPicked = true; });

function confirmTwice(button, question, action) {
  const label = button.textContent;
  let timer;
  button.addEventListener("click", () => {
    if (timer) { clearTimeout(timer); action(); return; }
    button.textContent = question;
    timer = setTimeout(() => { timer = undefined; button.textContent = label; }, 3500);
  });
}
function showError(text) { $("error").textContent = text; $("error").hidden = !text; }

function readForm() {
  const tempo = Number($("tempo").value);
  return {
    mode: mode(), description: $("description").value.trim(), genre: chosen("genres"), mood: chosen("moods"),
    singer: chosen("singer"), voice: chosen("voice"), language: $("language").value, lyrics: $("lyrics").value.trim(), instrumental: $("instrumental").checked,
    fast: chosen("speed") === "Fast", kind: kind(), effect: chosen("effects"), keep: Number($("keep").value), from: Number($("from").value), to: Number($("to").value),
    seconds: Number($("seconds").value), bpm: tempo === 55 ? 0 : tempo,
  };
}
async function fillForm(s) {
  $("description").value = s.description; $("lyrics").value = s.lyrics; $("language").value = s.language ?? "";
  $("instrumental").checked = s.instrumental; $("seconds").value = s.seconds; $("tempo").value = s.bpm || 55;
  choose("genres", s.genre); choose("moods", s.mood); choose("singer", s.singer); choose("voice", s.voice);
  if (s.kind) { choose("kinds", KINDS[s.kind] ? s.kind : "Fix one part"); choose("effects", s.effect); $("keep").value = s.keep; }
  setMode(s.mode);
  if (s.mode === "remix") {
    if (!(await openSource(s.source.blob, s.source.name, true))) return false;
    $("from").value = s.from; $("to").value = s.to;
    fitPart(); refresh();
  }
  $("form").scrollIntoView({ block: "nearest" });
  return true;
}
function titleFor(s) {
  if (s.mode === "remix") {
    const from = source.name.replace(/\.\w{2,4}$/, "");
    const base = `${from} (${s.kind === "Quick effect" ? s.effect : s.kind.toLowerCase()})`;
    let title = base;
    for (let n = 2; songs.some((x) => x.title === title); n += 1) title = `${base} ${n}`;
    return title;
  }
  const words = withoutLanguage(s.description).replace(/[^\p{L}\p{N}' -]/gu, " ").split(/\s+/).filter(Boolean).slice(0, 6);
  while (words.length > 2 && /^(a|an|the|with|and|of|in|on|for|to|about|into)$/i.test(words.at(-1))) words.pop();
  if (words.length > 2 && /^(a|an)$/i.test(words[0])) words.shift();
  const base = words.join(" ") || [s.mood, s.genre].filter(Boolean).join(" ") || "Untitled";
  const cap = base[0].toUpperCase() + base.slice(1);
  let title = cap;
  for (let n = 2; songs.some((x) => x.title === title); n += 1) title = `${cap} ${n}`;
  return title;
}

// ---- Making songs ----
async function make(settings) {
  if (job) return;
  showError("");
  const isRemix = settings.mode === "remix";
  const usesAi = settings.mode === "ai" || (isRemix && settings.kind !== "Quick effect");
  const part = isRemix && settings.kind === "Fix one part";
  const words = part || (isRemix && settings.kind === "New lyrics");
  if (words) settings.instrumental = false;
  if (isRemix && !source) { showError("Choose a song to remix first."); return; }
  if (isRemix && usesAi && settings.kind === "New lyrics" && source.seconds > 361) { showError("New lyrics works on songs up to 6 minutes. This one is longer."); return; }
  if (isRemix && !source.mine && !$("rights").checked) { showError("Check the box to confirm you're allowed to remix this song."); $("rights").focus(); return; }
  if (usesAi && !support.ok) {
    support = await checkAi();
    refresh();
    if (!support.ok) { showError(support.reason); return; }
  }
  const language = songLanguage();
  if (usesAi && !settings.instrumental && !settings.lyrics) {
    showError(words ? (part ? "Write the new words for this part." : "Write your new lyrics first.") : "Write some lyrics first, or turn on Instrumental."); $("lyrics").focus(); return;
  }
  if (usesAi && !words && !settings.description && !settings.genre && !settings.mood) {
    showError("Describe your song, or pick a genre or mood."); $("description").focus(); return;
  }
  stopPreview();
  audio.unlock();
  const abort = new AbortController();
  job = abort;
  let wake;
  $("working").hidden = false;
  $("download").hidden = true;
  $("cancel").disabled = false;
  refresh();
  // While pieces are arriving, show the download. Otherwise show the step.
  let step = { stage: "Starting", fraction: 0 };
  let lastPiece = 0;
  let showStep;
  const paint = (stage, fraction) => { $("stage").textContent = stage; $("fill").style.width = `${Math.min(100, fraction * 100)}%`; };
  const onStatus = ({ stage, fraction, download }) => {
    if (abort.signal.aborted) return;
    if (stage) step = { stage, fraction: fraction ?? step.fraction };
    if (!download) { if (performance.now() - lastPiece > 4000) { $("download").hidden = true; paint(step.stage, step.fraction); } return; }
    const { bytes, speed } = download;
    const total = Math.max(ai.MODEL_GB * 1e9, bytes);
    const minutes = (total - bytes) / Math.max(speed, 1) / 60;
    const left = speed < 20000 ? "waiting for the internet" : minutes < 1.5 ? "about a minute left" : minutes < 90 ? `about ${Math.round(minutes)} minutes left` : `about ${(minutes / 60).toFixed(1)} hours left`;
    lastPiece = performance.now();
    $("download").hidden = false;
    paint("Downloading the music model", bytes / total);
    $("download").textContent = `${(bytes / 1e9).toFixed(2)} of about ${ai.MODEL_GB} GB, ${(speed / 1e6).toFixed(1)} MB per second, ${left}. Keep this tab open. You can cancel and continue later.`;
    clearTimeout(showStep);
    showStep = setTimeout(() => { if (job === abort) { $("download").hidden = true; paint(step.stage, step.fraction); } }, 30000);
  };
  $("fill").style.width = "0";
  $("stage").textContent = "Starting";
  try {
    wake = await navigator.wakeLock?.request("screen").catch(() => undefined);
    const song = { ...settings, seed: newSeed() };
    // The alphabet of the actual words wins, so Russian words are never sung as Japanese.
    const sung = song.instrumental ? undefined : (language?.code === "yue" ? language : writtenIn(song.lyrics)) ?? language;
    song.languageCode = sung?.code ?? "unknown";
    // Ask the model for a performance, not a perfect one.
    song.prompt = [
      song.description, song.genre, song.mood,
      ...(song.instrumental ? [] : [sung && sung.code !== "en" ? `sung in ${sung.name}` : "", SINGERS[song.singer], VOICES[song.voice], "natural expressive singing"]),
      ...(song.genre === "Electronic" || isRemix ? [] : ["live band recording", "organic instruments", "human feel"]),
    ].filter(Boolean).join(", ");
    const out = await (isRemix ? makeRemix : song.mode === "ai" ? ai.generate : instant.generate)(song, { signal: abort.signal, onStatus });
    if (usesAi) remember("satire.modelReady", "1");
    onStatus({ stage: "Saving", fraction: 0.98 });
    const perChannel = out.pcm.length / 2;
    const record = {
      ...settings, id: crypto.randomUUID(), made: Date.now(), seed: out.seed, title: titleFor(settings),
      shownGenre: settings.genre || out.genre || "", shownMood: settings.mood || out.mood || "", shownBpm: settings.bpm || out.bpm || 0,
      ...(isRemix ? { source: { name: source.name, blob: source.blob } } : {}),
      duration: perChannel / out.sampleRate, peaks: peaksOf(out.pcm, perChannel),
      wav: new Blob([encodeWav(out.pcm, out.sampleRate)], { type: "audio/wav" }),
    };
    songs.unshift(record);
    saveSong(record).catch(() => showError("This browser couldn't save the song to your library. Download it before you close the tab."));
    render();
    load(record, true);
  } catch (error) {
    if (error.name !== "AbortError") showError(error.message);
  } finally {
    clearTimeout(showStep);
    wake?.release().catch(() => {});
    job = null;
    $("working").hidden = true;
    refresh();
  }
}
function peaksOf(pcm, n) {
  const out = new Float32Array(300);
  const size = n / out.length;
  let top = 0.001;
  for (let i = 0; i < out.length; i += 1) {
    let sum = 0; let count = 0;
    for (let j = Math.floor(i * size); j < (i + 1) * size && j < n; j += 5) { sum += pcm[j] ** 2; count += 1; }
    out[i] = Math.sqrt(sum / Math.max(1, count));
    if (out[i] > top) top = out[i];
  }
  return out.map((x) => x / top);
}
$("make").addEventListener("click", () => make(readForm()));
$("cancel").addEventListener("click", () => { job?.abort(); $("stage").textContent = "Stopping"; $("cancel").disabled = true; });
window.addEventListener("beforeunload", (e) => { if (job) e.preventDefault(); });

// ---- Library ----
// Each cover is the song's own loudness, wrapped in a circle.
function drawCover(canvas, song) {
  const size = 144;
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d");
  const hue = (song.seed * 47) % 360;
  c.fillStyle = `oklch(0.78 0.13 ${hue})`;
  c.fillRect(0, 0, size, size);
  c.translate(size / 2, size / 2);
  c.strokeStyle = `oklch(0.3 0.09 ${hue})`;
  c.lineWidth = 2.6; c.lineCap = "round";
  for (let i = 0; i < 60; i += 1) {
    const h = 3 + song.peaks[i * 5] * 27;
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
    c.beginPath();
    c.moveTo(Math.cos(a) * 32, Math.sin(a) * 32);
    c.lineTo(Math.cos(a) * (32 + h), Math.sin(a) * (32 + h));
    c.stroke();
  }
}
const button = (text, click) => {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "text", textContent: text });
  if (click) b.addEventListener("click", click);
  return b;
};
function render() {
  $("empty").hidden = songs.length > 0;
  $("songs").replaceChildren(...songs.map((song) => {
    const li = document.createElement("li");
    li.className = "song"; li.dataset.id = song.id;
    const cover = Object.assign(document.createElement("button"), { type: "button", className: "cover" });
    const art = document.createElement("canvas");
    drawCover(art, song);
    const icon = document.createElement("span");
    cover.append(art, icon);
    cover.addEventListener("click", () => (playing?.id === song.id ? toggle() : load(song, true)));
    const info = document.createElement("div");
    const title = Object.assign(document.createElement("input"), { className: "title", value: song.title, maxLength: 80 });
    title.setAttribute("aria-label", "Song title");
    title.addEventListener("change", () => {
      song.title = title.value.trim() || "Untitled"; title.value = song.title;
      saveSong(song).catch(() => {});
      cover.setAttribute("aria-label", `Play ${song.title}`);
      if (playing?.id === song.id) showNow();
    });
    title.addEventListener("keydown", (e) => { if (e.key === "Enter") title.blur(); });
    const meta = Object.assign(document.createElement("p"), { className: "meta" });
    meta.textContent = [song.mode === "remix" ? "Remix" : song.mode === "ai" ? "AI" : "Instant", ...(song.mode === "remix" && song.kind !== "New style" ? [] : [song.shownGenre, song.shownMood, song.shownBpm ? `${song.shownBpm} BPM` : ""]), clock(song.duration)].filter(Boolean).join(" · ");
    info.append(title, meta);
    const acts = Object.assign(document.createElement("div"), { className: "acts" });
    const del = button("Delete");
    confirmTwice(del, "Really?", async () => {
      if (playing?.id === song.id) stop();
      songs = songs.filter((s) => s !== song);
      await removeSong(song.id).catch(() => {});
      render();
    });
    acts.append(button("New version", async () => { if (!job && await fillForm(song)) make(readForm()); }),
      button("Remix", async () => { setMode("remix"); await openSource(song.wav, song.title, true); $("form").scrollIntoView({ block: "nearest" }); }), button("Edit", () => fillForm(song)), del);
    li.append(cover, info, acts);
    return li;
  }));
  markPlaying();
}
function markPlaying() {
  for (const li of $("songs").children) {
    const on = li.dataset.id === playing?.id;
    li.classList.toggle("on", on);
    const active = on && !audio.paused;
    const cover = li.querySelector(".cover");
    cover.querySelector("span").innerHTML = active ? PAUSE : PLAY;
    cover.setAttribute("aria-label", `${active ? "Pause" : "Play"} ${li.querySelector(".title").value}`);
  }
  $("play").innerHTML = audio.paused ? PLAY : PAUSE;
  $("play").setAttribute("aria-label", audio.paused ? "Play" : "Pause");
}

// ---- Player ----
function showNow() {
  $("nowTitle").textContent = playing.title;
}
function load(song, start) {
  stopPreview();
  playing = song;
  const loading = audio.load(song.wav);
  $("player").hidden = false;
  showNow(); markPlaying(); drawWave();
  loading.then((ok) => { if (ok && start) audio.play(); })
    .catch(() => showError("This song couldn't be played. Try downloading it instead."));
}
function stop() {
  audio.clear(); playing = null; $("player").hidden = true;
}
const toggle = () => { stopPreview(); if (audio.paused) audio.play(); else audio.pause(); };

function saveFile(blob, song, kind) {
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href, download: `${song.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "song"}.${kind}` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
const mp3s = new WeakMap();
$("wav").addEventListener("click", () => saveFile(playing.wav, playing, "wav"));
$("mp3").addEventListener("click", async () => {
  const song = playing;
  const b = $("mp3");
  b.disabled = true;
  try {
    if (!mp3s.has(song)) mp3s.set(song, await wavToMp3(song.wav, (f) => { b.textContent = `Making MP3 ${Math.round(f * 100)}%`; }));
    saveFile(mp3s.get(song), song, "mp3");
  } catch { showError("The MP3 couldn't be made. Try the WAV download."); }
  b.disabled = false;
  b.textContent = "Download MP3";
});
$("play").addEventListener("click", toggle);
function drawWave() {
  if (!playing) return;
  const canvas = $("wave");
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth; const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const c = canvas.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const bars = Math.max(20, Math.min(300, Math.floor(w / 4)));
  const done = audio.currentTime / playing.duration;
  for (let i = 0; i < bars; i += 1) {
    const p = playing.peaks[Math.floor((i / bars) * playing.peaks.length)];
    const bh = Math.max(2, p * h);
    c.fillStyle = i / bars < done ? "#a988ff" : "#4b435d";
    c.fillRect((i * w) / bars, (h - bh) / 2, Math.max(1.5, w / bars - 1.5), bh);
  }
  $("nowTime").textContent = `${clock(audio.currentTime)} / ${clock(playing.duration)}`;
}
let raf;
const loop = () => { drawWave(); if (playing) $("seek").value = (audio.currentTime / playing.duration) * 1000; if (!audio.paused) raf = requestAnimationFrame(loop); };
audio.addEventListener("change", () => { markPlaying(); cancelAnimationFrame(raf); loop(); });
$("seek").addEventListener("input", () => { if (playing) { audio.currentTime = ($("seek").value / 1000) * playing.duration; drawWave(); } });
window.addEventListener("resize", drawWave);

// ---- Start ----
$("play").innerHTML = PLAY;
if (["ai", "remix"].includes(recall("satire.mode"))) setMode(recall("satire.mode")); else refresh();
checkAi().then((s) => { support = s; refresh(); });
allSongs().then((list) => { songs = [...songs, ...list]; render(); }).catch(() => render());
