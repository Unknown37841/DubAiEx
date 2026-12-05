class DubPlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 24000 * 20; // 20s ring buffer at 24kHz
    this.ring = new Float32Array(this.capacity);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;

    this.playing = false;
    this.prebufferSamples = Math.round(24000 * 0.14); // 140ms default
    this.rebufferSamples = Math.round(24000 * 0.14);
    this.fadeGain = 0;
    this.fadeStep = 1 / 128; // ~5.3ms smooth fade to eliminate clicks
    this.reportCounter = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'config') {
        if (typeof msg.prebufferSamples === 'number') {
          this.prebufferSamples = Math.max(256, msg.prebufferSamples);
        }
        if (typeof msg.rebufferSamples === 'number') {
          this.rebufferSamples = Math.max(256, msg.rebufferSamples);
        }
        return;
      }

      if (msg.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.available = 0;
        this.playing = false;
        this.fadeGain = 0;
        this.port.postMessage({ type: 'level', available: 0, active: false });
        return;
      }

      if (msg.type === 'forceStart') {
        if (this.available > 0) {
          this.playing = true;
        }
        return;
      }

      if (msg.type === 'push' && msg.samples) {
        const incoming = new Float32Array(msg.samples);
        const space = this.capacity - this.available;
        const count = Math.min(incoming.length, space);

        for (let i = 0; i < count; i++) {
          this.ring[this.writeIdx] = incoming[i];
          this.writeIdx = (this.writeIdx + 1) % this.capacity;
        }
        this.available += count;

        if (!this.playing && this.available >= this.prebufferSamples) {
          this.playing = true;
        }
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;

    const len = out.length;

    if (this.playing && this.available > 0) {
      const toRead = Math.min(len, this.available);
      for (let i = 0; i < toRead; i++) {
        this.fadeGain = Math.min(1, this.fadeGain + this.fadeStep);
        out[i] = this.ring[this.readIdx] * this.fadeGain;
        this.readIdx = (this.readIdx + 1) % this.capacity;
      }
      this.available -= toRead;

      if (toRead < len) {
        const taper = Math.min(32, toRead);
        for (let j = 0; j < taper; j++) {
          out[toRead - 1 - j] *= j / taper;
        }
        for (let i = toRead; i < len; i++) {
          out[i] = 0;
        }
        this.fadeGain = 0;
        this.playing = false;
        this.prebufferSamples = this.rebufferSamples;
      }
    } else {
      if (this.playing && this.available === 0) {
        this.playing = false;
        this.prebufferSamples = this.rebufferSamples;
      }
      for (let i = 0; i < len; i++) {
        this.fadeGain = Math.max(0, this.fadeGain - this.fadeStep);
        out[i] = 0;
      }
    }

    this.reportCounter += 1;
    if (this.reportCounter >= 8) {
      this.reportCounter = 0;
      this.port.postMessage({
        type: 'level',
        available: this.available,
        active: this.playing || this.available > 0,
      });
    }

    return true;
  }
}

registerProcessor('dub-playback-processor', DubPlaybackProcessor);
