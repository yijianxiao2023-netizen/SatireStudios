// Small changes to the ACE-Step WebGPU engine so it fits computers with 8 GB of
// memory. Applied while building; the package in node_modules is not edited.
import { readFile } from "node:fs/promises";

const swap = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`Engine patch no longer fits: ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
};

// The audio encoder and decoder made fresh scratch buffers for every layer and
// threw them away after each piece. These reuse a small set instead.
const reuseBuffers = (t, prefix) => {
  t = swap(t, `    const allocate = (channels, length, label) => {
        const buffer = createOutputBuffer(device, channels * length, \`${prefix}.\${label}\`);
        owned.push(buffer);
        return buffer;
    };`, `    const scratch = pool ?? { free: [], all: owned };
    const allocate = (channels, length, label) => {
        const need = Math.max(4, channels * length * 4);
        let best = -1;
        for (let i = 0; i < scratch.free.length; i += 1)
            if (scratch.free[i].size >= need && (best < 0 || scratch.free[i].size < scratch.free[best].size)) best = i;
        if (best >= 0) return scratch.free.splice(best, 1)[0];
        const buffer = createOutputBuffer(device, channels * length, \`${prefix}.\${label}\`);
        scratch.all.push(buffer);
        return buffer;
    };
    // Steps run in order, so a buffer is free once the step that reads it is listed.
    const free = (buffer) => scratch.free.push(buffer);`);
  t = swap(t, "            const second = allocate(", "            free(first);\n            const second = allocate(");
  t = swap(t, "            const pointwise = allocate(", "            free(convolved);\n            const pointwise = allocate(");
  t = swap(t, "            const summed = allocate(", "            free(second);\n            const summed = allocate(");
  t = swap(t, "            current = summed;", "            free(pointwise);\n            free(current);\n            current = summed;");
  // Short batches, so macOS doesn't decide the graphics chip is stuck.
  return `${t}
async function submitGently(device, dispatches, label, signal) {
    for (let i = 0; i < dispatches.length; i += 8) {
        signal?.throwIfAborted();
        submitDispatches(device, dispatches.slice(i, i + 8), label);
        await device.queue.onSubmittedWorkDone();
    }
}
`;
};
const dropPool = "        for (const buffer of pool.all) buffer.destroy();\n    }\n";

