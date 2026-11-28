class PcmPlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.current = null;
    this.cursor = 0;
    this.sourceRate = 16000;
    this.finished = true;

    this.port.onmessage = ({ data }) => {
      if (data.type === "setSampleRate" && data.sampleRate) {
        this.sourceRate = Number(data.sampleRate);
      } else if (data.type === "enqueue" && data.buffer) {
        const evenLen = data.buffer.byteLength - (data.buffer.byteLength % 2);
        if (evenLen <= 0) return;
        const pcm16 = new Int16Array(data.buffer, 0, evenLen / 2);
        const resampled = this.upsample(pcm16, this.sourceRate, sampleRate);
        this.queue.push(resampled);
        if (this.finished) {
          this.finished = false;
          this.port.postMessage({ type: "playback_state", playing: true });
        }
      } else if (data.type === "interrupt") {
        this.queue = [];
        this.current = null;
        this.cursor = 0;
        if (!this.finished) {
          this.finished = true;
          this.port.postMessage({ type: "playback_state", playing: false });
        }
      }
    };
  }

  upsample(pcm16, fromRate, toRate) {
    if (fromRate === toRate) {
      const out = new Float32Array(pcm16.length);
      for (let i = 0; i < pcm16.length; i++) out[i] = pcm16[i] / 32768;
      return out;
    }
    const ratio = fromRate / toRate;
    const outLen = Math.max(1, Math.floor(pcm16.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = pcm16[idx] / 32768;
      const s1 = pcm16[Math.min(pcm16.length - 1, idx + 1)] / 32768;
      out[i] = s0 + (s1 - s0) * frac;
    }
    return out;
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;

    for (let i = 0; i < out.length; i++) {
      if (!this.current) {
        if (this.queue.length === 0) {
          out[i] = 0;
          if (!this.finished) {
            this.finished = true;
            this.port.postMessage({ type: "playback_state", playing: false });
          }
          continue;
        }
        this.current = this.queue.shift();
        this.cursor = 0;
      }
      out[i] = this.current[this.cursor++];
      if (this.cursor >= this.current.length) {
        this.current = null;
      }
    }
    return true;
  }
}

registerProcessor("pcm-playback-processor", PcmPlaybackProcessor);
