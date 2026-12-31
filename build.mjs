import { build } from "esbuild";
import { enginePatches } from "./engine-patches.mjs";
import { readFile, writeFile } from "node:fs/promises";

const font = await readFile("node_modules/@fontsource-variable/familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2");
const css = (await readFile("src/style.css", "utf8")).replace("FONT", `data:font/woff2;base64,${font.toString("base64")}`);
const js = (await build({ entryPoints: ["src/main.js"], bundle: true, format: "esm", minify: true, target: "es2022", write: false, legalComments: "none", plugins: [enginePatches] }))
  .outputFiles[0].text.replaceAll("</script", "<\\/script");
const sounds = await readFile("src/sounds.json", "utf8");
const html = (await readFile("src/template.html", "utf8")).replace("/*CSS*/", () => css).replace("/*SOUNDS*/", () => sounds).replace("/*JS*/", () => js);
await writeFile("index.html", html);
console.log(`index.html: ${Math.round(html.length / 1024)} KB`);
