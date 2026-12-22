class SoundFxEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', gainVal = 0.08, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(gainVal, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  playRide(): void {
    this.tone(330, 0.16, 'triangle', 0.09, 0);
    this.tone(440, 0.18, 'triangle', 0.09, 0.08);
    this.tone(660, 0.28, 'sine', 0.1, 0.16);
  }

  playCall(): void {
    this.tone(520, 0.08, 'triangle', 0.07, 0);
    this.tone(780, 0.1, 'sine', 0.05, 0.04);
  }

  playAttack(): void {
    this.tone(240, 0.12, 'sawtooth', 0.06, 0);
    this.tone(480, 0.16, 'sawtooth', 0.05, 0.05);
  }

  playGuard(): void {
    this.tone(680, 0.1, 'square', 0.05, 0);
    this.tone(920, 0.16, 'triangle', 0.06, 0.03);
  }

  playTrigger(isOver = false): void {
    this.tone(587, 0.12, 'sine', 0.09, 0);
    this.tone(784, 0.12, 'sine', 0.09, 0.07);
    this.tone(1046, 0.22, 'triangle', 0.1, 0.14);
    if (isOver) {
      this.tone(1568, 0.4, 'sine', 0.12, 0.22);
    }
  }

  playDamage(): void {
    this.tone(140, 0.18, 'sawtooth', 0.11, 0);
    this.tone(95, 0.24, 'triangle', 0.1, 0.06);
  }

  playVictory(): void {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.09, i * 0.1));
  }
}

export const soundFx = new SoundFxEngine();