const PATCHES = [
  // Uploaded songs were encoded 15 seconds at a time, which took about 12 GB of
  // graphics memory. Six seconds with reused buffers takes about 0.6 GB. The
  // encoder only looks a third of a second to each side, so a 0.4 second overlap
  // gives the same result. Decoding uses longer pieces too, so less is done twice.
  [/core[\\/]dist[\\/]vae[\\/]tiles\.js$/, (t) => {
    t = swap(t, "VAE_ENCODE_MAX_CHUNK_SAMPLES = 48_000 * 15", "VAE_ENCODE_MAX_CHUNK_SAMPLES = 48_000 * 6");
    t = swap(t, "VAE_DECODE_CHUNK_FRAMES = 32;", "VAE_DECODE_CHUNK_FRAMES = 128;");
    return t.replace(/VAE_ENCODE_OVERLAP_SAMPLES = [^;]+;/, "VAE_ENCODE_OVERLAP_SAMPLES = 19_200;");
  }],
  [/webgpu[\\/]dist[\\/]vae-encoder\.js$/, (t) => {
    t = reuseBuffers(t, "vae-enc");
    t = swap(t, "export function encodeOobleckEncoder(cache, pcm, samples, weights, config, options = {}) {", "export function encodeOobleckEncoder(cache, pcm, samples, weights, config, options = {}) {\n    const pool = options.pool;");
    t = swap(t, "        const downsampled = allocate(", "        free(current);\n        const downsampled = allocate(");
    t = swap(t, "        current = downsampled;", "        free(activated);\n        current = downsampled;");
    t = swap(t, "    const projected = allocate(", "    free(current);\n    const projected = allocate(");
    t = swap(t, "    for (const [index, tile] of tiles.entries()) {", "    const pool = { free: [], all: [] };\n    try {\n    for (const [index, tile] of tiles.entries()) {\n        options.onProgress?.(index, tiles.length);");
    t = swap(t, "                sample: options.sample === true,", "                pool,\n                sample: options.sample === true,");
    t = swap(t, 'submitDispatches(device, encoded.dispatches, "vae-encode.window");', 'await submitGently(device, encoded.dispatches, "vae-encode.window", options.signal);');
    t = swap(t, "                for (const buffer of encoded.owned)\n                    buffer.destroy();", "");
    t = swap(t, "            for (const buffer of owned)\n                buffer.destroy();", "            for (const buffer of owned)\n                buffer.destroy();\n            pool.free = [...pool.all];");
    return swap(t, "    const latents = new Float32Array(frames * latentChannels);", `    } finally {\n${dropPool}    const latents = new Float32Array(frames * latentChannels);`);
  }],
  [/webgpu[\\/]dist[\\/]vae-decoder\.js$/, (t) => {
    t = reuseBuffers(t, "vae");
    t = swap(t, "export function encodeOobleckDecoder(cache, latent, frames, weights, config) {", "export function encodeOobleckDecoder(cache, latent, frames, weights, config, pool) {");
    t = swap(t, "        const upsampled = allocate(", "        free(current);\n        const upsampled = allocate(");
    t = swap(t, "        current = upsampled;", "        free(activated);\n        current = upsampled;");
    t = swap(t, "    const output = allocate(config.audioChannels", "    free(current);\n    const output = allocate(config.audioChannels");
    t = swap(t, "    for (const tile of tiles) {", "    const pool = { free: [], all: [] };\n    let finished = 0;\n    try {\n    for (const tile of tiles) {\n        options.onProgress?.(finished, tiles.length);\n        finished += 1;");
    t = swap(t, "encodeOobleckDecoder(cache, window, windowFrames, weights, config);", "encodeOobleckDecoder(cache, window, windowFrames, weights, config, pool);");
    t = swap(t, 'submitDispatches(device, decoded.dispatches, "vae.decode");', 'await submitGently(device, decoded.dispatches, "vae.decode", options.signal);');
    t = swap(t, "            for (const buffer of decoded.owned)\n                buffer.destroy();", "            pool.free = [...pool.all];");
    return swap(t, "    if (pcm === undefined)\n        throw new RangeError(", `    } finally {\n${dropPool}    if (pcm === undefined)\n        throw new RangeError(`);
  }],
  // Say how far along the audio steps are.
  [/webgpu[\\/]dist[\\/]ace-step\.js$/, (t) => swap(t, "                sample: options.sample ?? false,", "                sample: options.sample ?? false,\n                onProgress: options.onProgress,")],
  [/webgpu[\\/]dist[\\/]text-to-music\.js$/, (t) => swap(t, "vae.descriptor.config, input.signal === undefined ? {} : { signal: input.signal });", 'vae.descriptor.config, { signal: input.signal, onProgress: (done, total) => progress?.("vae", done, total) });')],
  // Load the next layer from storage while the graphics chip works on this one.
  [/webgpu[\\/]dist[\\/]ace-dit-streaming\.js$/, (t) => {
    t = swap(t, "    const head = await reader.loadModelHead(readOptions(\"head\"));\n", `    const load = (index) => {
        const layer = index < config.numHiddenLayers ? reader.loadLayer(index, readOptions(index)) : undefined;
        layer?.catch(() => { });
        return layer;
    };
    let upcoming;
    const head = await reader.loadModelHead(readOptions("head"));
`);
    t = swap(t, "            const layer = await reader.loadLayer(index, readOptions(index));", "            const layer = await (upcoming ?? load(index));\n            upcoming = load(index + 1);");
    return swap(t, "    finally {\n        head.dispose();", "    finally {\n        await upcoming?.then((layer) => layer.dispose(), () => { });\n        head.dispose();");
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
