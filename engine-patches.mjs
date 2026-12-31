// Small changes to the ACE-Step WebGPU engine so it fits computers with 8 GB of
// memory. Applied while building; the package in node_modules is not edited.
import { readFile } from "node:fs/promises";

const swap = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`Engine patch no longer fits: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
};

const PATCHES = [
  // Uploaded songs were encoded 15 seconds at a time, which takes about 12 GB of
  // graphics memory. Two seconds takes 1.6 GB. The encoder only looks a third of
  // a second to each side, so a 0.4 second overlap gives the same result.
  [/core[\\/]dist[\\/]vae[\\/]tiles\.js$/, (t) => {
    t = swap(t, "VAE_ENCODE_MAX_CHUNK_SAMPLES = 48_000 * 15", "VAE_ENCODE_MAX_CHUNK_SAMPLES = 48_000 * 2");
    return t.replace(/VAE_ENCODE_OVERLAP_SAMPLES = [^;]+;/, "VAE_ENCODE_OVERLAP_SAMPLES = 19_200;");
  }],
  // The text model and the lyric model were in memory together. Use one, free it, then load the other.
  [/webgpu[\\/]dist[\\/]text-condition-pipeline\.js$/, (t) => {
    const start = t.indexOf("    const qwen = await loadQwen3TextEncoder(");
    const end = t.indexOf("    const cache = new ComputePipelineCache(device);");
    if (start < 0 || end < start) throw new Error("Engine patch no longer fits: text pipeline");
    t = `${t.slice(0, start)}    const signalOption = options.signal === undefined ? {} : { signal: options.signal };
    const loadQwen = () => loadQwen3TextEncoder(device, qwenSource, signalOption);
    const loadAce = () => loadAceTextCondition(device, aceSource, signalOption);
${t.slice(end)}`;
    t = swap(t, "            let promptScratch;\n", "            let promptScratch;\n            let qwen;\n            let ace;\n");
    t = swap(t, "                const [promptRows, lyricRows]", "                qwen = await loadQwen();\n                const [promptRows, lyricRows]");
    t = swap(t, "ace.descriptor.lyricConfig", "aceDescriptor.lyricConfig");
    t = t.replaceAll("qwen.descriptor.config", "qwenDescriptor.config");
    t = swap(t, "                conditionScratch = new TextOnlyConditionScratch(device, config, lyricSeq, promptSeq);\n", "");
    t = swap(t, "                const packed = encodeTextOnlyCondition(", `                submitDispatches(device, dispatches, "ace.prompt");
                await device.queue.onSubmittedWorkDone();
                input.signal?.throwIfAborted();
                for (const dispatch of dispatches)
                    disposeDispatch(dispatch);
                dispatches = [];
                qwen.dispose();
                qwen = undefined;
                ace = await loadAce();
                conditionScratch = new TextOnlyConditionScratch(device, config, lyricSeq, promptSeq);
                const packed = encodeTextOnlyCondition(`);
    t = swap(t, "dispatches = [...dispatches, ...packed.dispatches];", "dispatches = packed.dispatches;");
    t = swap(t, "                promptScratch?.dispose();\n", "                promptScratch?.dispose();\n                qwen?.dispose();\n                ace?.dispose();\n");
    return swap(t, "            qwen.dispose();\n            ace.dispose();\n            cache.clear();", "            cache.clear();");
  }],
];

export const enginePatches = {
  name: "engine-patches",
  setup(build) {
    const used = new Set();
    build.onLoad({ filter: /ace-step-webgpu.*\.js$/ }, async ({ path }) => {
      const patch = PATCHES.find(([where]) => where.test(path));
      if (!patch) return undefined;
      used.add(patch);
      return { contents: patch[1](await readFile(path, "utf8")), loader: "js" };
    });
    build.onEnd(() => { if (used.size && used.size !== PATCHES.length) throw new Error("An engine patch was not applied"); });
  },
};
