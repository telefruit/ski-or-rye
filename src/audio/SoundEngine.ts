export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private noiseBuffer: AudioBuffer | null = null;

  // Kontinuierliche Audio-Knoten (Schnee-Gleiten, Carving-Kante, Fahrtwind, Schlepplift, Ziel-Arena)
  private masterGain: GainNode | null = null;
  private glideFilter: BiquadFilterNode | null = null;
  private glideGain: GainNode | null = null;
  private carveFilter: BiquadFilterNode | null = null;
  private carveBodyFilter: BiquadFilterNode | null = null;
  private carveGain: GainNode | null = null;
  private carveLfoGain: GainNode | null = null;
  private carveLfo: OscillatorNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private liftOsc: OscillatorNode | null = null;
  private liftGain: GainNode | null = null;
  private crowdAmbienceGain: GainNode | null = null;
  private liftPulseTimer = 0;

  // Dynamik-Tracking für Kantenwechsel-Swoosh ("Ksshh!")
  private lastCarveSign = 0;
  private lastSwooshAt = 0;

  // Ziel-Arena Hintergrundjubel & Kuhglocken-Loop
  private finishCrowdActive = false;
  private finishCrowdInterval: number | null = null;

  // Après-Ski Hütten-Hit Sequencer (130 BPM Polka-Dancefloor-Ohrwurm)
  private apresMusicActive = false;
  private apresSchedulerId: number | null = null;
  private apresMusicBus: GainNode | null = null;
  private apresStep = 0;
  private apresNextNoteTime = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public isRunning(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.setupContinuousGraphs();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private ensureReady(): boolean {
    this.unlock();
    return !!this.ctx && !!this.masterGain && !this.muted;
  }

  private setupContinuousGraphs(): void {
    if (!this.ctx) return;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.85;
    this.masterGain.connect(this.ctx.destination);

    // 2.5 Sekunden loopender Rosa/Weiß-Rauschpuffer für realistischen Schnee, Applaus & Wind
    const sampleRate = this.ctx.sampleRate;
    const bufferSize = Math.floor(sampleRate * 2.5);
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.296516;
      b2 = 0.57 * b2 + white * 1.052691;
      data[i] = (b0 + b1 + b2 + white * 0.28) * 0.19;
    }
    this.noiseBuffer = noiseBuffer;

    // 1) Seidiges Schnee-Gleiten (immer hörbar, sobald die Ski auf dem Schnee gleiten)
    const glideSrc = this.ctx.createBufferSource();
    glideSrc.buffer = noiseBuffer;
    glideSrc.loop = true;

    this.glideFilter = this.ctx.createBiquadFilter();
    this.glideFilter.type = 'bandpass';
    this.glideFilter.frequency.value = 2400;
    this.glideFilter.Q.value = 0.75;

    this.glideGain = this.ctx.createGain();
    this.glideGain.gain.value = 0;

    glideSrc.connect(this.glideFilter);
    this.glideFilter.connect(this.glideGain);
    this.glideGain.connect(this.masterGain);
    glideSrc.start();

    // 2) Kräftiges Ski-Carving & Kantengriff (mit feiner Pistenrillen-Textur-Modulation)
    const carveSrc = this.ctx.createBufferSource();
    carveSrc.buffer = noiseBuffer;
    carveSrc.loop = true;

    this.carveBodyFilter = this.ctx.createBiquadFilter();
    this.carveBodyFilter.type = 'highpass';
    this.carveBodyFilter.frequency.value = 320;

    this.carveFilter = this.ctx.createBiquadFilter();
    this.carveFilter.type = 'bandpass';
    this.carveFilter.frequency.value = 1050;
    this.carveFilter.Q.value = 1.15;

    this.carveGain = this.ctx.createGain();
    this.carveGain.gain.value = 0;

    // Sanftes Corduroy-Rillen-Rappeln auf der Stahlkante
    this.carveLfo = this.ctx.createOscillator();
    this.carveLfo.type = 'sine';
    this.carveLfo.frequency.value = 19;
    this.carveLfoGain = this.ctx.createGain();
    this.carveLfoGain.gain.value = 140;
    this.carveLfo.connect(this.carveLfoGain);
    this.carveLfoGain.connect(this.carveFilter.frequency);
    this.carveLfo.start();

    carveSrc.connect(this.carveBodyFilter);
    this.carveBodyFilter.connect(this.carveFilter);
    this.carveFilter.connect(this.carveGain);
    this.carveGain.connect(this.masterGain);
    carveSrc.start();

    // 3) Alpiner Fahrtwind (Tiefpass-Rauschen)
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

    // 4) Schlepplift-Motorensummen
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

    // 5) Ziel-Arena Grundrauschen (warmer Stadion-Jubelteppich)
    const crowdSrc = this.ctx.createBufferSource();
    crowdSrc.buffer = noiseBuffer;
    crowdSrc.loop = true;

    const crowdBand = this.ctx.createBiquadFilter();
    crowdBand.type = 'bandpass';
    crowdBand.frequency.value = 820;
    crowdBand.Q.value = 0.85;

    this.crowdAmbienceGain = this.ctx.createGain();
    this.crowdAmbienceGain.gain.value = 0;

    crowdSrc.connect(crowdBand);
    crowdBand.connect(this.crowdAmbienceGain);
    this.crowdAmbienceGain.connect(this.masterGain);
    crowdSrc.start();

    // 6) Eigener Sub-Bus für den Après-Ski Hütten-Hit
    this.apresMusicBus = this.ctx.createGain();
    this.apresMusicBus.gain.value = 0;
    this.apresMusicBus.connect(this.masterGain);
  }

  public updateSkiAudio(
    speedNorm: number,
    carveAmount: number,
    inAir: boolean,
    active: boolean,
    signedSteer = 0,
    onIce = false
  ): void {
    if (active && (!this.ctx || this.ctx.state === 'suspended')) {
      this.unlock();
    }
    if (
      !this.ctx ||
      !this.glideGain ||
      !this.glideFilter ||
      !this.carveGain ||
      !this.carveFilter ||
      !this.windGain ||
      !this.windFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active) {
      this.glideGain.gain.setTargetAtTime(0, now, 0.07);
      this.carveGain.gain.setTargetAtTime(0, now, 0.07);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      this.lastCarveSign = 0;
      return;
    }

    const clampedSpeed = Math.max(0, Math.min(1.45, speedNorm));
    const clampedCarve = Math.max(0, Math.min(1, carveAmount));
    const speedFactor = Math.min(1.15, Math.pow(clampedSpeed, 0.78));

    // Kantenwechsel-Swoosh ("Ksshh!"), wenn man kraftvoll in den Schwung sticht
    const curSign = Math.abs(signedSteer) > 0.34 ? Math.sign(signedSteer) : 0;
    if (
      !inAir &&
      curSign !== 0 &&
      curSign !== this.lastCarveSign &&
      clampedSpeed > 0.28 &&
      now - this.lastSwooshAt > 0.38
    ) {
      this.lastCarveSign = curSign;
      this.lastSwooshAt = now;
      this.playCarveEdgeSwoosh(Math.min(1, 0.45 + clampedCarve * 0.65), onIce);
    } else if (Math.abs(signedSteer) < 0.12) {
      this.lastCarveSign = 0;
    }

    // 1) Schnee-Gleiten: auch in Geradeausfahrt deutlich als feines Schneezischen präsent
    const targetGlideGain = inAir ? 0.0 : (0.085 + clampedSpeed * 0.095) * (onIce ? 1.25 : 1.0);
    const targetGlideFreq = (onIce ? 3100 : 2150) + clampedSpeed * 1050;

    // 2) Carving-Kantenschnitt: satter, kerniger Schneegriff in der Kurve und beim Bremsen
    const targetCarveGain = inAir
      ? 0.005
      : (0.045 + Math.pow(clampedCarve, 0.85) * 0.38) * speedFactor * (onIce ? 1.22 : 1.0);
    const targetCarveFreq = (onIce ? 1280 : 760) + clampedCarve * 1350 + clampedSpeed * 420;

    // 3) Alpiner Fahrtwind
    const targetWindGain = Math.pow(clampedSpeed, 1.35) * (inAir ? 0.25 : 0.16);
    const targetWindFreq = 250 + clampedSpeed * 860;

    if (this.carveLfo) {
      this.carveLfo.frequency.setTargetAtTime(14 + clampedSpeed * 16, now, 0.08);
    }

    this.glideGain.gain.setTargetAtTime(targetGlideGain, now, 0.045);
    this.glideFilter.frequency.setTargetAtTime(targetGlideFreq, now, 0.05);
    this.carveGain.gain.setTargetAtTime(targetCarveGain, now, 0.04);
    this.carveFilter.frequency.setTargetAtTime(targetCarveFreq, now, 0.045);
    this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.06);
    this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.06);
  }

  private playCarveEdgeSwoosh(intensity: number, onIce: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const offset = Math.random() * Math.max(0.1, this.noiseBuffer.duration - 0.35);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const startF = onIce ? 2600 : 1850;
    filter.frequency.setValueAtTime(startF, now);
    filter.frequency.exponentialRampToValueAtTime(onIce ? 1400 : 880, now + 0.24);
    filter.Q.value = 1.3;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22 * intensity, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, offset, 0.28);
  }

  public updateLiftAudio(active: boolean, dt: number): void {
    if (active && (!this.ctx || this.ctx.state === 'suspended')) {
      this.unlock();
    }
    if (!this.ctx || !this.liftGain) return;
    const now = this.ctx.currentTime;

    if (!active) {
      this.liftGain.gain.setTargetAtTime(0, now, 0.1);
      this.liftPulseTimer = 0;
      return;
    }

    this.liftGain.gain.setTargetAtTime(0.065, now, 0.2);
    this.liftPulseTimer += dt;
    if (this.liftPulseTimer >= 1.6) {
      this.liftPulseTimer = 0;
      this.playPulleyClack();
    }
  }

  private playPulleyClack(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.07);
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playGatePass(combo: number): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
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
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  public playGateMiss(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    [290, 195].forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const t = now + idx * 0.09;
      osc.frequency.setValueAtTime(freq, t);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 620;
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  public playJump(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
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
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.26);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;

    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playCountdown(isGo: boolean): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    g.gain.setValueAtTime(isGo ? 0.24 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.44 : 0.2));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.46 : 0.22));
  }

  public playFinishFanfare(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 2100;
      const t = now + i * 0.095;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (i === notes.length - 1 ? 0.65 : 0.24));
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.68);
    });
  }

  /**
   * Großer Stadion-Jubel bei der Zieleinfahrt in die Zuschauer-Arena:
   * Brandender Publikums-Roar, Applaus-Salven, alpine Kuhglocken & Jubel-Pfiffe!
   */
  public playFinishCrowdCheer(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1) Aufbrandender Stadion-Jubel ("YEEEAAAH!" Formant-Rauschen)
    [
      { freq: 580, q: 1.1, peak: 0.24 },
      { freq: 1180, q: 1.4, peak: 0.2 },
    ].forEach((band) => {
      if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(band.freq * 0.85, now);
      filt.frequency.linearRampToValueAtTime(band.freq * 1.18, now + 0.55);
      filt.frequency.linearRampToValueAtTime(band.freq * 0.95, now + 2.8);
      filt.Q.value = band.q;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(band.peak, now + 0.22);
      g.gain.setValueAtTime(band.peak * 0.88, now + 1.4);
      g.gain.exponentialRampToValueAtTime(0.001, now + 3.2);

      src.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain);
      src.start(now);
      src.stop(now + 3.25);
    });

    // 2) Dichte Applaus-Klatschen-Salve
    for (let i = 0; i < 24; i++) {
      const delay = 0.04 + i * 0.11 + (Math.random() - 0.5) * 0.05;
      this.scheduleHandClap(now + Math.max(0, delay), 0.11 * (1 - i / 32));
    }

    // 3) Alpine Weltcup-Kuhglocken ("Bimm-Bamm-Bimm!")
    const cowbellTimes = [0.08, 0.26, 0.45, 0.68, 0.88, 1.14, 1.42, 1.72, 2.05];
    cowbellTimes.forEach((dt, idx) => {
      this.scheduleCowbell(now + dt, idx % 2 === 0 ? 545 : 615, 0.14);
    });

    // 4) Zwei begeisterte Zuschauer-Pfiffe
    this.scheduleFanWhistle(now + 0.28, 1820, 2480, 0.36);
    this.scheduleFanWhistle(now + 1.05, 1960, 2620, 0.32);
  }

  public setFinishCrowdActive(active: boolean): void {
    if (active) {
      this.unlock();
    }
    this.finishCrowdActive = active;
    if (this.ctx && this.crowdAmbienceGain) {
      this.crowdAmbienceGain.gain.setTargetAtTime(active ? 0.085 : 0, this.ctx.currentTime, 0.25);
    }
    if (this.finishCrowdInterval !== null) {
      window.clearInterval(this.finishCrowdInterval);
      this.finishCrowdInterval = null;
    }
    if (active) {
      this.finishCrowdInterval = window.setInterval(() => {
        if (!this.finishCrowdActive || !this.ctx || this.muted) return;
        const now = this.ctx.currentTime;
        this.scheduleCowbell(now + 0.02, Math.random() > 0.5 ? 550 : 620, 0.075);
        this.scheduleHandClap(now + 0.08, 0.06);
        this.scheduleHandClap(now + 0.24, 0.05);
      }, 950);
    }
  }

  private scheduleCowbell(startTime: number, baseFreq: number, volume: number): void {
    if (!this.ctx || !this.masterGain) return;
    const o1 = this.ctx.createOscillator();
    const o2 = this.ctx.createOscillator();
    o1.type = 'square';
    o2.type = 'square';
    o1.frequency.setValueAtTime(baseFreq, startTime);
    o2.frequency.setValueAtTime(baseFreq * 1.49, startTime); // Typisch metallisches Kuhglocken-Intervall

    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = baseFreq * 1.35;
    band.Q.value = 2.4;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(volume, startTime);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + 0.24);

    o1.connect(band);
    o2.connect(band);
    band.connect(g);
    g.connect(this.masterGain);
    o1.start(startTime);
    o2.start(startTime);
    o1.stop(startTime + 0.25);
    o2.stop(startTime + 0.25);
  }

  private scheduleHandClap(startTime: number, volume: number, target?: AudioNode): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const dest = target ?? this.masterGain;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const offset = Math.random() * Math.max(0.1, this.noiseBuffer.duration - 0.15);

    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1550 + Math.random() * 550;
    band.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, startTime);
    g.gain.linearRampToValueAtTime(volume, startTime + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + 0.095);

    src.connect(band);
    band.connect(g);
    g.connect(dest);
    src.start(startTime, offset, 0.11);
  }

  private scheduleFanWhistle(startTime: number, fStart: number, fPeak: number, dur: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(fPeak, startTime + dur * 0.45);
    osc.frequency.exponentialRampToValueAtTime(fPeak * 0.88, startTime + dur);

    g.gain.setValueAtTime(0.001, startTime);
    g.gain.linearRampToValueAtTime(0.075, startTime + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  // =========================================================================
  // Après-Ski Schirmbar Hütten-Hit (130 BPM Polka-Party-Groove)
  // =========================================================================
  public setApresSkiMusicActive(active: boolean): void {
    if (active === this.apresMusicActive) return;
    if (active) {
      this.unlock();
      if (!this.ctx || !this.apresMusicBus) return;
      this.apresMusicActive = true;
      this.apresStep = 0;
      this.apresNextNoteTime = this.ctx.currentTime + 0.05;
      this.apresMusicBus.gain.setTargetAtTime(0.72, this.ctx.currentTime, 0.12);
      this.apresSchedulerId = window.setInterval(() => this.scheduleApresSteps(), 40);
    } else {
      this.apresMusicActive = false;
      if (this.apresSchedulerId !== null) {
        window.clearInterval(this.apresSchedulerId);
        this.apresSchedulerId = null;
      }
      if (this.ctx && this.apresMusicBus) {
        this.apresMusicBus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      }
    }
  }

  private scheduleApresSteps(): void {
    if (!this.apresMusicActive || !this.ctx || !this.apresMusicBus) return;
    const stepDur = 60 / 130 / 4; // 130 BPM 16tel-Noten (~0.115s)

    while (this.apresNextNoteTime < this.ctx.currentTime + 0.18) {
      this.triggerApresStep(this.apresStep, this.apresNextNoteTime, stepDur);
      this.apresNextNoteTime += stepDur;
      this.apresStep = (this.apresStep + 1) % 64; // 4-taktiger Hütten-Refrain-Loop
    }
  }

  private triggerApresStep(step: number, t: number, stepDur: number): void {
    if (!this.ctx || !this.apresMusicBus) return;
    const bus = this.apresMusicBus;
    const bar = Math.floor(step / 16);
    const sub = step % 16;

    // 1) Four-on-the-floor Hütten-Kick (Viertel: 0, 4, 8, 12 + kleiner Party-Doppelkick Ende Takt 4)
    if (sub % 4 === 0 || (bar === 3 && sub === 14)) {
      const kick = this.ctx.createOscillator();
      const kg = this.ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(148, t);
      kick.frequency.exponentialRampToValueAtTime(46, t + 0.11);
      kg.gain.setValueAtTime(0.38, t);
      kg.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      kick.connect(kg);
      kg.connect(bus);
      kick.start(t);
      kick.stop(t + 0.19);
    }

    // 2) Party-Handclap auf 2 & 4 + Doppel-Clap im Turnaround
    if (sub === 4 || sub === 12 || (bar === 3 && sub === 15)) {
      this.scheduleHandClap(t, 0.19, bus);
    }

    // 3) Off-Beat Open Hi-Hat ("Tss!") für echten Schirmbar-Drive
    if (sub % 4 === 2 && this.noiseBuffer) {
      const hh = this.ctx.createBufferSource();
      hh.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6500;
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(0.085, t);
      hg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      hh.connect(hp);
      hp.connect(hg);
      hg.connect(bus);
      hh.start(t, 0.2, 0.09);
    }

    // 4) Hüpfender Oompah-/Tuba-Synthbass (C - G - Am - F/G)
    // Grundton auf den Beats (0, 4, 8, 12), Oktav-Sprung auf den Off-Beats (2, 6, 10, 14)
    const roots = [65.41, 49.0, 55.0, sub < 8 ? 43.65 : 49.0]; // C2, G1, A1, F1->G1
    const root = roots[bar];
    if (sub % 2 === 0) {
      const isOffbeat = sub % 4 === 2;
      const bassFreq = isOffbeat ? root * 2 : root;
      const bass = this.ctx.createOscillator();
      const bf = this.ctx.createBiquadFilter();
      const bg = this.ctx.createGain();
      bass.type = 'sawtooth';
      bass.frequency.setValueAtTime(bassFreq, t);
      bf.type = 'lowpass';
      bf.frequency.setValueAtTime(isOffbeat ? 520 : 340, t);
      bg.gain.setValueAtTime(isOffbeat ? 0.18 : 0.22, t);
      bg.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 1.65);
      bass.connect(bf);
      bf.connect(bg);
      bg.connect(bus);
      bass.start(t);
      bass.stop(t + stepDur * 1.75);
    }

    // 5) Off-Beat Akkordeon-/Hütten-Brass-Akkord-Stabs (auf den Und-Zählzeiten 2, 6, 10, 14)
    if (sub % 4 === 2) {
      const chords: number[][] = [
        [261.63, 329.63, 392.0], // C-Dur
        [246.94, 293.66, 392.0], // G-Dur
        [261.63, 329.63, 440.0], // a-Moll
        sub < 8 ? [261.63, 349.23, 440.0] : [246.94, 293.66, 392.0], // F-Dur -> G-Dur
      ];
      chords[bar].forEach((cf) => {
        if (!this.ctx) return;
        const co = this.ctx.createOscillator();
        const cg = this.ctx.createGain();
        co.type = 'triangle';
        co.frequency.setValueAtTime(cf, t);
        cg.gain.setValueAtTime(0.055, t);
        cg.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 1.3);
        co.connect(cg);
        cg.connect(bus);
        co.start(t);
        co.stop(t + stepDur * 1.4);
      });
    }

    // 6) Eingängige Steirische-Harmonika / Party-Brass Ohrwurm-Melodie (64 Steps)
    // Frequenzen in C-Dur (0 = Pause)
    const melody: Array<[number, number] | null> = [
      // Takt 1 (C): C5 - E5 - G5 - G5 - A5 - G5 - E5 - C5
      [523.25, 2], null, [659.25, 2], null, [783.99, 2], null, [783.99, 2], null,
      [880.0, 2], null, [783.99, 2], null, [659.25, 2], null, [523.25, 2], null,
      // Takt 2 (G): D5 - G5 - B5 - B5 - A5 - G5 - D5 - .
      [587.33, 2], null, [783.99, 2], null, [987.77, 2], null, [987.77, 2], null,
      [880.0, 2], null, [783.99, 3], null, null, [587.33, 2], null, null,
      // Takt 3 (Am): E5 - A5 - C6 - B5 - A5 - G5 - E5 - C5
      [659.25, 2], null, [880.0, 2], null, [1046.5, 2], null, [987.77, 2], null,
      [880.0, 2], null, [783.99, 2], null, [659.25, 2], null, [523.25, 2], null,
      // Takt 4 (F -> G -> C-Hit!): F5 - A5 - G5 - E5 - D5 - G5 - C6!
      [698.46, 2], null, [880.0, 2], null, [783.99, 2], null, [659.25, 2], null,
      [587.33, 2], null, [783.99, 2], null, [1046.5, 3], null, null, null,
    ];

    const note = melody[step];
    if (note) {
      const [freq, lenSteps] = note;
      const dur = stepDur * lenSteps * 0.92;
      // Leicht verstimmtes Harmonika-/Brass-Doppel für warmen Hütten-Sound
      [-4, 4].forEach((detuneCents) => {
        if (!this.ctx) return;
        const lead = this.ctx.createOscillator();
        const lf = this.ctx.createBiquadFilter();
        const lg = this.ctx.createGain();
        lead.type = 'sawtooth';
        lead.frequency.setValueAtTime(freq, t);
        lead.detune.setValueAtTime(detuneCents, t);

        lf.type = 'lowpass';
        lf.frequency.setValueAtTime(2400, t);
        lf.frequency.exponentialRampToValueAtTime(1150, t + dur);

        lg.gain.setValueAtTime(0.001, t);
        lg.gain.linearRampToValueAtTime(0.085, t + 0.012);
        lg.gain.exponentialRampToValueAtTime(0.001, t + dur);

        lead.connect(lf);
        lf.connect(lg);
        lg.connect(bus);
        lead.start(t);
        lead.stop(t + dur + 0.02);
      });
    }

    // Kurze Kuhglocke am Takt-Höhepunkt (Ende Takt 2 & Takt 4)
    if ((bar === 1 || bar === 3) && sub === 14) {
      this.scheduleCowbell(t, 585, 0.06);
    }
  }

  public playClick(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    g.gain.setValueAtTime(0.065, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playLiftTumble(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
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
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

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
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const clinks = [1980, 2640];
    clinks.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.04;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.36);
    });

    [523.25, 659.25, 783.99].forEach((freq) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + 0.08);
      g.gain.setValueAtTime(0.1, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + 0.08);
      osc.stop(now + 0.58);
    });
  }

  public playWheelTick(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(920, now);
    g.gain.setValueAtTime(0.05, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playApresFanfare(): void {
    if (!this.ensureReady() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [392.0, 523.25, 659.25, 587.33, 783.99];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }
}
