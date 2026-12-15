#!/usr/bin/env python3
"""
Synthesize and mux authentic "Ski or Rye" stereo game soundtracks into the 4 showcase MP4 videos
(ski snow glide, carving edge swooshes, gate chimes, finish-arena crowd cheering + cowbells,
Schlepplift tumble FX, Jagertee glass clinks, and the 130-BPM Après-Ski Hütten-Hit).
"""

from __future__ import annotations

import array
import math
import pathlib
import random
import shutil
import subprocess
import tempfile
import wave

PROJECT_DIR = pathlib.Path(__file__).resolve().parent.parent
VIDEO_DIR = PROJECT_DIR / "instagram-videos"
SR = 24000  # Fast synthesis rate; FFmpeg resamples to 44.1 kHz stereo AAC


def probe_duration(mp4_path: pathlib.Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(mp4_path),
        ],
        text=True,
    ).strip()
    return float(out)


class AudioTrack:
    def __init__(self, duration: float, seed: int = 42):
        self.duration = duration
        self.n = int(math.ceil(duration * SR)) + SR // 4
        self.buf = [0.0] * self.n
        self.rng = random.Random(seed)
        # Pre-generate 2s looping pink-ish snow/crowd noise table
        self.noise_len = SR * 2
        self.noise = [0.0] * self.noise_len
        b0 = b1 = b2 = 0.0
        for i in range(self.noise_len):
            w = self.rng.uniform(-1.0, 1.0)
            b0 = 0.997 * b0 + w * 0.099
            b1 = 0.963 * b1 + w * 0.296
            b2 = 0.570 * b2 + w * 1.052
            self.noise[i] = (b0 + b1 + b2 + w * 0.25) * 0.22

    def add_tone(
        self,
        t0: float,
        dur: float,
        f0: float,
        f1: float | None = None,
        amp: float = 0.15,
        wave_kind: str = "sine",
    ) -> None:
        i0 = max(0, int(t0 * SR))
        cnt = min(self.n - i0, int(dur * SR))
        if cnt <= 1:
            return
        f_end = f0 if f1 is None else f1
        phase = 0.0
        two_pi = 2.0 * math.pi
        attack = max(1, min(int(0.008 * SR), cnt // 4))
        for k in range(cnt):
            u = k / cnt
            freq = f0 * ((f_end / f0) ** u) if f_end != f0 and f0 > 0 else f0
            phase += two_pi * freq / SR
            if wave_kind == "saw":
                s = ((phase / math.pi) % 2.0) - 1.0
            elif wave_kind == "tri":
                s = 2.0 * abs(((phase / math.pi) % 2.0) - 1.0) - 1.0
            elif wave_kind == "sq":
                s = 1.0 if math.sin(phase) >= 0 else -1.0
            else:
                s = math.sin(phase)
            env = (k / attack) if k < attack else math.exp(-3.6 * u)
            self.buf[i0 + k] += s * amp * env

    def add_ski_segment(self, t0: float, t1: float, carve_period: float = 1.25) -> None:
        i0 = max(0, int(t0 * SR))
        i1 = min(self.n, int(t1 * SR))
        if i1 <= i0:
            return
        lp = 0.0
        hp_prev = 0.0
        nlen = self.noise_len
        for idx in range(i0, i1):
            t = (idx - i0) / SR
            fade = min(1.0, t / 0.18, (t1 - t0 - t) / 0.18)
            if fade <= 0:
                continue
            raw = self.noise[idx % nlen]
            # Carving wave: swells left/right turn rhythmically
            carve = abs(math.sin(math.pi * t / carve_period)) ** 1.35
            lp += (0.16 + 0.24 * carve) * (raw - lp)
            hi = raw - hp_prev * 0.72
            hp_prev = raw
            # Corduroy snow grain modulation
            grain = 0.85 + 0.15 * math.sin(2.0 * math.pi * 21.0 * t)
            sample = (hi * 0.26 + lp * (0.35 + 0.95 * carve) * grain) * fade
            self.buf[idx] += sample * 0.55

        # Add crisp edge-bite swooshes & occasional gate chimes
        t_cur = t0 + 0.45
        combo = 0
        while t_cur < t1 - 0.4:
            self.add_noise_burst(t_cur, 0.24, amp=0.22, bright=True)
            if combo % 2 == 1:
                base_f = 523.25 * (2.0 ** (min(8, combo) / 12.0))
                self.add_tone(t_cur + 0.12, 0.20, base_f, amp=0.11, wave_kind="tri")
                self.add_tone(t_cur + 0.175, 0.22, base_f * 1.25, amp=0.11, wave_kind="tri")
            combo += 1
            t_cur += carve_period

    def add_noise_burst(self, t0: float, dur: float, amp: float = 0.2, bright: bool = True) -> None:
        i0 = max(0, int(t0 * SR))
        cnt = min(self.n - i0, int(dur * SR))
        if cnt <= 2:
            return
        offset = self.rng.randint(0, self.noise_len - 1)
        lp = 0.0
        alpha = 0.48 if bright else 0.20
        attack = max(1, int(0.012 * SR))
        for k in range(cnt):
            u = k / cnt
            raw = self.noise[(offset + k) % self.noise_len]
            lp += alpha * (raw - lp)
            sig = (raw - lp * 0.55) if bright else lp
            env = (k / attack) if k < attack else math.exp(-4.2 * u)
            self.buf[i0 + k] += sig * amp * env

    def add_cowbell(self, t0: float, base_f: float = 555.0, amp: float = 0.11) -> None:
        self.add_tone(t0, 0.22, base_f, amp=amp * 0.65, wave_kind="tri")
        self.add_tone(t0, 0.20, base_f * 1.49, amp=amp * 0.55, wave_kind="sq")

    def add_cheers_clink(self, t0: float) -> None:
        self.add_tone(t0, 0.30, 1980.0, amp=0.13, wave_kind="sine")
        self.add_tone(t0 + 0.045, 0.32, 2640.0, amp=0.12, wave_kind="sine")
        for f in (523.25, 659.25, 783.99):
            self.add_tone(t0 + 0.08, 0.48, f, amp=0.075, wave_kind="tri")

    def add_finish_crowd_cheer(self, t0: float, dur: float = 2.8) -> None:
        # Finish fanfare brass triad
        for idx, f in enumerate((523.25, 659.25, 783.99, 1046.5)):
            self.add_tone(t0 + idx * 0.09, 0.48 if idx == 3 else 0.24, f, amp=0.13, wave_kind="tri")

        # Roaring stadium crowd envelope
        i0 = max(0, int(t0 * SR))
        cnt = min(self.n - i0, int(dur * SR))
        bp1 = bp2 = 0.0
        nlen = self.noise_len
        for k in range(cnt):
            u = k / cnt
            raw = self.noise[(k * 3) % nlen] + 0.6 * self.noise[(k + 7717) % nlen]
            bp1 += 0.24 * (raw - bp1)
            bp2 += 0.08 * (raw - bp2)
            band = bp1 - bp2
            env = min(1.0, k / max(1, int(0.22 * SR))) * (1.0 - 0.55 * (u**1.6))
            self.buf[i0 + k] += band * 0.42 * env

        # Claps, cowbells & fan whistles
        for c in range(int(dur * 8)):
            ct = t0 + 0.05 + c * 0.12 + self.rng.uniform(-0.03, 0.03)
            if ct < t0 + dur:
                self.add_noise_burst(ct, 0.085, amp=0.11, bright=True)
        for idx, dt in enumerate((0.10, 0.28, 0.47, 0.70, 0.94, 1.22, 1.54, 1.88, 2.25)):
            if dt < dur:
                self.add_cowbell(t0 + dt, 545.0 if idx % 2 == 0 else 615.0, amp=0.10)
        self.add_tone(t0 + 0.26, 0.34, 1820.0, 2480.0, amp=0.075, wave_kind="sine")
        if dur > 1.3:
            self.add_tone(t0 + 1.05, 0.30, 1950.0, 2580.0, amp=0.065, wave_kind="sine")

    def add_apres_ski_hit(self, t0: float, t1: float, gain: float = 0.85) -> None:
        step_dur = 60.0 / 130.0 / 4.0  # 130 BPM 16th-notes
        melody: list[tuple[float, int] | None] = [
            (523.25, 2), None, (659.25, 2), None, (783.99, 2), None, (783.99, 2), None,
            (880.00, 2), None, (783.99, 2), None, (659.25, 2), None, (523.25, 2), None,
            (587.33, 2), None, (783.99, 2), None, (987.77, 2), None, (987.77, 2), None,
            (880.00, 2), None, (783.99, 3), None, None, (587.33, 2), None, None,
            (659.25, 2), None, (880.00, 2), None, (1046.5, 2), None, (987.77, 2), None,
            (880.00, 2), None, (783.99, 2), None, (659.25, 2), None, (523.25, 2), None,
            (698.46, 2), None, (880.00, 2), None, (783.99, 2), None, (659.25, 2), None,
            (587.33, 2), None, (783.99, 2), None, (1046.5, 3), None, None, None,
        ]
        chords = [
            (261.63, 329.63, 392.00),
            (246.94, 293.66, 392.00),
            (261.63, 329.63, 440.00),
            (261.63, 349.23, 440.00),
        ]
        roots = [65.41, 49.00, 55.00, 43.65]

        step = 0
        t = t0
        while t < t1 - 0.04:
            s64 = step % 64
            bar = s64 // 16
            sub = s64 % 16

            # 4/4 Party Kick
            if sub % 4 == 0 or (bar == 3 and sub == 14):
                self.add_tone(t, 0.17, 148.0, 46.0, amp=0.30 * gain, wave_kind="sine")
            # Handclap on 2 & 4
            if sub in (4, 12) or (bar == 3 and sub == 15):
                self.add_noise_burst(t, 0.085, amp=0.16 * gain, bright=True)
            # Off-beat Hi-Hat & Chord Stab
            if sub % 4 == 2:
                self.add_noise_burst(t, 0.06, amp=0.075 * gain, bright=True)
                chord = (246.94, 293.66, 392.00) if (bar == 3 and sub >= 8) else chords[bar]
                for cf in chord:
                    self.add_tone(t, step_dur * 1.25, cf, amp=0.045 * gain, wave_kind="tri")
            # Oompah Bass
            if sub % 2 == 0:
                root = 49.00 if (bar == 3 and sub >= 8) else roots[bar]
                bf = root * 2.0 if (sub % 4 == 2) else root
                self.add_tone(t, step_dur * 1.6, bf, amp=0.14 * gain, wave_kind="tri")
            # Lead Melody
            note = melody[s64]
            if note is not None:
                freq, length = note
                dur = min(t1 - t, step_dur * length * 0.92)
                self.add_tone(t, dur, freq * 0.998, amp=0.075 * gain, wave_kind="saw")
                self.add_tone(t, dur, freq * 1.002, amp=0.065 * gain, wave_kind="tri")

            if (bar in (1, 3)) and sub == 14:
                self.add_cowbell(t, 585.0, amp=0.055 * gain)

            t += step_dur
            step += 1

    def write_wav(self, wav_path: pathlib.Path) -> None:
        total_samples = int(self.duration * SR)
        pcm = array.array("h")
        fade_out_n = max(1, int(0.25 * SR))
        # Subtle stereo widening via 6ms Haas delay
        delay = int(0.006 * SR)
        for i in range(total_samples):
            fade = min(1.0, (total_samples - i) / fade_out_n)
            l_val = math.tanh(self.buf[i] * 0.95) * fade
            r_raw = self.buf[i] * 0.85 + (self.buf[i - delay] * 0.22 if i >= delay else 0.0)
            r_val = math.tanh(r_raw * 0.95) * fade
            pcm.append(int(max(-32767, min(32767, l_val * 30500))))
            pcm.append(int(max(-32767, min(32767, r_val * 30500))))

        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm.tobytes())


def build_track_for_clip(idx: int, dur: float) -> AudioTrack:
    tr = AudioTrack(dur, seed=100 + idx)
    if idx == 1:
        # Language clicks -> Countdown GO -> Sonnenalm carving -> Finish Arena crowd roar!
        for ct in (0.75, 1.20, 1.65, 2.10, 2.55, 2.90):
            tr.add_tone(ct, 0.05, 640.0, amp=0.08)
        tr.add_tone(3.05, 0.36, 880.0, amp=0.18, wave_kind="tri")
        finish_at = max(4.5, dur - 2.8)
        tr.add_ski_segment(3.4, finish_at, carve_period=1.18)
        tr.add_finish_crowd_cheer(finish_at, dur - finish_at)
    elif idx == 2:
        # Sunset carving -> Schlepplift hum & tumble -> Après-Ski Schirmbar Hit & wheel spin!
        tr.add_ski_segment(0.05, 1.85, carve_period=0.95)
        tr.add_tone(1.9, 1.4, 74.0, amp=0.09, wave_kind="tri")
        tr.add_tone(3.15, 0.42, 640.0, 125.0, amp=0.18, wave_kind="tri")
        tr.add_tone(3.60, 0.32, 160.0, 340.0, amp=0.20, wave_kind="sine")
        tr.add_apres_ski_hit(5.9, dur, gain=0.88)
        tr.add_cheers_clink(6.85)
        tr.add_cheers_clink(9.55)
        t_tick = max(6.5, dur - 2.5)
        step = 0.08
        while t_tick < dur - 0.35:
            tr.add_tone(t_tick, 0.03, 920.0, amp=0.06, wave_kind="sq")
            t_tick += step
            step *= 1.09
    elif idx == 3:
        # Upbeat Après-Ski Hütten-Hit over Studio, 4 Worlds & PayPal Jagertee Cheers!
        tr.add_apres_ski_hit(0.05, dur, gain=0.78)
        for ct in (0.7, 1.1, 2.0, 3.0, 3.6, 4.2, 4.8, 5.8, 6.8, 7.8, 8.8, 9.8):
            if ct < dur - 1.6:
                tr.add_tone(ct, 0.045, 660.0, amp=0.07)
        tr.add_cheers_clink(max(1.0, dur - 1.5))
    else:
        # 16:9 TV Trailer: Intro -> Night floodlight carving -> Finish Arena cheer -> Après-Ski finale!
        tr.add_tone(0.1, 0.6, 523.25, amp=0.09, wave_kind="tri")
        tr.add_tone(0.1, 0.6, 659.25, amp=0.08, wave_kind="tri")
        tr.add_tone(1.2, 0.38, 880.0, amp=0.18, wave_kind="tri")
        finish_at = max(4.0, dur - 5.2)
        apres_at = max(finish_at + 1.8, dur - 3.4)
        tr.add_ski_segment(1.55, finish_at, carve_period=1.15)
        tr.add_finish_crowd_cheer(finish_at, apres_at - finish_at)
        tr.add_apres_ski_hit(apres_at, dur, gain=0.90)
        tr.add_cheers_clink(min(dur - 0.5, apres_at + 1.2))
    return tr


def main() -> None:
    clips = [
        (1, "01_ski_or_rye_reel_action_9x16.mp4"),
        (2, "02_ski_or_rye_reel_schlepplift_apres_9x16.mp4"),
        (3, "03_ski_or_rye_reel_studio_worlds_9x16.mp4"),
        (4, "04_ski_or_rye_tv_trailer_16x9.mp4"),
    ]
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = pathlib.Path(tmp)
        for idx, name in clips:
            mp4_path = VIDEO_DIR / name
            if not mp4_path.exists():
                print(f"[SKIP] {name} not found")
                continue
            dur = probe_duration(mp4_path)
            wav_path = tmp_dir / f"track_{idx}.wav"
            out_tmp = tmp_dir / name

            track = build_track_for_clip(idx, dur)
            track.write_wav(wav_path)

            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(mp4_path),
                    "-i",
                    str(wav_path),
                    "-map",
                    "0:v:0",
                    "-map",
                    "1:a:0",
                    "-c:v",
                    "copy",
                    "-af",
                    "aresample=44100",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "160k",
                    "-shortest",
                    "-movflags",
                    "+faststart",
                    str(out_tmp),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            shutil.move(str(out_tmp), str(mp4_path))
            size_mb = mp4_path.stat().st_size / (1024 * 1024)
            print(f"[AUDIO OK] {name} ({dur:.1f}s, stereo AAC 160k) -> {size_mb:.2f} MB", flush=True)


if __name__ == "__main__":
    main()
