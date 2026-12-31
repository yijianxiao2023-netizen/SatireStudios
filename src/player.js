// Plays songs through Web Audio instead of an <audio> tag, because some places
// (like chat previews) block <audio> from opening files made in the page.
export class Player extends EventTarget {
  #ctx = null; #buffer = null; #node = null; #startedAt = 0; #offset = 0; #loading = 0;
  paused = true;

  /** Call from a click, so the browser allows sound later. */
  unlock() {
    this.#ctx ??= new AudioContext();
    if (this.#ctx.state !== "running") this.#ctx.resume().catch(() => {});
  }
  get duration() { return this.#buffer?.duration ?? 0; }
  get currentTime() {
    const t = this.paused ? this.#offset : this.#offset + this.#ctx.currentTime - this.#startedAt;
    return Math.max(0, Math.min(t, this.duration));
  }
  set currentTime(t) {
    const wasPlaying = !this.paused;
    this.#halt();
    this.#offset = Math.max(0, Math.min(t, this.duration));
    if (wasPlaying) this.#begin();
    this.#say("change");
  }
  async load(blob) {
    this.clear();
    this.unlock();
    const ticket = this.#loading;
    const buffer = await this.#ctx.decodeAudioData(await blob.arrayBuffer());
    if (ticket !== this.#loading) return false; // another song was picked meanwhile
    this.#buffer = buffer;
    return true;
  }
  play() {
    if (!this.#buffer || !this.paused) return;
    this.unlock();
    if (this.#offset >= this.duration - 0.05) this.#offset = 0;
    this.#begin();
    this.#say("change");
  }
  pause() {
    if (this.paused) return;
    const t = this.currentTime;
    this.#halt();
    this.#offset = t;
    this.#say("change");
  }
  clear() { this.#loading += 1; this.#halt(); this.#buffer = null; this.#offset = 0; this.#say("change"); }
  #begin() {
    const node = this.#ctx.createBufferSource();
    node.buffer = this.#buffer;
    node.connect(this.#ctx.destination);
    node.onended = () => { if (this.#node === node) { this.#halt(); this.#offset = 0; this.#say("change"); } };
    node.start(0, this.#offset);
    this.#node = node;
    this.#startedAt = this.#ctx.currentTime;
    this.paused = false;
  }
  #halt() {
    const node = this.#node;
    this.#node = null;
    this.paused = true;
    if (node) { node.onended = null; node.stop(); node.disconnect(); }
  }
  #say(name) { this.dispatchEvent(new Event(name)); }
}
