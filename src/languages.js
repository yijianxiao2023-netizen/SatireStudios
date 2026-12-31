// Works out which language to sing in, from things like "in Russian".
const L = (name, code, words, script) => ({ name, code, words, script });
export const LANGUAGES = [
  L("English", "en", "english"),
  L("Russian", "ru", "russian|на русском|по-русски", /[а-яё]/i),
  L("Japanese", "ja", "japanese|日本語", /[\u3040-\u30ff]/),
  L("Korean", "ko", "korean|한국어", /[\uac00-\ud7af]/),
  L("Chinese", "zh", "chinese|mandarin|中文|普通话", /[\u4e00-\u9fff]/),
  L("Cantonese", "yue", "cantonese|粤语|粵語"),
  L("Spanish", "es", "spanish|español"),
  L("French", "fr", "french|français"),
  L("German", "de", "german|auf deutsch"),
  L("Italian", "it", "italian|italiano"),
  L("Portuguese", "pt", "portuguese|português"),
  L("Ukrainian", "uk", "ukrainian|українською", /[іїєґ]/i),
  L("Polish", "pl", "polish|po polsku"),
  L("Dutch", "nl", "dutch|nederlands"),
  L("Swedish", "sv", "swedish|på svenska"),
  L("Turkish", "tr", "turkish|türkçe"),
  L("Greek", "el", "greek|ελληνικά", /[α-ωά-ώ]/i),
  L("Arabic", "ar", "arabic|بالعربية", /[\u0600-\u06ff]/),
  L("Hebrew", "he", "hebrew|בעברית", /[\u0590-\u05ff]/),
  L("Hindi", "hi", "hindi|हिंदी|हिन्दी", /[\u0900-\u097f]/),
  L("Thai", "th", "thai|ภาษาไทย", /[\u0e00-\u0e7f]/),
  L("Vietnamese", "vi", "vietnamese|tiếng việt"),
  L("Indonesian", "id", "indonesian|bahasa indonesia"),
];
export const byName = (name) => LANGUAGES.find((l) => l.name === name);

const ASCII = (l) => l.words.split("|").filter((w) => /^[a-z]+$/.test(w)).join("|");
const NATIVE = (l) => l.words.split("|").filter((w) => !/^[a-z]+$/.test(w) || ["italiano", "nederlands"].includes(w)).join("|");
// "in Russian", "sing it in Japanese", "Korean lyrics", but not "in Spanish style" or "Russian folk dance".
const asked = (l) => new RegExp(
  `\\b(?:in|using|language(?: is)?:?)\\s+(?:the\\s+)?(?:${ASCII(l)})\\b(?!\\s+(?:style|guitar|village|town|city|garden|class|food|folk|jazz|club))`
  + `|\\b(?:${ASCII(l)})[\\s-]+(?:language|lyrics?|vocals?|singing|singer|words|song)\\b`
  + (NATIVE(l) ? `|${NATIVE(l)}` : ""), "i");
const PATTERNS = LANGUAGES.map((l) => [l, asked(l)]);

/** The language a description asks for, or undefined. */
export function askedFor(text) {
  let best; let at = Infinity;
  for (const [l, re] of PATTERNS) { const i = text.search(re); if (i >= 0 && i < at) { best = l; at = i; } }
  return best;
}
/** Description without the "in Russian" part, for song titles. */
export function withoutLanguage(text) {
  let out = text;
  for (const l of LANGUAGES) out = out.replace(new RegExp(`[,.]?\\s*\\b(?:sung |sing it |sing |but )?in\\s+(?:${ASCII(l)})\\b(?!\\s+(?:style|guitar|village|town|city|garden|class|food|folk|jazz|club))`, "gi"), "");
  return out.trim();
}
/** The language some text is written in, where its alphabet makes that clear. */
export function writtenIn(text) {
  const letters = text.replace(/\[[^\]]*\]/g, "");
  const total = (letters.match(/\p{L}/gu) || []).length;
  if (!total) return undefined;
  const share = (l) => (letters.match(new RegExp(l.script, `${l.script.flags}g`)) || []).length / total;
  if (share(byName("Japanese")) > 0.1) return byName("Japanese");
  if (share(byName("Ukrainian")) > 0.02) return byName("Ukrainian");
  return LANGUAGES.find((l) => l.script && l.name !== "Ukrainian" && share(l) > 0.4);
}
