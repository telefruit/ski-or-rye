#!/usr/bin/env python3
"""
Record Instagram-ready H.264 MP4 screen videos AND high-res 16:9 PNG screenshots of "Ski or Rye"
using a deterministic virtual-clock Playwright frame-stepper serving ./dist -> FFmpeg.

Video Outputs (saved in ./instagram-videos/):
  1. 01_ski_or_rye_reel_action_9x16.mp4             (720x1280 portrait Reel)
  2. 02_ski_or_rye_reel_schlepplift_apres_9x16.mp4  (720x1280 portrait Reel)
  3. 03_ski_or_rye_reel_studio_worlds_9x16.mp4      (720x1280 portrait Reel)
  4. 04_ski_or_rye_tv_trailer_16x9.mp4              (1280x720 landscape widescreen)

Screenshot Outputs (saved in ./screenshots/):
  1. 01_sonnenalm_carving_ideallinie.png
  2. 02_ziel_arena_apres_liftstation.png
  3. 03_abendrot_gletscher_sunset.png
  4. 04_flutlicht_nacht_polarlicht.png
  5. 05_weihnachts_gipfel_festlich.png
  6. 06_apres_ski_schirmbar_party.png
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import functools
import http.server
import pathlib
import socketserver
import subprocess
import threading
import time
from typing import Callable

from playwright.sync_api import CDPSession, Page, sync_playwright

PROJECT_DIR = pathlib.Path(__file__).resolve().parent.parent
DIST_DIR = PROJECT_DIR / "dist"
OUT_DIR = PROJECT_DIR / "instagram-videos"
SCREENSHOT_DIR = PROJECT_DIR / "screenshots"
FPS = 20
DT_MS = 1000.0 / FPS  # 50.0 ms, aligned with SkiEngine dt clamp

BROWSER_ARGS = [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
]

VIRTUAL_CLOCK_INIT_JS = r"""
(() => {
  window.__silentStep = false;
  window.open = () => null;

  // Preserve drawing buffer; skip expensive raster draws during silent steps
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      attrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true, antialias: false });
    }
    const ctx = origGetContext.call(this, type, attrs);
    if (
      ctx &&
      (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') &&
      !ctx.__silentWrapped
    ) {
      ctx.__silentWrapped = true;
      for (const fnName of [
        'drawElements',
        'drawArrays',
        'drawElementsInstanced',
        'drawArraysInstanced',
        'clear',
      ]) {
        const origFn = ctx[fnName];
        if (typeof origFn === 'function') {
          ctx[fnName] = function(...args) {
            if (window.__silentStep) return;
            return origFn.apply(this, args);
          };
        }
      }
    }
    return ctx;
  };

  let virtualNow = 1000.0;
  let rafSeq = 0;
  const rafQueue = new Map();
  let timerSeq = 0;
  const timers = new Map();
  let virtualTimersActive = false;

  performance.now = () => virtualNow;
  Date.now = () => 1765353600000 + Math.floor(virtualNow);

  window.requestAnimationFrame = (cb) => {
    const id = ++rafSeq;
    rafQueue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  window.__activateVirtualTimers = () => {
    if (virtualTimersActive) return;
    virtualTimersActive = true;
    window.setTimeout = (fn, delay = 0, ...args) => {
      const id = ++timerSeq;
      const fireAt = virtualNow + Math.max(0, Number(delay) || 0);
      timers.set(id, { fireAt, fn, args });
      return id;
    };
    window.clearTimeout = (id) => {
      timers.delete(id);
    };
  };

  window.__stepFrame = (dtMs) => {
    virtualNow += dtMs;
    const due = [];
    for (const [id, entry] of timers.entries()) {
      if (entry.fireAt <= virtualNow) {
        due.push([id, entry]);
      }
    }
    due.sort((a, b) => a[1].fireAt - b[1].fireAt);
    for (const [id, entry] of due) {
      timers.delete(id);
      try {
        if (typeof entry.fn === 'function') entry.fn(...entry.args);
      } catch (e) {
        console.error(e);
      }
    }

    const batch = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of batch) {
      try {
        cb(virtualNow);
      } catch (e) {
        console.error(e);
      }
    }
  };

  // Smooth virtual balance-board rider following the Ideallinie around all outer gate flags
  window.__updateIdealLineAutopilot = (aggressiveness = 1.0, pitchDeg = 3.5) => {
    const eng = window.__skiEngine;
    const brd = window.__skiBoard;
    if (!eng || !brd || !eng.terrain || !eng.activeSlope) return false;
    if (eng.mode !== 'racing') {
      brd.setSimulation(false, 0, 0);
      return false;
    }
    const lookAhead = 21.0;
    const targetLat = eng.terrain.getIdealLineLateral(eng.dist + lookAhead);
    const latErr = targetLat - eng.lateralX;
    const desiredHeading = Math.max(-0.62, Math.min(0.62, Math.atan2(latErr, lookAhead) * 1.45));
    const headingErr = desiredHeading - eng.heading;
    const steerCmd = Math.max(-1, Math.min(1, headingErr * 2.85 * aggressiveness));
    const absCmd = Math.abs(steerCmd);
    const rollDeg = absCmd < 0.04 ? 0 : Math.sign(steerCmd) * (1.55 + Math.pow(absCmd, 0.76) * 12.4);
    brd.setSimulation(true, rollDeg, pitchDeg);
    return true;
  };
})();
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def start_dist_server() -> tuple[ThreadedHTTPServer, int]:
    if not (DIST_DIR / "index.html").exists():
        raise RuntimeError("dist/index.html missing — run 'npm run build' first.")
    handler = functools.partial(QuietHandler, directory=str(DIST_DIR))
    srv = ThreadedHTTPServer(("127.0.0.1", 0), handler)
    port = int(srv.server_address[1])
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


