class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSamples = 3200; // 200ms @ 16kHz
    this.buffer = [];
    this.muted = false;

    this.port.onmessage = ({ data }) => {
      if (data.type === "setMuted") {
        this.muted = Boolean(data.isMuted);
      } else if (data.type === "setSampleRate" && data.sampleRate) {
        this.targetSampleRate = Number(data.sampleRate);
      }
    };
  }

  downsample(input, fromRate, toRate) {
    if (fromRate === toRate) return input;
    const ratio = fromRate / toRate;
    const outLength = Math.max(1, Math.floor(input.length / ratio));
    const output = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += input[j];
        count++;
      }
      output[i] = count > 0 ? sum / count : input[start] || 0;
    }
    return output;
  }

  process(inputs) {
    const firstInput = inputs[0];
    if (!firstInput || firstInput.length === 0) return true;
    const channel = firstInput[0];
    if (!channel || channel.length === 0) return true;

    const resampled = this.downsample(channel, sampleRate, this.targetSampleRate);
    let sqSum = 0;
    for (let i = 0; i < resampled.length; i++) {
      const s = this.muted ? 0 : resampled[i];
      this.buffer.push(s);
      sqSum += s * s;
    }
    const rms = Math.sqrt(sqSum / resampled.length);

    if (this.buffer.length >= this.chunkSamples) {
      const pcm16 = new Int16Array(this.buffer.length);
      for (let i = 0; i < this.buffer.length; i++) {
        const clamped = Math.max(-1, Math.min(1, this.buffer[i]));
        pcm16[i] = clamped < 0 ? clamped * 32768 : clamped * 32767;
      }
      this.port.postMessage({ pcm16: pcm16.buffer, rms }, [pcm16.buffer]);
      this.buffer = [];
    }
    return true;
  }
}

registerProcessor("pcm-capture-processor", PcmCaptureProcessor);
