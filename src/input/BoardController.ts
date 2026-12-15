import { t, type UiTextKey } from '../i18n';
import type { BoardCalibration, InputSnapshot, SerialStatus } from '../types/game';
import { SerialLineParser } from './SerialProtocol';

const CAL_STORAGE_KEY = 'ski_or_rye_board_cal_v1';
const LEGACY_CAL_STORAGE_KEY = 'gipfelgaudi_board_cal_v1';

export const DEFAULT_CALIBRATION: BoardCalibration = {
  zeroRoll: 0,
  zeroPitch: 0,
  maxRollDeg: 14,
  maxPitchDeg: 14,
  deadzoneDeg: 1.5,
  smoothing: 0.28,
  invertRoll: false,
  invertPitch: false,
  swapAxes: false,
  usePitch: true,
};

export type StatusListener = (status: SerialStatus, message?: string) => void;

export class BoardController {
  private calibration: BoardCalibration;
  private status: SerialStatus = 'disconnected';
  private statusKey: UiTextKey = 'board.statusReady';
  private statusParams?: Record<string, string | number>;
  private listeners = new Set<StatusListener>();

  // Serial Port & Streams
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private readAbort = false;
  private parser = new SerialLineParser();

  // Sensorwerte vom ESP32
  private espRawRoll = 0;
  private espRawPitch = 0;
  private espButton = false;
  private lastEspPacketTime = 0;

  // Gefilterte Zustände
  private filteredRoll = 0;
  private filteredPitch = 0;
  private activeKeySteer = 0;
  private smoothedKeySteer = 0;
  private smoothedKeyPitch = 0;
  private keyHoldTimer = 0;
  private lastKeyDir = 0;
  private lastSampleMs = 0;
  private cachedSnapshot: InputSnapshot | null = null;

  // Simulationswerte (für Test ohne Board im Kalibrierungsfenster)
  private simActive = false;
  private simRollDeg = 0;
  private simPitchDeg = 0;

  // Tastatur-Status
  private keys = new Set<string>();
  private centerHoldSec = 0;
  private prevEspButton = false;
  private buttonEdgePressed = false;

  constructor() {
    this.calibration = this.loadCalibration();
    this.bindKeyboard();
  }