class VideoRecorder:
    def __init__(self, page: Page, cdp: CDPSession, out_mp4: pathlib.Path, out_w: int, out_h: int):
        self.page = page
        self.cdp = cdp
        self.out_mp4 = out_mp4
        self.frame_count = 0
        self.start_time = time.monotonic()
        cmd = [
            "ffmpeg",
            "-y",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-framerate",
            str(FPS),
            "-i",
            "pipe:0",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=44100",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-vf",
            f"scale={out_w}:{out_h}:flags=lanczos,setsar=1",
            "-c:v",
            "libx264",
            "-profile:v",
            "high",
            "-level",
            "4.1",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(FPS),
            "-crf",
            "19",
            "-preset",
            "veryfast",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-shortest",
            "-movflags",
            "+faststart",
            str(out_mp4),
        ]
        self.proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

    def step_silent(self, frames: int, dt_ms: float = 45.0) -> None:
        if frames <= 0:
            return
        if frames > 1:
            self.page.evaluate(
                """([count, dt]) => {
                    window.__silentStep = true;
                    try {
                        for (let i = 0; i < count; i++) {
                            window.__stepFrame(dt);
                        }
                    } finally {
                        window.__silentStep = false;
                    }
                }""",
                [frames - 1, dt_ms],
            )
        self.page.evaluate(f"window.__stepFrame({DT_MS:.4f})")

    def fast_forward_autopilot(self, target_progress: float = 0.88, max_steps: int = 1600) -> None:
        self.page.evaluate(
            """([targetProg, maxN, dt]) => {
                window.__silentStep = true;
                try {
                    for (let i = 0; i < maxN; i++) {
                        const eng = window.__skiEngine;
                        if (!eng || !eng.activeSlope) break;
                        if (eng.dist / eng.activeSlope.length >= targetProg || eng.mode === 'finish-orbit') {
                            break;
                        }
                        window.__updateIdealLineAutopilot(1.05, 4.5);
                        window.__stepFrame(dt);
                    }
                } finally {
                    window.__silentStep = false;
                }
            }""",
            [target_progress, max_steps, DT_MS],
        )
        self.page.evaluate(f"window.__stepFrame({DT_MS:.4f})")

    def record_autopilot(self, seconds: float, aggressiveness: float = 1.05, pitch_deg: float = 3.5) -> None:
        n = max(1, int(round(seconds * FPS)))
        for _ in range(n):
            self.page.evaluate(f"window.__updateIdealLineAutopilot({aggressiveness:.3f}, {pitch_deg:.2f})")
            self.record_frames_n(1)
        self.page.evaluate("window.__skiBoard && window.__skiBoard.setSimulation(false, 0, 0)")

    def record_frames(self, seconds: float) -> None:
        n = max(1, int(round(seconds * FPS)))
        self.record_frames_n(n)

    def record_frames_n(self, n: int) -> None:
        assert self.proc.stdin is not None
        for _ in range(n):
            self.page.evaluate(f"window.__stepFrame({DT_MS:.4f})")
            shot = self.cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 92})
            self.proc.stdin.write(base64.b64decode(shot["data"]))
            self.frame_count += 1
            if self.frame_count % 60 == 0:
                elapsed = time.monotonic() - self.start_time
                print(
                    f"[PROG] {self.out_mp4.name}: {self.frame_count} frames ({elapsed:.1f}s)",
                    flush=True,
                )

    def finish(self) -> float:
        assert self.proc.stdin is not None
        self.proc.stdin.close()
        stderr = self.proc.stderr.read().decode("utf-8", errors="replace") if self.proc.stderr else ""
        ret = self.proc.wait()
        if ret != 0:
            raise RuntimeError(f"ffmpeg exited {ret}: {stderr[-800:]}")
        return self.frame_count / FPS


