import type { KokoroVoiceId } from "../types";

export class AcousticAudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private warmthFilter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private browserSpeaking = false;
  private speechFallbackEnergy = 0;

  /**
   * Must be called synchronously inside a user gesture (click/tap) so mobile
   * Android/iOS browsers allow immediate audio & speech playback afterwards.
   */
  unlock() {
    const ctx = this.ensureContext();
    try {
      const silent = ctx.createBuffer(1, 1, 24000);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context is already unlocked
    }

    // Prime SpeechSynthesis queue on mobile browsers
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // Ignore
      }
    }
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioContext({ sampleRate: 24000 });
      this.warmthFilter = this.ctx.createBiquadFilter();
      this.warmthFilter.type = "lowshelf";
      this.warmthFilter.frequency.value = 180;
      this.warmthFilter.gain.value = 1.6;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -16;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 3;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.15;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.78;

      this.warmthFilter.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  enqueuePcmChunk(
    samples: Float32Array,
    sampleRate = 24000,
    onEndedAll?: () => void
  ): number {
    const ctx = this.ensureContext();
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.warmthFilter!);

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.02) {
      this.nextStartTime = now + 0.02;
    }

    const startAt = this.nextStartTime;
    this.nextStartTime += buffer.duration;
    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && onEndedAll) {
        onEndedAll();
      }
    };

    source.start(startAt);
    return buffer.duration;
  }

  playBuffer(samples: Float32Array, sampleRate = 24000, playbackRate = 1.0, onEnded?: () => void) {
    this.stopPlayback();
    const ctx = this.ensureContext();
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    source.connect(this.warmthFilter!);

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      onEnded?.();
    };
    source.start();
  }

  /**
   * Instant zero-latency speech fallback using the device's highest-quality natural
   * voice while Kokoro-82M neural weights finish loading in the background.
   */
  speakWithBrowserVoice(
    text: string,
    voiceId: KokoroVoiceId,
    rate = 1.0
  ): Promise<void> {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const synth = window.speechSynthesis;
      try {
        synth.cancel();
      } catch {
        // Ignore
      }

      const cleanText = text.replace(/\s+/g, " ").trim();
      if (!cleanText) {
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(cleanText);
      const voices = synth.getVoices();
      const wantsFemale = voiceId.startsWith("af_") || voiceId.startsWith("bf_");
      const wantsBritish = voiceId.startsWith("bf_") || voiceId.startsWith("bm_");

      const preferred = voices.find((v) => {
        const n = v.name.toLowerCase();
        const langMatch = wantsBritish ? v.lang.startsWith("en-GB") : v.lang.startsWith("en-US");
        if (!langMatch) return false;
        const looksNatural =
          n.includes("natural") ||
          n.includes("google") ||
          n.includes("samantha") ||
          n.includes("daniel") ||
          n.includes("ava") ||
          n.includes("aria") ||
          n.includes("serena");
        const genderMatch = wantsFemale
          ? !n.includes("male") && !n.includes("daniel") && !n.includes("george") && !n.includes("david")
          : n.includes("male") || n.includes("daniel") || n.includes("david") || n.includes("mark");
        return looksNatural && genderMatch;
      });

      const fallbackEnglish =
        preferred ||
        voices.find((v) => v.lang.startsWith("en-") && v.name.toLowerCase().includes("google")) ||
        voices.find((v) => v.lang.startsWith("en"));

      if (fallbackEnglish) {
        utterance.voice = fallbackEnglish;
      }
      utterance.rate = Math.max(0.85, Math.min(1.25, rate));
      utterance.pitch = wantsFemale ? 1.03 : 0.96;

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.browserSpeaking = false;
        this.speechFallbackEnergy = 0;
        clearInterval(energyTimer);
        clearTimeout(safetyTimer);
        resolve();
      };

      this.browserSpeaking = true;
      const energyTimer = window.setInterval(() => {
        if (this.browserSpeaking) {
          this.speechFallbackEnergy = 0.25 + Math.random() * 0.45;
        }
      }, 90);

      // Guard against mobile speechSynthesis stalling without firing onend
      const estimatedMs = Math.max(4500, cleanText.length * 95 + 2000);
      const safetyTimer = window.setTimeout(finish, estimatedMs);

      utterance.onend = finish;
      utterance.onerror = finish;

      try {
        synth.speak(utterance);
      } catch {
        finish();
      }
    });
  }

  stopPlayback() {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped source
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;

    if (this.browserSpeaking && typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    this.browserSpeaking = false;
    this.speechFallbackEnergy = 0;
  }

  isSpeaking(): boolean {
    return this.activeSources.size > 0 || this.browserSpeaking;
  }

  getOutputEnergy(): number {
    if (this.browserSpeaking && this.activeSources.size === 0) {
      return this.speechFallbackEnergy;
    }
    if (!this.analyser || this.activeSources.size === 0) return 0;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    let sum = 0;
    const count = Math.min(48, data.length);
    for (let i = 0; i < count; i++) sum += data[i];
    return Math.min(1, sum / (count * 145));
  }
}

export function encodeWavBlob(samples: Float32Array, sampleRate = 24000): Blob {
  const numChannels = 1;
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}