  public isSerialSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator && !!navigator.serial;
  }

  public getStatus(): { status: SerialStatus; message: string } {
    return { status: this.status, message: t(this.statusKey, this.statusParams) };
  }

  public onStatusChange(fn: StatusListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitStatus(
    status: SerialStatus,
    key: UiTextKey,
    params?: Record<string, string | number>
  ): void {
    this.status = status;
    this.statusKey = key;
    this.statusParams = params;
    const msg = t(key, params);
    for (const fn of this.listeners) {
      fn(status, msg);
    }
  }

  public getCalibration(): BoardCalibration {
    return { ...this.calibration };
  }

  public updateCalibration(patch: Partial<BoardCalibration>): void {
    this.calibration = { ...this.calibration, ...patch };
    try {
      localStorage.setItem(CAL_STORAGE_KEY, JSON.stringify(this.calibration));
    } catch {
      // ignore storage errors
    }
  }

  public resetCalibrationDefaults(): void {
    this.calibration = { ...DEFAULT_CALIBRATION };
    try {
      localStorage.setItem(CAL_STORAGE_KEY, JSON.stringify(this.calibration));
    } catch {
      // ignore
    }
  }

  private loadCalibration(): BoardCalibration {
    try {
      const raw =
        localStorage.getItem(CAL_STORAGE_KEY) ??
        localStorage.getItem(LEGACY_CAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<BoardCalibration>;
        return { ...DEFAULT_CALIBRATION, ...parsed };
      }
    } catch {
      // fallback to defaults
    }
    return { ...DEFAULT_CALIBRATION };
  }

  public setSimulation(active: boolean, rollDeg = 0, pitchDeg = 0): void {
    this.simActive = active;
    this.simRollDeg = rollDeg;
    this.simPitchDeg = pitchDeg;
  }

  public async connect(): Promise<void> {
    if (!this.isSerialSupported() || !navigator.serial) {
      this.emitStatus('error', 'board.unsupported');
      return;
    }

    if (this.status === 'connected' || this.status === 'connecting') {
      return;
    }

    this.emitStatus('connecting', 'board.selectPort');
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });

      this.port = port;
      this.readAbort = false;
      this.parser.reset();
      this.lastEspPacketTime = performance.now();

      if (port.writable) {
        this.writer = port.writable.getWriter();
      }

      this.emitStatus('connected', 'board.statusEspConnected');
      void this.writeCommand('PING');
      void this.readLoop();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('board.aborted');
      if (msg.toLowerCase().includes('no port selected') || msg.toLowerCase().includes('cancelled')) {
        this.emitStatus('disconnected', 'board.noPort');
      } else {
        this.emitStatus('error', 'board.usbErr', { msg });
      }
    }
  }

  public async disconnect(): Promise<void> {
    this.readAbort = true;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
        this.reader = null;
      }
      if (this.writer) {
        this.writer.releaseLock();
        this.writer = null;
      }
      if (this.port) {
        await this.port.close().catch(() => {});
        this.port = null;
      }
    } finally {
      this.emitStatus('disconnected', 'board.disconnected');
    }
  }

  public async sendZero(): Promise<void> {
    if (this.status === 'connected' && this.writer) {
      await this.writeCommand('ZERO');
      this.updateCalibration({ zeroRoll: 0, zeroPitch: 0 });
    } else {
      const rawR = this.simActive ? this.simRollDeg : this.espRawRoll;
      const rawP = this.simActive ? this.simPitchDeg : this.espRawPitch;
      this.updateCalibration({ zeroRoll: rawR, zeroPitch: rawP });
    }
  }

  private async writeCommand(cmd: string): Promise<void> {
    if (!this.writer) return;
    try {
      const bytes = new TextEncoder().encode(`${cmd}\n`);
      await this.writer.write(bytes);
    } catch {
      // ignore write failure if disconnecting
    }
  }

  private async readLoop(): Promise<void> {
    if (!this.port || !this.port.readable) return;

    const decoder = new TextDecoderStream();
    const pipePromise = this.port.readable
      .pipeTo(decoder.writable as unknown as WritableStream<Uint8Array>)
      .catch(() => {});
    const reader = decoder.readable.getReader();
    this.reader = reader;

    try {
      while (!this.readAbort) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          const packets = this.parser.pushChunk(value);
          for (const pkt of packets) {
            if (pkt.type === 'data') {
              this.espRawRoll = pkt.roll;
              this.espRawPitch = pkt.pitch;
              this.espButton = pkt.button;
              this.lastEspPacketTime = performance.now();
            } else if (pkt.type === 'ok' && pkt.command === 'ZERO') {
              this.espRawRoll = 0;
              this.espRawPitch = 0;
              this.filteredRoll = 0;
              this.filteredPitch = 0;
            } else if (pkt.type === 'error') {
              this.emitStatus('error', 'board.sensorMsg', { msg: pkt.message });
            }
          }
        }
      }
    } catch {
      if (!this.readAbort) {
        this.emitStatus('error', 'board.lost');
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
      await pipePromise;
      if (!this.readAbort && this.port) {
        await this.disconnect();
      }
    }
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          e.preventDefault();
        }
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  public isKeyPressed(code: string): boolean {
    return this.keys.has(code);
  }

  public consumeButtonEdge(): boolean {
    const fired = this.buttonEdgePressed;
    this.buttonEdgePressed = false;
    return fired;
  }

  public sample(dt: number): InputSnapshot {
    const nowMs = performance.now();
    // Verhindert doppelte Filter-Integration, wenn Engine und UI im selben Frame sample() aufrufen
    if (this.cachedSnapshot && nowMs - this.lastSampleMs < 2.0) {
      return this.cachedSnapshot;
    }
    const measuredDt = this.lastSampleMs > 0 ? (nowMs - this.lastSampleMs) / 1000 : dt;
    this.lastSampleMs = nowMs;
    const safeDt = Math.min(Math.max(measuredDt, 0.001), 0.05);

    if (this.espButton && !this.prevEspButton) {
      this.buttonEdgePressed = true;
    }
    this.prevEspButton = this.espButton;

    // Tastatur-Abfrage
    const left = this.keys.has('ArrowLeft') || this.keys.has('KeyA');
    const right = this.keys.has('ArrowRight') || this.keys.has('KeyD');
    const up = this.keys.has('ArrowUp') || this.keys.has('KeyW');
    const down = this.keys.has('ArrowDown') || this.keys.has('KeyS');

    const keySteerTarget = (right ? 1 : 0) - (left ? 1 : 0);
    const keyPitchTarget = (up ? 1 : 0) - (down ? 1 : 0);
    const hasKeyInput = keySteerTarget !== 0 || keyPitchTarget !== 0;

    // Sanftes, langgezogenes progressives Tastatur-Carving (Klothoiden-Kurve):
    // - Sofort nach Tastendruck nur ein ganz feiner Kantenansatz (10 %) für weite Bögen & Mini-Korrekturen.
    // - Erst über ~1,75 Sekunden Haltedauer wird die Kurve mit weicher Ease-In-Kurve (u^1.45) allmählich enger!
    // - Sobald man loslässt, endet der Drehimpuls (activeKeySteer = 0) und die Richtung bleibt stabil.
    if (keySteerTarget !== 0) {
      if (keySteerTarget !== this.lastKeyDir) {
        this.keyHoldTimer = 0;
        this.lastKeyDir = keySteerTarget;
      } else {
        this.keyHoldTimer = Math.min(2.2, this.keyHoldTimer + safeDt);
      }

      const fullTightnessSec = 1.75;
      const u = Math.min(1, this.keyHoldTimer / fullTightnessSec);
      const progressiveMag = 0.1 + 0.9 * Math.pow(u, 1.45);
      this.activeKeySteer = keySteerTarget * progressiveMag;

      const leanAlpha = 1 - Math.exp(-8.5 * safeDt);
      this.smoothedKeySteer += (this.activeKeySteer - this.smoothedKeySteer) * leanAlpha;
    } else {
      this.keyHoldTimer = 0;
      this.lastKeyDir = 0;
      this.activeKeySteer = 0;
      // Weiches Aufrichten des Körpers aus der Schräglage (ohne Zurückdrehen der Fahrtrichtung!)
      const releaseAlpha = 1 - Math.exp(-6.5 * safeDt);
      this.smoothedKeySteer += (0 - this.smoothedKeySteer) * releaseAlpha;
      if (Math.abs(this.smoothedKeySteer) < 0.006) {
        this.smoothedKeySteer = 0;
      }
    }

    const pitchAlpha = 1 - Math.exp(-8.5 * safeDt);
    this.smoothedKeyPitch += (keyPitchTarget - this.smoothedKeyPitch) * pitchAlpha;

    const espFresh =
      this.status === 'connected' && nowMs - this.lastEspPacketTime < 1500;

    const rawR = this.simActive ? this.simRollDeg : this.espRawRoll;
    const rawP = this.simActive ? this.simPitchDeg : this.espRawPitch;

    // Achsen-Tausch und Nullpunkt anwenden
    let rollDeg = (this.calibration.swapAxes ? rawP : rawR) - this.calibration.zeroRoll;
    let pitchDeg = (this.calibration.swapAxes ? rawR : rawP) - this.calibration.zeroPitch;

    if (this.calibration.invertRoll) rollDeg = -rollDeg;
    if (this.calibration.invertPitch) pitchDeg = -pitchDeg;

    // Exponentielles Glättungsfilter (EMA) für 3-Achsen-Gyroskop / MPU6050
    const smoothFactor = Math.max(0.05, 1 - this.calibration.smoothing * 0.88);
    const filterAlpha = 1 - Math.exp(-smoothFactor * 24 * safeDt);
    this.filteredRoll += (rollDeg - this.filteredRoll) * filterAlpha;
    this.filteredPitch += (pitchDeg - this.filteredPitch) * filterAlpha;

    const applyDeadzoneAndNorm = (deg: number, maxDeg: number, deadDeg: number): number => {
      const abs = Math.abs(deg);
      if (abs <= deadDeg) return 0;
      const effectiveSpan = Math.max(2, maxDeg - deadDeg);
      const linearMag = Math.min(1, (abs - deadDeg) / effectiveSpan);
      // Sanft progressive Kennlinie fürs Balance-Board: weite Bögen bei leichter Schräglage, enge Radien erst bei starkem Aufkanten
      const curvedMag = Math.pow(linearMag, 1.32);
      return Math.sign(deg) * curvedMag;
    };

    const boardSteer = applyDeadzoneAndNorm(
      this.filteredRoll,
      this.calibration.maxRollDeg,
      this.calibration.deadzoneDeg
    );
    const boardPitch = this.calibration.usePitch
      ? applyDeadzoneAndNorm(
          this.filteredPitch,
          this.calibration.maxPitchDeg,
          this.calibration.deadzoneDeg
        )
      : 0;

    let snapshot: InputSnapshot;
    if (this.simActive && !hasKeyInput && Math.abs(this.smoothedKeySteer) <= 0.01) {
      snapshot = {
        steer: boardSteer,
        carveDrive: boardSteer,
        pitch: boardPitch,
        rawRollDeg: rawR,
        rawPitchDeg: rawP,
        filteredRollDeg: this.filteredRoll,
        filteredPitchDeg: this.filteredPitch,
        buttonPressed: this.espButton,
        source: 'sim',
      };
    } else if (hasKeyInput || !espFresh) {
      snapshot = {
        steer: Math.abs(this.smoothedKeySteer) > 0.006 ? this.smoothedKeySteer : 0,
        carveDrive: this.activeKeySteer,
        pitch: Math.abs(this.smoothedKeyPitch) > 0.01 ? this.smoothedKeyPitch : 0,
        rawRollDeg: rawR,
        rawPitchDeg: rawP,
        filteredRollDeg: this.filteredRoll,
        filteredPitchDeg: this.filteredPitch,
        buttonPressed: this.espButton,
        source: 'keyboard',
      };
    } else {
      snapshot = {
        steer: boardSteer,
        carveDrive: boardSteer,
        pitch: boardPitch,
        rawRollDeg: rawR,
        rawPitchDeg: rawP,
        filteredRollDeg: this.filteredRoll,
        filteredPitchDeg: this.filteredPitch,
        buttonPressed: this.espButton,
        source: 'esp32',
      };
    }

    this.cachedSnapshot = snapshot;
    return snapshot;
  }

  public resetCenterHold(): void {
    this.centerHoldSec = 0;
  }

  public resetSteerState(): void {
    this.activeKeySteer = 0;
    this.smoothedKeySteer = 0;
    this.smoothedKeyPitch = 0;
    this.keyHoldTimer = 0;
    this.lastKeyDir = 0;
    this.cachedSnapshot = null;
  }

  public updateCenterHold(dt: number, steer: number): number {
    const espFresh =
      this.status === 'connected' && performance.now() - this.lastEspPacketTime < 1500;
    if (!espFresh && !this.simActive) {
      this.centerHoldSec = 0;
      return 0;
    }

    if (Math.abs(steer) < 0.22) {
      this.centerHoldSec = Math.min(2.0, this.centerHoldSec + dt);
    } else {
      this.centerHoldSec = Math.max(0, this.centerHoldSec - dt * 1.4);
    }
    return this.centerHoldSec / 2.0;
  }
}