def fast_click(page: Page, selector: str, index: int = 0) -> None:
    found = page.evaluate(
        """([sel, idx]) => {
            const list = document.querySelectorAll(sel);
            const el = list[idx];
            if (!el) return false;
            el.scrollIntoView({ block: 'center' });
            el.click();
            return true;
        }""",
        [selector, index],
    )
    if not found:
        raise RuntimeError(f"Element not found: {selector}[{index}]")


def clip_01_reel_action(page: Page, rec: VideoRecorder) -> None:
    rec.step_silent(4)
    rec.record_frames(0.75)  # DE title

    for lang, dur in (("en", 0.45), ("fr", 0.45), ("it", 0.45), ("nl", 0.45), ("de", 0.35)):
        fast_click(page, f'#lang-switcher button[data-lang="{lang}"]')
        rec.record_frames(dur)

    # Sunny wide Sonnenalm carving along the Ideallinie + sprint into Finish Spectator Arena!
    fast_click(page, "#btn-start-game")
    rec.step_silent(2)
    fast_click(page, "#setup-ai-list .toggle-card", index=2)
    fast_click(page, "#setup-ai-list .toggle-card", index=4)
    fast_click(page, "#setup-world-list .world-pick-card", index=0)  # Sonnenalm
    rec.step_silent(2)
    fast_click(page, "#btn-setup-next")
    rec.step_silent(2)
    fast_click(page, "#training-slope-list .slope-pick-btn", index=0)  # Zwerge-Piste (52m wide!)
    fast_click(page, "#btn-launch-training")

    # Skip countdown to "1 -> LOS!"
    rec.step_silent(54, 45.0)
    rec.record_frames(0.9)

    # Record big sweeping 2-bone IK carving arcs around outer gate flags with volumetric snow spray
    rec.record_autopilot(6.2, aggressiveness=1.1, pitch_deg=3.5)

    # Fast-forward cleanly along Ideallinie to final 100m & record live sprint into Finish Spectator Arena!
    rec.fast_forward_autopilot(target_progress=0.89)
    rec.record_autopilot(2.6, aggressiveness=1.05, pitch_deg=5.0)

    # Temporarily hide finish overlay for 1.6s so viewer sees cheering co-players, Schirmbar & Liftstation!
    page.evaluate("document.getElementById('screen-finish').style.opacity = '0'")
    rec.record_frames(1.7)
    page.evaluate("document.getElementById('screen-finish').style.opacity = ''")
    rec.record_frames(1.1)


