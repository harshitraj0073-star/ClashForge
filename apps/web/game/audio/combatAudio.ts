import type { WeaponId } from "@clashforge/shared";

const MUTE_STORAGE_KEY = "clashforge:audio:muted";

/**
 * Procedural Web Audio API foley & combat sound engine.
 * Zero external assets, 100% SSR-safe, and gracefully no-ops when
 * AudioContext is unavailable or blocked prior to user gesture.
 */
class CombatAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private uiGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private volume = 0.85;
  private sfxVolume = 0.9;
  private uiVolume = 0.8;

  constructor() {
    this.muted = this.readMutedFromStorage();
  }

  private readMutedFromStorage(): boolean {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  }

  private writeMutedToStorage(value: boolean): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, value ? "true" : "false");
    } catch {
      // Ignore storage errors in private browsing / restricted environments.
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.sfxGain = this.ctx.createGain();
        this.uiGain = this.ctx.createGain();
        this.applyBusGains();
        this.sfxGain.connect(this.masterGain);
        this.uiGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
        this.masterGain = null;
        this.sfxGain = null;
        this.uiGain = null;
        return null;
      }
    }

    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }

    return this.ctx;
  }

  private applyBusGains(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volume, now);
    this.sfxGain?.gain.setValueAtTime(this.sfxVolume, now);
    this.uiGain?.gain.setValueAtTime(this.uiVolume, now);
  }

  private getOutputNode(ctx: AudioContext, bus: "sfx" | "ui" = "sfx"): AudioNode {
    if (!this.masterGain) {
      this.masterGain = ctx.createGain();
      this.sfxGain = ctx.createGain();
      this.uiGain = ctx.createGain();
      this.applyBusGains();
      this.sfxGain.connect(this.masterGain);
      this.uiGain.connect(this.masterGain);
      this.masterGain.connect(ctx.destination);
    }
    return bus === "ui" ? (this.uiGain ?? this.masterGain) : (this.sfxGain ?? this.masterGain);
  }

  /** Subtle ±6% pitch randomization multiplier. */
  private jitter(spread = 0.06): number {
    return 1 + (Math.random() * 2 - 1) * spread;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  /** Unlock / resume AudioContext on first user gesture. */
  public unlock(): void {
    if (typeof window === "undefined") return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.writeMutedToStorage(muted);
    this.applyBusGains();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.85));
    this.volume = clamped;
    this.applyBusGains();
  }

  public setMix(mix: {
    masterVolume: number;
    sfxVolume: number;
    uiVolume: number;
    muted: boolean;
  }): void {
    this.volume = Math.max(0, Math.min(1, mix.masterVolume));
    this.sfxVolume = Math.max(0, Math.min(1, mix.sfxVolume));
    this.uiVolume = Math.max(0, Math.min(1, mix.uiVolume));
    this.muted = mix.muted;
    this.writeMutedToStorage(mix.muted);
    this.applyBusGains();
  }

  /** Subtle warm chime for Quick Emotes & UI confirmation. */
  public playUiChime(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const out = this.getOutputNode(ctx, "ui");
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.08);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  /** Filtered noise whoosh: tight/fast for sword_shield, deep/slow for great_sword. */
  public playSwing(weaponId: WeaponId, isHeavy = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const isHammer = weaponId === "great_sword";
    const duration = (isHammer ? 0.28 : 0.14) * (isHeavy ? 1.25 : 1);

    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.setValueAtTime(isHammer ? 1.6 : 2.8, now);
    const startFreq = (isHammer ? 420 : 1400) * pitch;
    const endFreq = (isHammer ? 140 : 480) * pitch;
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

    const gain = ctx.createGain();
    const peak = isHammer ? 0.24 : 0.16;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + duration * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.getOutputNode(ctx));

    src.start(now);
    src.stop(now + duration + 0.02);
  }

  /** Sharp blade cut + punch vs. heavy sub-bass hammer thud. */
  public playHit(weaponId: WeaponId, isHeavy = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const out = this.getOutputNode(ctx);
    const isHammer = weaponId === "great_sword";
    const heavyScale = isHeavy ? 1.25 : 1;

    // Low punch / sub-bass thud
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = isHammer ? "sine" : "triangle";
    const startHz = (isHammer ? 120 : 190) * pitch;
    const endHz = (isHammer ? 34 : 58) * pitch;
    const bodyDur = (isHammer ? 0.22 : 0.12) * heavyScale;

    bodyOsc.frequency.setValueAtTime(startHz, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(endHz, now + bodyDur);
    bodyGain.gain.setValueAtTime(isHammer ? 0.38 : 0.24, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + bodyDur);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(out);
    bodyOsc.start(now);
    bodyOsc.stop(now + bodyDur + 0.02);

    // Transient bite (sharp blade cut or hammer crunch)
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = isHammer ? "lowpass" : "highpass";
    filter.frequency.setValueAtTime((isHammer ? 650 : 1800) * pitch, now);

    const noiseGain = ctx.createGain();
    const noiseDur = isHammer ? 0.1 : 0.07;
    noiseGain.gain.setValueAtTime(isHammer ? 0.2 : 0.22, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + noiseDur);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(now);
    noise.stop(now + noiseDur + 0.02);
  }

  /** Damped metallic shield clang. */
  public playBlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const out = this.getOutputNode(ctx);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = "triangle";
    osc2.type = "square";
    osc1.frequency.setValueAtTime(340 * pitch, now);
    osc1.frequency.exponentialRampToValueAtTime(170 * pitch, now + 0.11);
    osc2.frequency.setValueAtTime(515 * pitch, now);
    osc2.frequency.exponentialRampToValueAtTime(240 * pitch, now + 0.09);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(620 * pitch, now);
    filter.Q.setValueAtTime(2.5, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.13);
    osc2.stop(now + 0.13);
  }

  /** Bright harmonic metallic ring (dual detuned high-Q oscillators + crisp transient). */
  public playParry(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const out = this.getOutputNode(ctx);

    const freqs = [1180 * pitch, 1775 * pitch];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.04, now + 0.28);

      filter.type = "bandpass";
      filter.frequency.setValueAtTime(f, now);
      filter.Q.setValueAtTime(8, now);

      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);

      osc.start(now);
      osc.stop(now + 0.36);
    }

    // Crisp transient ping
    const ping = ctx.createOscillator();
    const pingGain = ctx.createGain();
    ping.type = "triangle";
    ping.frequency.setValueAtTime(2600 * pitch, now);
    ping.frequency.exponentialRampToValueAtTime(900 * pitch, now + 0.04);
    pingGain.gain.setValueAtTime(0.16, now);
    pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    ping.connect(pingGain);
    pingGain.connect(out);
    ping.start(now);
    ping.stop(now + 0.05);
  }

  /** Low crack + descending shatter noise. */
  public playGuardBreak(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const out = this.getOutputNode(ctx);

    // Low crack
    const crack = ctx.createOscillator();
    const crackGain = ctx.createGain();
    crack.type = "sawtooth";
    crack.frequency.setValueAtTime(220 * pitch, now);
    crack.frequency.exponentialRampToValueAtTime(48 * pitch, now + 0.28);
    crackGain.gain.setValueAtTime(0.28, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    crack.connect(crackGain);
    crackGain.connect(out);
    crack.start(now);
    crack.stop(now + 0.32);

    // Descending shatter noise
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.setValueAtTime(2.2, now);
    filter.frequency.setValueAtTime(2200 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(280 * pitch, now + 0.34);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.22, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.37);
  }

  /** Short airy swoosh. */
  public playDodge(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.setValueAtTime(1.8, now);
    filter.frequency.setValueAtTime(600 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(1500 * pitch, now + 0.09);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.getOutputNode(ctx));

    noise.start(now);
    noise.stop(now + 0.12);
  }

  /** Crisp 3-2-1 tones + higher GO chime. */
  public playCountdownTick(step: number | "GO"): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter(0.02);
    const out = this.getOutputNode(ctx, "ui");

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (step === "GO") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(880 * pitch, now);
      osc.frequency.setValueAtTime(1320 * pitch, now + 0.06);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.3);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(520 * pitch, now);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.14);
    }
  }

  /** Dramatic low boom + resonant metallic tail. */
  public playKo(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const pitch = this.jitter();
    const out = this.getOutputNode(ctx);

    // Sub boom
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(140 * pitch, now);
    boom.frequency.exponentialRampToValueAtTime(32 * pitch, now + 0.55);
    boomGain.gain.setValueAtTime(0.42, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    boom.connect(boomGain);
    boomGain.connect(out);
    boom.start(now);
    boom.stop(now + 0.62);

    // Resonant metallic tail
    const tail = ctx.createOscillator();
    const tailFilter = ctx.createBiquadFilter();
    const tailGain = ctx.createGain();
    tail.type = "sawtooth";
    tail.frequency.setValueAtTime(240 * pitch, now);
    tail.frequency.exponentialRampToValueAtTime(110 * pitch, now + 0.65);

    tailFilter.type = "bandpass";
    tailFilter.frequency.setValueAtTime(480 * pitch, now);
    tailFilter.Q.setValueAtTime(5, now);

    tailGain.gain.setValueAtTime(0.16, now);
    tailGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

    tail.connect(tailFilter);
    tailFilter.connect(tailGain);
    tailGain.connect(out);
    tail.start(now);
    tail.stop(now + 0.72);
  }
}

export const combatAudio = new CombatAudio();
