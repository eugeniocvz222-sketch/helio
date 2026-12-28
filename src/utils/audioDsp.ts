import type { EqSettings } from "../types";

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/**
 * Grafo DSP ligero de Web Audio API para Windows/PC:
 * audio -> EQ 10 bandas -> BassBoost lowshelf -> Gain (ReplayGain/Fade) -> Reverb send -> destination
 */
export class AudioDspChain {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private bands: BiquadFilterNode[] = [];
  private bassFilter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private attachedEl: HTMLAudioElement | null = null;

  private buildImpulseResponse(ctx: AudioContext): AudioBuffer {
    const duration = 2.0;
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * duration);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const decay = Math.pow(1 - i / length, 2.6);
        data[i] = (Math.random() * 2 - 1) * decay * 0.45;
      }
    }
    return impulse;
  }

  attach(audioEl: HTMLAudioElement): void {
    if (this.attachedEl === audioEl) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audioEl);

      const bands = EQ_FREQUENCIES.map((freq, idx) => {
        const f = ctx.createBiquadFilter();
        f.type = idx === 0 ? "lowshelf" : idx === EQ_FREQUENCIES.length - 1 ? "highshelf" : "peaking";
        f.frequency.value = freq;
        f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });

      const bassFilter = ctx.createBiquadFilter();
      bassFilter.type = "lowshelf";
      bassFilter.frequency.value = 95;
      bassFilter.gain.value = 0;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 1;

      const dryGain = ctx.createGain();
      dryGain.gain.value = 1;

      const wetGain = ctx.createGain();
      wetGain.gain.value = 0;

      const convolver = ctx.createConvolver();
      convolver.buffer = this.buildImpulseResponse(ctx);

      let node: AudioNode = source;
      for (const b of bands) {
        node.connect(b);
        node = b;
      }
      node.connect(bassFilter);
      bassFilter.connect(masterGain);

      masterGain.connect(dryGain);
      dryGain.connect(ctx.destination);

      masterGain.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(ctx.destination);

      this.ctx = ctx;
      this.source = source;
      this.bands = bands;
      this.bassFilter = bassFilter;
      this.masterGain = masterGain;
      this.dryGain = dryGain;
      this.wetGain = wetGain;
      this.convolver = convolver;
      this.attachedEl = audioEl;
    } catch {
      // fallback silently to raw audio element if Web Audio fails
    }
  }

  resumeIfNeeded(): void {
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
  }

  applyEq(eq: EqSettings, audioEl: HTMLAudioElement | null, replayGainDb: number | null | undefined): void {
    if (this.bands.length === EQ_FREQUENCIES.length) {
      for (let i = 0; i < this.bands.length; i++) {
        const gain = eq.enabled ? Math.max(-12, Math.min(12, eq.bands[i] ?? 0)) : 0;
        this.bands[i].gain.value = gain;
      }
    }
    if (this.bassFilter) {
      this.bassFilter.gain.value = eq.enabled ? (Math.max(0, Math.min(100, eq.bassBoost)) / 100) * 10 : 0;
    }
    if (this.wetGain && this.dryGain) {
      this.wetGain.gain.value = eq.slowedReverb ? 0.34 : 0;
      this.dryGain.gain.value = eq.slowedReverb ? 0.86 : 1;
    }
    if (this.masterGain) {
      const db = eq.replayGainEnabled && typeof replayGainDb === "number" ? replayGainDb : 0;
      const clampedDb = Math.max(-12, Math.min(6, db));
      this.masterGain.gain.value = Math.pow(10, clampedDb / 20);
    }
    if (audioEl) {
      const targetRate = eq.slowedReverb ? Math.min(eq.speed, 0.86) : eq.speed;
      audioEl.playbackRate = Math.max(0.5, Math.min(2, targetRate));
      const el = audioEl as HTMLAudioElement & { preservesPitch?: boolean };
      if ("preservesPitch" in el) {
        el.preservesPitch = eq.slowedReverb ? false : eq.pitchPreserve;
      }
    }
  }

  dispose(): void {
    try {
      this.source?.disconnect();
      this.bands.forEach((b) => b.disconnect());
      this.bassFilter?.disconnect();
      this.masterGain?.disconnect();
      this.dryGain?.disconnect();
      this.wetGain?.disconnect();
      this.convolver?.disconnect();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.attachedEl = null;
  }
}