def clip_02_reel_schlepplift_apres(page: Page, rec: VideoRecorder) -> None:
    rec.step_silent(4)
    fast_click(page, "#btn-start-game")
    rec.step_silent(2)
    fast_click(page, "#setup-world-list .world-pick-card", index=1)  # Abendrot-Gletscher
    rec.step_silent(2)
    fast_click(page, "#btn-setup-next")
    rec.step_silent(2)
    fast_click(page, "#apres-intensity-bar .intensity-pill", index=2)  # Wilder Wirt
    fast_click(page, "#btn-launch-tournament")

    # Skip countdown and record sunset carving turn
    rec.step_silent(74, 45.0)
    rec.record_autopilot(1.8, aggressiveness=1.15, pitch_deg=4.0)

    # Force guaranteed T-bar Schlepplift ejection for next driver
    fast_click(page, "#btn-hud-pause")
    page.evaluate("window.__origRandom = window.Math.random; window.Math.random = () => 0.02;")
    fast_click(page, "#btn-pause-next-driver")
    page.evaluate("if (window.__origRandom) { window.Math.random = window.__origRandom; }")

    # Record T-bar ride + tumble into snowbank + waving + alert banner
    rec.record_frames(4.1)

    # Schirmbar Pitstop after lift fall
    fast_click(page, "#btn-lift-to-apres")
    rec.record_frames(0.9)
    fast_click(page, "#btn-pitstop-cheers")
    rec.record_frames(1.3)

    # Full Après-Ski Campfire & Jagertee Party + Dutch Après-Ski Koning wheel spin
    fast_click(page, "#btn-pitstop-return")
    rec.step_silent(3)
    fast_click(page, "#btn-hud-pause")
    fast_click(page, "#btn-pause-apres")
    rec.record_frames(1.3)
    fast_click(page, "#btn-apres-group-cheers")
    rec.record_frames(1.4)
    fast_click(page, '#lang-switcher button[data-lang="nl"]')
    fast_click(page, "#tab-apres-wheel")
    rec.record_frames(0.7)
    fast_click(page, "#btn-apres-spin")
    rec.record_frames(2.6)


def clip_03_reel_studio_worlds(page: Page, rec: VideoRecorder) -> None:
    rec.step_silent(4)
    fast_click(page, "#btn-manage-profiles")
    rec.step_silent(4)
    rec.record_frames(0.7)

    # Category "Lustig (6)" -> Dino Rexi & Einhorn Flocke
    fast_click(page, "#avatar-cat-tabs .cat-tab", index=3)
    rec.record_frames(0.35)
    fast_click(page, "#avatar-grid .avatar-card", index=4)  # Dino Rexi
    rec.record_frames(0.95)
    fast_click(page, "#avatar-grid .avatar-card", index=5)  # Einhorn Flocke
    rec.record_frames(0.95)

    # Mini-Lotta + wild hairstyles & Rainbow swatch
    fast_click(page, "#avatar-cat-tabs .cat-tab", index=0)
    fast_click(page, "#avatar-grid .avatar-card", index=1)
    rec.record_frames(0.6)
    fast_click(page, "#hair-style-grid .hair-chip", index=4)  # Punk-Irokese
    rec.record_frames(0.6)
    fast_click(page, "#hair-style-grid .hair-chip", index=6)  # Space-Buns
    rec.record_frames(0.6)

    rainbow_idx = page.locator("#hair-color-grid .color-swatch-btn").count() - 1
    fast_click(page, "#hair-color-grid .color-swatch-btn", index=rainbow_idx)
    rec.record_frames(0.95)

    # Tour all 4 3D winter worlds
    fast_click(page, "#btn-profiles-start-game")
    rec.step_silent(3)
    world_count = page.locator("#setup-world-list .world-pick-card").count()
    for idx in range(min(4, world_count)):
        fast_click(page, "#setup-world-list .world-pick-card", index=idx)
        rec.record_frames(1.0)

    # Flash "Spendier uns einen Jagertee!" modal
    fast_click(page, "#btn-setup-back")
    rec.step_silent(2)
    fast_click(page, "#btn-donate-title")
    rec.record_frames(0.8)
    fast_click(page, '#modal-donate button[data-tier-id="schirmbar"]')
    rec.record_frames(0.55)
    fast_click(page, "#btn-donate-submit")
    rec.record_frames(1.5)


