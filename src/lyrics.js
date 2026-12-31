// Writes lyrics with a small language model that runs in the browser.
import { writtenIn } from "./languages.js";

export const WRITER_GB = 2.3;
const READY = "satire.writerReady";
export const writerReady = () => { try { return localStorage.getItem(READY) === "1"; } catch { return false; } };
const setReady = (v) => { try { localStorage.setItem(READY, v); } catch { /* private mode */ } };
const library = () => import("./lyrics-engine.js");
const modelId = async () => {
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  return adapter?.features.has("shader-f16") ? "Qwen3-4B-q4f16_1-MLC" : "Qwen3-4B-q4f32_1-MLC";
};
export async function deleteWriter() {
  if (!writerReady()) return;
  const lib = await library();
  await lib.deleteModelAllInfoInCache(await modelId());
  setReady("0");
}

/** Sections that fit the length: about one line every 3.5 seconds. */
export function plan(seconds, part) {
  const lines = Math.max(2, Math.min(40, Math.round((seconds - (part || seconds < 20 ? 0 : 6)) / 3.5)));
  if (part || lines < 6) return [["Verse", lines]];
  const out = [];
  let left = lines;
  for (const name of ["Verse 1", "Chorus", "Verse 2", "Chorus", "Bridge", "Chorus", "Verse 3", "Chorus", "Outro"]) {
    if (left < 2) { if (left) out.at(-1)[1] += left; break; }
    const n = Math.min(4, left);
    out.push([name, n]);
    left -= n;
  }
  return out;
}

const TAG = /^\s*(?:#+\s*|\*\*)?[[(（【]?\s*((?:intro|verse|pre-?chorus|chorus|bridge|outro|hook)(?:\s*\d+)?)\s*[\])）】]?\s*:?\s*(?:\*\*)?\s*$/i;
/** Keeps section tags and singable lines, drops everything else a chatty model adds. */
export function tidy(raw, sections) {
  const text = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").replace(/```\w*/g, "");
  const out = [];
  let count = 0;
  for (let line of text.split("\n")) {
    line = line.trim();
    const tag = TAG.exec(line);
    if (tag) {
      if (count >= sections.length) break;
      out.push(`${out.length ? "\n" : ""}[${sections[count][0]}]`);
      count += 1;
      continue;
    }
    line = line.replace(/^[-*•]\s+|^\d+[.)]\s+|\*\*|^["“«]|["”»]$/g, "").trim();
    if (!line || !count || /^(title|lyrics|note|here (are|is))\b.*:?$/i.test(line) || /^[-=_*]+$/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

const stopIfAborted = (signal) => { if (signal.aborted) throw new DOMException("Cancelled", "AbortError"); };

/** Resolves to lyrics with [Section] tags. `onText` gets the draft as it's written. */
export async function writeLyrics({ description, genre, mood, language, seconds, part }, { signal, onStatus, onText }) {
  onStatus({ stage: "Getting the lyric writer ready", fraction: 0 });
  const lib = await library();
  stopIfAborted(signal);
  const sections = plan(seconds, part);
  const engine = new lib.MLCEngine({
    logLevel: "ERROR",
    initProgressCallback: ({ progress }) => { if (!signal.aborted) onStatus({ stage: writerReady() ? "Opening the lyric writer" : `Downloading the lyric writer (${WRITER_GB} GB), ${Math.round(progress * 100)}%`, fraction: progress * 0.9 }); },
  });
  const aborted = new Promise((_, reject) => signal.addEventListener("abort", () => {
    try { engine.interruptGenerate(); } catch { /* not writing yet */ }
    reject(new DOMException("Cancelled", "AbortError"));
  }, { once: true }));
  aborted.catch(() => {});
  let loading;
  try {
    loading = engine.reload(await modelId(), { context_window_size: 2048 });
    await Promise.race([loading, aborted]);
    setReady("1");
    const messages = [
      { role: "system", content: `You are a professional ${language.name} songwriter. You write original songs that sound like a real person wrote them: concrete images, plain words, natural ${language.name}, lines that are easy to sing and that rhyme where it feels natural. Never quote or imitate an existing song. Reply with the lyrics only.` },
      { role: "user", content: `Write song lyrics in ${language.name}.
Song: ${description || "your choice"}
${genre ? `Genre: ${genre}\n` : ""}${mood ? `Mood: ${mood}\n` : ""}
Use exactly these sections, with the tag on its own line in English:
${sections.map(([name, n]) => `[${name}] ${n} lines`).join("\n")}

Every line is short, about 6 to 10 syllables. If [Chorus] appears more than once, keep the same words. No title, no notes, no translation, no pronunciation guide.${language.code === "en" ? "" : ` Every line must be in ${language.name}, in its normal writing system. Only the tags are in English.`}` },
    ];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      onStatus({ stage: attempt ? "Trying the lyrics again" : `Writing ${language.name} lyrics`, fraction: 0.92 });
      let raw = "";
      const stream = await engine.chat.completions.create({
        messages, stream: true, temperature: attempt ? 0.6 : 0.85, top_p: 0.9, frequency_penalty: 0.2,
        max_tokens: 1000, extra_body: { enable_thinking: false },
      });
      for await (const chunk of stream) {
        stopIfAborted(signal);
        raw += chunk.choices[0]?.delta?.content ?? "";
        onText(tidy(raw, sections));
      }
      stopIfAborted(signal);
      const lyrics = tidy(raw, sections);
      const lines = lyrics.split("\n").filter((l) => l && !l.startsWith("[")).length;
      const right = !language.script || writtenIn(lyrics)?.code === language.code;
      if (lines >= 2 && right) return lyrics;
      await engine.resetChat();
    }
    throw new Error("The lyric writer got stuck. Try again, or write a few lines yourself.");
  } catch (error) {
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    if (/stuck/.test(error.message)) throw error;
    console.error(error);
    throw new Error(/fetch|network|cache/i.test(`${error.name} ${error.message}`)
      ? "The lyric writer's download was interrupted. Check your internet and free space, then try again."
      : "The lyric writer couldn't run here. Close other tabs and apps and try again, or write the lyrics yourself.");
  } finally {
    // Free the memory before the music model starts.
    const finish = () => engine.unload().catch(() => {});
    if (signal.aborted && loading) loading.then(finish, finish); else await finish();
  }
}
