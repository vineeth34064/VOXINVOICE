class VoicePcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.remaining = this.ratio;
    this.sum = 0;
    this.frame = new Int16Array(1600);
    this.count = 0;
    this.stopped = false;
    this.port.onmessage = event => {
      if (event.data !== 'flush') return;
      this.stopped = true;
      if (this.count) this.send();
      this.port.postMessage('flushed');
    };
  }

  send() {
    const data = this.count === this.frame.length ? this.frame : this.frame.slice(0, this.count);
    this.port.postMessage(data.buffer, [data.buffer]);
    this.frame = new Int16Array(1600);
    this.count = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (const sample of mono) {
      let available = 1;
      while (available > 1e-8) {
        const overlap = Math.min(available, this.remaining);
        this.sum += sample * overlap;
        available -= overlap;
        this.remaining -= overlap;
        if (this.remaining < 1e-8) {
          const value = Math.max(-1, Math.min(1, this.sum / this.ratio));
          this.frame[this.count++] = value * (value < 0 ? 32768 : 32767);
          if (this.count === this.frame.length) this.send();
          this.remaining = this.ratio;
          this.sum = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('vox-voice-pcm', VoicePcmCapture);
