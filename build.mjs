import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

const font = await readFile("node_modules/@fontsource-variable/familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2");
const css = (await readFile("src/style.css", "utf8")).replace("FONT", `data:font/woff2;base64,${font.toString("base64")}`);
const js = (await build({ entryPoints: ["src/main.js"], bundle: true, format: "esm", minify: true, target: "es2022", write: false, legalComments: "none", external: ["./lyrics-engine.js"] }))
  .outputFiles[0].text.replaceAll("</script", "<\\/script");
const sounds = await readFile("src/sounds.json", "utf8");
const html = (await readFile("src/template.html", "utf8")).replace("/*CSS*/", () => css).replace("/*SOUNDS*/", () => sounds).replace("/*JS*/", () => js);
await writeFile("index.html", html);
// The lyric writer is big and optional, so it stays in its own file.
await build({ entryPoints: ["src/lyrics-engine.js"], bundle: true, format: "esm", minify: true, target: "es2022", outfile: "lyrics-engine.js", legalComments: "none", external: ["url", "perf_hooks", "ws", "fs", "path", "module"] });
console.log(`index.html: ${Math.round(html.length / 1024)} KB`);
