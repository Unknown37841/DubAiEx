class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.batchSize = 1024;
    this.buffer = new Float32Array(this.batchSize);
    this.offset = 0;
  }

  process(inputs, outputs) {
    const inputChannels = inputs[0];
    const output = outputs[0]?.[0];

    if (output) {
      output.fill(0);
    }

    if (inputChannels?.length && inputChannels[0]?.length) {
      const ch0 = inputChannels[0];
      const ch1 = inputChannels.length > 1 ? inputChannels[1] : null;
      const len = ch0.length;

      for (let i = 0; i < len; i++) {
        this.buffer[this.offset++] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        if (this.offset >= this.batchSize) {
          const outBuf = this.buffer;
          this.port.postMessage(outBuf.buffer, [outBuf.buffer]);
          this.buffer = new Float32Array(this.batchSize);
          this.offset = 0;
        }
      }
    }

    return true;
  }
}

registerProcessor('pcm-processor', PcmCaptureProcessor);