def clip_04_tv_trailer_16x9(page: Page, rec: VideoRecorder) -> None:
    rec.step_silent(4)
    rec.record_frames(1.1)  # 16:9 Title showcase

    fast_click(page, "#btn-start-game")
    rec.step_silent(2)
    fast_click(page, "#setup-ai-list .toggle-card", index=2)
    fast_click(page, "#setup-ai-list .toggle-card", index=5)
    fast_click(page, "#setup-world-list .world-pick-card", index=2)  # Flutlicht-Nacht
    fast_click(page, "#btn-setup-next")
    rec.step_silent(2)
    fast_click(page, "#btn-launch-tournament")

    # Skip countdown silently, enter right at LOS!
    rec.step_silent(60, 45.0)
    rec.record_frames(0.7)

    # Wide floodlight & northern lights carving weave along Ideallinie
    rec.record_autopilot(5.8, aggressiveness=1.12, pitch_deg=3.5)

    # Fast-forward to Finish Spectator Arena sprint!
    rec.fast_forward_autopilot(target_progress=0.89)
    rec.record_autopilot(2.5, aggressiveness=1.05, pitch_deg=5.0)

    page.evaluate("document.getElementById('screen-finish').style.opacity = '0'")
    rec.record_frames(1.8)
    page.evaluate("document.getElementById('screen-finish').style.opacity = ''")

    # 3D Après-Ski Campfire & Schirmbar Party finale in 16:9
    fast_click(page, "#btn-finish-next")
    rec.step_silent(3)
    fast_click(page, "#btn-podium-apres")
    rec.record_frames(1.2)
    fast_click(page, "#btn-apres-group-cheers")
    rec.record_frames(2.2)


def record_clip(
    base_url: str,
    name: str,
    rec_w: int,
    rec_h: int,
    out_w: int,
    out_h: int,
    runner: Callable[[Page, VideoRecorder], None],
) -> None:
    out_mp4 = OUT_DIR / name
    print(f"[START] {name} ({rec_w}x{rec_h} -> {out_w}x{out_h} @ {FPS}fps)...", flush=True)
    errors: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=BROWSER_ARGS)
        context = browser.new_context(viewport={"width": rec_w, "height": rec_h}, device_scale_factor=1)
        context.route("https://fonts.**", lambda route: route.abort())
        context.add_init_script(VIRTUAL_CLOCK_INIT_JS)
        page = context.new_page()
        cdp = context.new_cdp_session(page)

        page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        page.on(
            "console",
            lambda msg: errors.append(f"console.error: {msg.text}")
            if msg.type == "error"
            and "fonts." not in msg.text
            and "ERR_FAILED" not in msg.text
            and "ERR_INTERNET_DISCONNECTED" not in msg.text
            else None,
        )

        page.goto(base_url, wait_until="load", timeout=30000)
        page.evaluate("window.__activateVirtualTimers()")

        rec = VideoRecorder(page, cdp, out_mp4, out_w, out_h)
        runner(page, rec)
        dur = rec.finish()

        context.close()
        browser.close()

    if errors:
        raise RuntimeError(f"Browser errors during {name}: {errors}")

    size_mb = out_mp4.stat().st_size / (1024 * 1024)
    print(f"[OK] {out_mp4.name} ({out_w}x{out_h}, {dur:.1f}s) -> {size_mb:.2f} MB", flush=True)


