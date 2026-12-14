export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  // Kontinuierliche Audio-Knoten (Schnee-Carving, Fahrtwind, Schlepplift)
  private masterGain: GainNode | null = null;
  private carveFilter: BiquadFilterNode | null = null;
  private carveGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private liftOsc: OscillatorNode | null = null;
  private liftGain: GainNode | null = null;
  private liftPulseTimer = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.75, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.setupContinuousGraphs();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private setupContinuousGraphs(): void {
    if (!this.ctx) return;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.75;
    this.masterGain.connect(this.ctx.destination);

    // 2 Sekunden loopender Rosa/Weiß-Rauschpuffer
    const sampleRate = this.ctx.sampleRate;
    const bufferSize = sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.296516;
      b2 = 0.57000 * b2 + white * 1.052691;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.18;
    }

    // 1) Ski-Carving (Bandpass-Rauschen)
    const carveSrc = this.ctx.createBufferSource();
    carveSrc.buffer = noiseBuffer;
    carveSrc.loop = true;

    this.carveFilter = this.ctx.createBiquadFilter();
    this.carveFilter.type = 'bandpass';
    this.carveFilter.frequency.value = 900;
    this.carveFilter.Q.value = 1.4;

    this.carveGain = this.ctx.createGain();
    this.carveGain.gain.value = 0;

    carveSrc.connect(this.carveFilter);
    this.carveFilter.connect(this.carveGain);
    this.carveGain.connect(this.masterGain);
    carveSrc.start();

    // 2) Fahrtwind (Tiefpass-Rauschen)
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 420;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    // 3) Sanftes Schlepplift-Motorensummen
    this.liftOsc = this.ctx.createOscillator();
    this.liftOsc.type = 'triangle';
    this.liftOsc.frequency.value = 72;

    const liftFilter = this.ctx.createBiquadFilter();
    liftFilter.type = 'lowpass';
    liftFilter.frequency.value = 180;

    this.liftGain = this.ctx.createGain();
    this.liftGain.gain.value = 0;

    this.liftOsc.connect(liftFilter);
    liftFilter.connect(this.liftGain);
    this.liftGain.connect(this.masterGain);
    this.liftOsc.start();
  }

  public updateSkiAudio(speedNorm: number, carveAmount: number, inAir: boolean, active: boolean): void {
    if (!this.ctx || !this.carveGain || !this.carveFilter || !this.windGain || !this.windFilter) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active) {
      this.carveGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const clampedSpeed = Math.max(0, Math.min(1.4, speedNorm));
    const clampedCarve = Math.max(0, Math.min(1, carveAmount));

    const targetCarveGain = inAir
      ? 0.01
      : (0.04 + clampedCarve * 0.24) * Math.min(1, clampedSpeed * 1.15);
    const targetCarveFreq = 650 + clampedCarve * 1250 + clampedSpeed * 450;

    const targetWindGain = Math.pow(clampedSpeed, 1.4) * (inAir ? 0.22 : 0.14);
    const targetWindFreq = 260 + clampedSpeed * 820;

    this.carveGain.gain.setTargetAtTime(targetCarveGain, now, 0.05);
    this.carveFilter.frequency.setTargetAtTime(targetCarveFreq, now, 0.05);
    this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.06);
    this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.06);
  }

  public updateLiftAudio(active: boolean, dt: number): void {
    if (!this.ctx || !this.liftGain) return;
    const now = this.ctx.currentTime;

    if (!active) {
      this.liftGain.gain.setTargetAtTime(0, now, 0.1);
      this.liftPulseTimer = 0;
      return;
    }

    this.liftGain.gain.setTargetAtTime(0.055, now, 0.2);
    this.liftPulseTimer += dt;
    if (this.liftPulseTimer >= 1.6) {
      this.liftPulseTimer = 0;
      this.playPulleyClack();
    }
  }

  private playPulleyClack(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.07);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playGatePass(combo: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const semitones = Math.min(12, combo);
    const baseFreq = 523.25 * Math.pow(2, semitones / 12);

    [1, 1.25].forEach((mult, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(baseFreq * mult, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  public playJump(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.22);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playCrash(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.26);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;

    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playCountdown(isGo: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    g.gain.setValueAtTime(isGo ? 0.22 : 0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.42 : 0.2));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.44 : 0.22));
  }

  public playFinishFanfare(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.095;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (i === notes.length - 1 ? 0.55 : 0.22));
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  public playClick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playLiftTumble(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Rutsch-Abwärts-Sweep
    const slide = this.ctx.createOscillator();
    const gSlide = this.ctx.createGain();
    slide.type = 'triangle';
    slide.frequency.setValueAtTime(640, now);
    slide.frequency.exponentialRampToValueAtTime(125, now + 0.42);
    gSlide.gain.setValueAtTime(0.18, now);
    gSlide.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    slide.connect(gSlide);
    gSlide.connect(this.masterGain);
    slide.start(now);
    slide.stop(now + 0.45);

    // Schneehaufen-Plumps + Boing
    const boing = this.ctx.createOscillator();
    const gBoing = this.ctx.createGain();
    boing.type = 'sine';
    boing.frequency.setValueAtTime(160, now + 0.46);
    boing.frequency.exponentialRampToValueAtTime(340, now + 0.65);
    gBoing.gain.setValueAtTime(0.2, now + 0.46);
    gBoing.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    boing.connect(gBoing);
    gBoing.connect(this.masterGain);
    boing.start(now + 0.46);
    boing.stop(now + 0.8);
  }

  public playOffPisteFlyOff(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Pfeifender Abflug-Sweep
    const whistle = this.ctx.createOscillator();
    const gWhistle = this.ctx.createGain();
    whistle.type = 'triangle';
    whistle.frequency.setValueAtTime(880, now);
    whistle.frequency.exponentialRampToValueAtTime(165, now + 0.6);
    gWhistle.gain.setValueAtTime(0.18, now);
    gWhistle.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    whistle.connect(gWhistle);
    gWhistle.connect(this.masterGain);
    whistle.start(now);
    whistle.stop(now + 0.64);

    // Dumpfer Tiefschnee-Aufprall bei 0.65s
    const thud = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gThud = this.ctx.createGain();
    thud.type = 'sawtooth';
    thud.frequency.setValueAtTime(135, now + 0.65);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.96);
    filter.type = 'lowpass';
    filter.frequency.value = 260;
    gThud.gain.setValueAtTime(0.24, now + 0.65);
    gThud.gain.exponentialRampToValueAtTime(0.001, now + 0.97);
    thud.connect(filter);
    filter.connect(gThud);
    gThud.connect(this.masterGain);
    thud.start(now + 0.65);
    thud.stop(now + 0.99);
  }

  public playCheersClink(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const clinks = [1980, 2640];
    clinks.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.04;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.36);
    });

    // Warmer Hütten-Dreiklang
    [523.25, 659.25, 783.99].forEach((freq) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + 0.08);
      g.gain.setValueAtTime(0.09, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + 0.08);
      osc.stop(now + 0.58);
    });
  }

  public playWheelTick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(920, now);
    g.gain.setValueAtTime(0.04, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playApresFanfare(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [392.0, 523.25, 659.25, 587.33, 783.99];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }
}
