# ⛷️ Ski or Rye

> **The Open-Source 3D Family Ski & Après-Ski Party Game controlled by a DIY ESP32 + MPU6050 Balance Board** *(inspired by the 90s cult classic "Ski or Die")*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Download Windows & Linux](https://img.shields.io/github/v/release/telefruit/ski-or-rye?label=Download%20%28Win%20.exe%20%2F%20Linux%20.AppImage%29&color=16a34a)](https://github.com/telefruit/ski-or-rye/releases/latest)
[![Built with Three.js & TypeScript](https://img.shields.io/badge/Three.js-TypeScript-0ea5e9.svg)](package.json)
[![Hardware: ESP32 + MPU6050](https://img.shields.io/badge/Hardware-ESP32%20%2B%20MPU6050-orange.svg)](esp32-firmware/WIRING_AND_BOARD.md)
[![Buy us a Jagertee](https://img.shields.io/badge/Buy%20us%20a-Jagertee%20%F0%9F%A5%83-d97706.svg)](https://www.paypal.biz/axtmannmedien)

[🇬🇧 English](#-english) · [🇩🇪 Deutsch](#-deutsch)

---

## 🇬🇧 English

**Ski or Rye** turns your living room TV into a festive alpine ski resort for family and friends. Stand on a self-built **ESP32 + MPU6050 balance board** connected straight to Chrome or Edge via USB (Web Serial API — zero extra drivers!) or grab the keyboard, carve down 12 hand-crafted winter slopes, laugh at **comedic T-bar lift tumbles**, and wrap up your tournament at the **3D Après-Ski umbrella bar**.

### ✨ Highlights
- **DIY Balance Board via Web Serial (or Keyboard Fallback):** Smooth 100 Hz complementary-filtered tilt steering & tuck/brake pitch at 60 Hz over USB, complete with in-game live calibration, deadzone tuning, axis swap, and instant keyboard fallback (`Arrow keys / WASD`).
- **16 Characters & Character Studio:** Kids (*Mini-Lotta*, *Mini-Finn*, *Leo*, etc.), parents, grandparents, plus festive legends (*Dino Rexi*, *Unicorn Flocke*, *Elf Wuschel*, *St. Nikolaus*, *Penguin Poldi*, *Yeti Bruno*) — customizable with **10 hairstyles/braids** (pigtails, twin braids, ponytail, mohawk, space buns, etc.) and **10 hair colors** including rainbow.
- **Persistent Family Profiles & High Scores:** Create, edit, and delete player profiles with saved total points, medals, tournament wins, and per-slope track records (`localStorage`).
- **Training or Multi-Run Tournament + Live 3D AI Opponents:** Pick human participants, race venue, and optional computer opponents riding visibly down the mountain alongside you.
- **4 Detailed Winter Worlds × 3 Escalating Slopes (12 Courses):**
  1. *Sonnenalm* — sunny alpine meadows, moving gondolas, chalets, cozy starter lines
  2. *Abendrot-Gletscher* — golden sunset glow, steeper drops, icy patches & kickers
  3. *Flutlicht-Nacht* — starry sky, northern lights, floodlight pools & glowing gates
  4. *Weihnachts-Gipfel* — candy-cane slalom gates, fairy lights, Christmas market booth, decorated firs & fireworks
- **Live Ghost Racer & T-Bar Lift Changeover:** Race against your best run's ghost, then watch each player ride the 3D Schlepplift (T-bar) back up while the family swaps places on the balance board.
- **Après-Ski & Jagertee Party Mode (Optional at Tournament Start):** Enable Schlepplift mishaps (3 wildness levels: *Cozy*, *Party*, *Wild*)! Random T-bar ejections toss riders comedically into a snowbank and offer a warm-up pitstop at the 3D Schirmbar. After the finals, gather around the campfire for performance-based toasts (**Jagertee** for adults, **Kinderpunsch** automatically for kids) and spin the personalized **Après-Ski Wheel of Fun**!
- **5-Language Live Switcher (🇩🇪 DE · 🇬🇧 EN · 🇫🇷 FR · 🇮🇹 IT · 🇳🇱 NL):** Instant switching across menus, character names, slalom HUD, 3D banners, and Dutch Après-Ski party humor!

### 📥 Download Standalone Desktop Game (Windows & Linux)
No Node.js or browser setup required — grab the ready-to-play desktop executable from [**GitHub Releases**](https://github.com/telefruit/ski-or-rye/releases/latest) (includes full 3D WebGL, audio & native USB support for the ESP32 Balance Board):
- **🪟 Windows (10 / 11 x64):** `Ski-or-Rye-*-Windows-Portable.exe` *(no installation, double-click & play)* or `Ski-or-Rye-*-Windows-Setup.exe` *(Installer)*
- **🐧 Linux (x86_64):** `Ski-or-Rye-*-Linux-x86_64.AppImage` *(`chmod +x` & run on any distro)* or `Ski-or-Rye-*-Linux-amd64.deb` *(Ubuntu / Debian)*

### 🚀 Quick Start (From Source)
```bash
git clone https://github.com/telefruit/ski-or-rye.git
cd ski-or-rye
npm install
npm run dev
```
Open the local URL shown by Vite in **Google Chrome** or **Microsoft Edge** (Chromium required for Web Serial API; `localhost` works without HTTPS). Press **F11** or click **Vollbild** in the top-right corner for living-room TV mode.

### 🎮 Controls
| Input | Left / Right Carve | Tuck (Speed Boost) | Snowplow / Brake |
| :--- | :--- | :--- | :--- |
| **ESP32 Balance Board** | Tilt left / right | Lean forward | Lean back |
| **Keyboard** | `←` / `→` or `A` / `D` | `↑` or `W` | `↓` or `S` |

### 🛠️ DIY Hardware, Firmware & Serial Protocol
- **Dependency-free Arduino/ESP32 Firmware:** [`esp32-firmware/ski_board_mpu6050.ino`](esp32-firmware/ski_board_mpu6050.ino) (uses built-in `<Wire.h>` only)
- **Wiring Diagram & 3 Living-Room Wood Board Designs:** [`esp32-firmware/WIRING_AND_BOARD.md`](esp32-firmware/WIRING_AND_BOARD.md)
- **Serial Protocol (`115200 baud`, ASCII lines):**
  - ESP32 → PC (`60 Hz`): `D:<roll>,<pitch>,<btn>\n` (e.g. `D:-6.42,1.85,0\n`)
  - PC → ESP32: `ZERO\n` → `OK:ZERO\n` · `PING\n` → `PONG:SKI_OR_RYE\n`

### 🧱 Tech Stack
- **TypeScript** + **Three.js** + **Vite** + Vanilla CSS (TV-first HUD)
- **Synthesized Web Audio** (procedural snow carving sound, wind rush, cheers clinks, wheel ticks, fanfares — zero external audio assets)

---

## 🇩🇪 Deutsch

**Ski or Rye** verwandelt den Wohnzimmer-Fernseher in ein weihnachtliches Ski- und Après-Ski-Partyspiel — inspiriert vom 90er-Kulttitel *Ski or Die*, gesteuert über ein selbstgebautes **ESP32 + MPU6050 Balance-Board** per USB (Web Serial API im Browser, ganz ohne Zusatztreiber) oder klassisch per Tastatur.

### ✨ Highlights
- **16 wählbare Charaktere & Charakter-Studio:** Kleinkinder (*Mini-Lotta*, *Mini-Finn*), Kids, Eltern, Großeltern sowie *Dino Rexi*, *Einhorn Flocke*, *Wichtel Wuschel*, *Nikolaus*, *Pinguin Poldi* & *Yeti Bruno* — mit **10 Frisuren/Zöpfen** (Pippi-Zöpfe, zwei Zöpfe, Pferdeschwanz, Irokese, Space-Buns u. v. m.) und **10 Haarfarben** inkl. Regenbogen.
- **Gespeicherte Spielerprofile & Scores:** Spieler jederzeit anlegen, ändern und löschen; Gesamtpunkte, Medaillen, Turniersiege und Streckenrekorde bleiben lokal gespeichert.
- **Training oder Familien-Turnier mit Live-KI-Gegnern:** Teilnehmer, Skiwelt und optionale Computer-Gegner frei wählen — alle KI-Fahrer fahren live sichtbar auf derselben Piste mit.
- **4 detailreiche Winterwelten mit je 3 Abfahrten (12 Pisten):** *Sonnenalm*, *Abendrot-Gletscher*, *Flutlicht-Nacht* und *Weihnachts-Gipfel*.
- **Schlepplift-Wechsel & Geisterfahrer:** Während das nächste Familienmitglied auf das Balance-Board steigt, wird sein individueller 3D-Avatar am Schlepplift hochgezogen.
- **Après-Ski & Jagertee-Trinkspiel (beim Turnierstart wählbar):** Zufällige komödiantische **Schlepplift-Abflüge** sorgen für spontane Boxenstopps an der beleuchteten 3D-Schirmbar; nach dem Finale wartet die gemeinsame Lagerfeuer-Abrechnung (**🥃 Jagertee** für Erwachsene, **☕ Kinderpunsch** automatisch für Kinder) inklusive **Jagertee-Glücksrad**.
- **5 Sprachen live umschaltbar (🇩🇪 DE · 🇬🇧 EN · 🇫🇷 FR · 🇮🇹 IT · 🇳🇱 NL):** Sofortiger Sprachwechsel inklusive authentischem holländischem Après-Ski-Party-Humor!

### 📥 Download für Windows & Linux (Ohne Installation spielbar!)
Fertige Desktop-Versionen (inkl. 3D-Grafik, Sound & direkter USB-Unterstützung für das ESP32 Balance-Board) stehen unter [**GitHub Releases**](https://github.com/telefruit/ski-or-rye/releases/latest) zum Download bereit:
- **🪟 Windows (10 / 11 64-Bit):** `Ski-or-Rye-*-Windows-Portable.exe` *(direkt per Doppelklick starten)* oder `Ski-or-Rye-*-Windows-Setup.exe` *(Installer)*
- **🐧 Linux (64-Bit):** `Ski-or-Rye-*-Linux-x86_64.AppImage` *(ausführbar machen & direkt starten)* oder `Ski-or-Rye-*-Linux-amd64.deb` *(Ubuntu / Debian Paket)*

### 🚀 Schnellstart (Aus dem Quellcode)
```bash
git clone https://github.com/telefruit/ski-or-rye.git
cd ski-or-rye
npm install
npm run dev
```
Danach die angezeigte Adresse in **Chrome** oder **Edge** öffnen (Web Serial benötigt einen Chromium-Browser; `localhost` funktioniert ohne HTTPS). Mit **F11** oder **Vollbild** oben rechts in den TV-Modus wechseln.

### 🔧 Hardware & Bauanleitung
- ESP32-Firmware (ohne externe Bibliotheken): [`esp32-firmware/ski_board_mpu6050.ino`](esp32-firmware/ski_board_mpu6050.ino)
- Schaltplan & 3 einfache Wohnzimmer-Board-Bauideen: [`esp32-firmware/WIRING_AND_BOARD.md`](esp32-firmware/WIRING_AND_BOARD.md)

---

## 🥃 Buy us a Jagertee / Spendier uns einen Jagertee

If **Ski or Rye** brought a few laughs to your living room or sent someone flying out of the Schlepplift, feel free to treat us to a hot cup of **Kinderpunsch**, **Jagertee**, or a whole **Schirmbar round** right from the in-game tip button!

To wire up your own Ko-fi, Buy Me a Coffee, PayPal.me, or GitHub Sponsors link on your fork, simply paste your URL into [`src/data/donateConfig.ts`](src/data/donateConfig.ts) (`DONATE_CONFIG.url`).

---

## 📄 License
Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for details.
