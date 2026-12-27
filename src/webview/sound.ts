import type { SoundCategory } from './types';

const AUDIO_FILES: Record<SoundCategory, readonly string[]> = {
  punch: ['punch_1.wav', 'punch_2.wav', 'punch_3.wav'],
  impact: ['impact_1.wav', 'impact_2.wav'],
  hurt: ['hurt_1.wav', 'hurt_2.wav'],
  stretch: ['stretch_1.wav', 'stretch_2.wav'],
  squash: ['squash_1.wav', 'squash_2.wav'],
  throw: ['throw_1.wav', 'throw_2.wav'],
  angry: ['angry_1.wav', 'angry_2.wav'],
  laugh: ['laugh_1.wav', 'laugh_2.wav'],
  dodge: ['dodge_1.wav', 'dodge_2.wav'],
  dizzy: ['dizzy_1.wav', 'dizzy_2.wav']
};

const CATEGORY_COOLDOWN_MS: Record<SoundCategory, number> = {
  punch: 65,
  impact: 110,
  hurt: 240,
  stretch: 280,
  squash: 120,
  throw: 180,
  angry: 450,
  laugh: 650,
  dodge: 240,
  dizzy: 750
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly buffers = new Map<SoundCategory, AudioBuffer[]>();
  private readonly lastVariant = new Map<SoundCategory, number>();
  private readonly lastPlayedAt = new Map<SoundCategory, number>();
  private loadingPromise: Promise<void> | null = null;

  private enabled: boolean;
  private volume: number; // 0..1
  private readonly audioBaseUrl: string;

  constructor(audioBaseUrl: string, initialEnabled = true, initialVolume = 0.75) {
    this.audioBaseUrl = audioBaseUrl.replace(/\/+$/, '');
    this.enabled = initialEnabled;
    this.volume = Math.max(0, Math.min(1, initialVolume));
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setEnabled(value: boolean): void {
    this.enabled = value;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(value ? this.volume : 0, this.ctx.currentTime);
    }
  }

  public setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime);
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public preload(): Promise<void> {
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      const ctx = this.ensureContext();
      if (!ctx || !this.audioBaseUrl) return;

      const entries = Object.entries(AUDIO_FILES) as Array<[SoundCategory, readonly string[]]>;
      await Promise.all(
        entries.map(async ([category, files]) => {
          const decoded: AudioBuffer[] = [];
          for (const file of files) {
            try {
              const res = await fetch(`${this.audioBaseUrl}/${file}`);
              if (!res.ok) continue;
              const arr = await res.arrayBuffer();
              const buf = await ctx.decodeAudioData(arr);
              decoded.push(buf);
            } catch {
              // Gracefully skip missing/unreadable audio files.
            }
          }
          if (decoded.length > 0) {
            this.buffers.set(category, decoded);
          }
        })
      );
    })();

    return this.loadingPromise;
  }

  public play(category: SoundCategory, gainScale = 1.0, rateJitter = 0.08): void {
    if (!this.enabled || this.volume <= 0.001) return;

    const nowMs = performance.now();
    const prevMs = this.lastPlayedAt.get(category) ?? 0;
    if (nowMs - prevMs < CATEGORY_COOLDOWN_MS[category]) return;
    this.lastPlayedAt.set(category, nowMs);

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (!this.loadingPromise) {
      void this.preload();
    }

    const pool = this.buffers.get(category);
    if (!pool || pool.length === 0) return;

    const prevIdx = this.lastVariant.get(category) ?? -1;
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && idx === prevIdx) {
      idx = (idx + 1) % pool.length;
    }
    this.lastVariant.set(category, idx);

    const source = ctx.createBufferSource();
    source.buffer = pool[idx];
    source.playbackRate.value = 1 + (Math.random() * 2 - 1) * rateJitter;

    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.05, Math.min(1.2, gainScale));

    source.connect(gain);
    gain.connect(this.masterGain);
    source.start(0);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