def capture_screenshots(base_url: str) -> None:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    print("[START] Capturing 6 HD 1280x720 PNG screenshots in a single cached WebGL session...", flush=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=BROWSER_ARGS)
        context = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        context.route("https://fonts.**", lambda route: route.abort())
        context.add_init_script(VIRTUAL_CLOCK_INIT_JS)
        page = context.new_page()
        cdp = context.new_cdp_session(page)

        page.goto(base_url, wait_until="load", timeout=30000)
        page.evaluate("window.__activateVirtualTimers()")

        def step_n(frames: int, autopilot: bool = False, force_roll: float | None = None) -> None:
            for i in range(frames):
                silent = i < frames - 1
                page.evaluate(f"window.__silentStep = {'true' if silent else 'false'}")
                if force_roll is not None:
                    page.evaluate(f"window.__skiBoard && window.__skiBoard.setSimulation(true, {force_roll}, 2.0)")
                elif autopilot:
                    page.evaluate("window.__updateIdealLineAutopilot(1.12, 3.0)")
                page.evaluate(f"window.__stepFrame({DT_MS:.4f})")
            page.evaluate("window.__silentStep = false")

        def step_to_gate_carve(gate_idx: int = 1, before_m: float = 22.0) -> None:
            side = page.evaluate(
                """([gIdx, beforeM, dt]) => {
                    window.__silentStep = true;
                    let gateSide = 1;
                    try {
                        for (let i = 0; i < 900; i++) {
                            const eng = window.__skiEngine;
                            if (!eng || !eng.terrain) break;
                            const g = eng.terrain.gates[Math.min(gIdx, eng.terrain.gates.length - 1)];
                            gateSide = g ? g.side : 1;
                            if (g && eng.dist >= g.dist - beforeM) break;
                            window.__updateIdealLineAutopilot(1.12, 3.5);
                            window.__stepFrame(dt);
                        }
                    } finally {
                        window.__silentStep = false;
                    }
                    return gateSide;
                }""",
                [gate_idx, before_m, DT_MS],
            )
            # Carve firmly around the gate so spray, dual trenches, gate flag & Ideallinie are all in frame!
            roll = 12.2 if side == 1 else -12.2
            for i in range(11):
                silent = i < 9
                page.evaluate(f"window.__silentStep = {'true' if silent else 'false'}")
                page.evaluate(f"window.__skiBoard && window.__skiBoard.setSimulation(true, {roll}, 2.0)")
                page.evaluate(f"window.__stepFrame({DT_MS:.4f})")
            page.evaluate("window.__silentStep = false")

        def save_shot(filename: str) -> None:
            out_path = SCREENSHOT_DIR / filename
            shot = cdp.send("Page.captureScreenshot", {"format": "png"})
            out_path.write_bytes(base64.b64decode(shot["data"]))
            kb = out_path.stat().st_size / 1024
            print(f"[SHOT] {filename} ({kb:.0f} KB)", flush=True)

        # Select sporty adult skier once in Studio so full 2-bone IK biomechanics shine!
        step_n(4)
        fast_click(page, "#btn-manage-profiles")
        step_n(3)
        fast_click(page, "#avatar-cat-tabs .cat-tab", index=2)  # Familie
        step_n(2)
        fast_click(page, "#avatar-grid .avatar-card", index=0)  # Papa Retro / Alpin
        step_n(2)
        fast_click(page, "#btn-profiles-start-game")
        step_n(3)
        fast_click(page, "#setup-ai-list .toggle-card", index=1)
        fast_click(page, "#setup-ai-list .toggle-card", index=3)

        def switch_world_and_race(world_idx: int, slope_idx: int = 0) -> None:
            fast_click(page, "#setup-world-list .world-pick-card", index=world_idx)
            step_n(2)
            fast_click(page, "#btn-setup-next")
            step_n(2)
            fast_click(page, "#training-slope-list .slope-pick-btn", index=slope_idx)
            fast_click(page, "#btn-launch-training")
            step_n(62)  # Skip countdown

        # 1) Sonnenalm deep 2-bone IK carving turn right in front of gate flag + Ideallinie + powder spray
        switch_world_and_race(world_idx=0, slope_idx=0)
        step_to_gate_carve(gate_idx=1, before_m=24.0)
        save_shot("01_sonnenalm_carving_ideallinie.png")

        # 2) Finish Spectator Arena (centered widescreen view of Schirmbar, Hütte, cheering co-players & Liftstation!)
        page.evaluate(
            """() => {
                window.__silentStep = true;
                for (let i = 0; i < 1600; i++) {
                    const eng = window.__skiEngine;
                    if (!eng || eng.mode === 'finish-orbit') break;
                    window.__updateIdealLineAutopilot(1.08, 5.0);
                    window.__stepFrame(50.0);
                }
                window.__silentStep = false;
            }"""
        )
        step_n(26)  # Skier brakes to center of arena & raises arms cheering
        # Center the panorama sweep angle so BOTH Schirmbar (left) and Schleppliftstation (right) are framed!
        page.evaluate(
            """() => {
                const eng = window.__skiEngine;
                if (eng) {
                    eng.globalTime = Math.PI / 0.46;
                }
                document.getElementById('screen-finish').style.display = 'none';
            }"""
        )
        step_n(14)
        save_shot("02_ziel_arena_apres_liftstation.png")
        page.evaluate("document.getElementById('screen-finish').style.display = ''")
        fast_click(page, "#btn-finish-next")
        step_n(2)
        fast_click(page, "#btn-podium-setup")
        step_n(2)

        # 3) Abendrot-Gletscher golden sunset carving
        switch_world_and_race(world_idx=1, slope_idx=0)
        step_to_gate_carve(gate_idx=1, before_m=24.0)
        save_shot("03_abendrot_gletscher_sunset.png")
        fast_click(page, "#btn-hud-pause")
        fast_click(page, "#btn-pause-setup")
        step_n(2)

        # 4) Flutlicht-Nacht floodlights & northern lights
        switch_world_and_race(world_idx=2, slope_idx=0)
        step_to_gate_carve(gate_idx=1, before_m=24.0)
        save_shot("04_flutlicht_nacht_polarlicht.png")
        fast_click(page, "#btn-hud-pause")
        fast_click(page, "#btn-pause-setup")
        step_n(2)

        # 5) Weihnachts-Gipfel fairy-light arches & candy-cane gates
        switch_world_and_race(world_idx=3, slope_idx=0)
        step_to_gate_carve(gate_idx=1, before_m=24.0)
        save_shot("05_weihnachts_gipfel_festlich.png")
        fast_click(page, "#btn-hud-pause")
        fast_click(page, "#btn-pause-setup")
        step_n(2)

        # 6) Après-Ski Schirmbar & Campfire Jagertee Party
        fast_click(page, "#btn-setup-next")
        step_n(2)
        fast_click(page, "#btn-launch-tournament")
        step_n(62)
        fast_click(page, "#btn-hud-pause")
        fast_click(page, "#btn-pause-apres")
        step_n(10)
        fast_click(page, "#btn-apres-group-cheers")
        step_n(10)
        save_shot("06_apres_ski_schirmbar_party.png")

        context.close()
        browser.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Record Ski or Rye Instagram MP4s & HD PNG screenshots.")
    parser.add_argument(
        "--clip",
        nargs="*",
        type=int,
        choices=[1, 2, 3, 4],
        default=[1, 2, 3, 4],
        help="Clip indices to render (default: 1 2 3 4).",
    )
    parser.add_argument(
        "--screenshots-only",
        action="store_true",
        help="Capture only the 6 PNG screenshots.",
    )
    parser.add_argument(
        "--no-screenshots",
        action="store_true",
        help="Skip PNG screenshot generation.",
    )
    cli_args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    srv, port = start_dist_server()
    base_url = f"http://127.0.0.1:{port}/?lang=de"
    try:
        if not cli_args.no_screenshots:
            capture_screenshots(base_url)

        if not cli_args.screenshots_only:
            jobs: dict[int, tuple[str, int, int, int, int, Callable[[Page, VideoRecorder], None]]] = {
                1: ("01_ski_or_rye_reel_action_9x16.mp4", 450, 800, 720, 1280, clip_01_reel_action),
                2: (
                    "02_ski_or_rye_reel_schlepplift_apres_9x16.mp4",
                    450,
                    800,
                    720,
                    1280,
                    clip_02_reel_schlepplift_apres,
                ),
                3: (
                    "03_ski_or_rye_reel_studio_worlds_9x16.mp4",
                    450,
                    800,
                    720,
                    1280,
                    clip_03_reel_studio_worlds,
                ),
                4: ("04_ski_or_rye_tv_trailer_16x9.mp4", 800, 450, 1280, 720, clip_04_tv_trailer_16x9),
            }
            with concurrent.futures.ProcessPoolExecutor(max_workers=min(2, len(cli_args.clip))) as pool:
                futs = [pool.submit(record_clip, base_url, *jobs[idx]) for idx in cli_args.clip]
                for fut in concurrent.futures.as_completed(futs):
                    fut.result()
        print("All requested screenshots & showcase videos generated cleanly!", flush=True)
    finally:
        srv.shutdown()


if __name__ == "__main__":
    main()
