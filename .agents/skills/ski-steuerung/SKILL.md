---
name: ski-steuerung
description: >-
  Wissensspeicher und Tuning-Referenz für die Spielsteuerung, Carving-Fahrphysik,
  progressive Tastatureingabe, ESP32/MPU6050 3-Achsen-Gyroskop Balance-Board und
  Pisten-/Tor-Rhythmik in Ski or Rye. Immer lesen, bevor Steuerung, Kurvenverhalten,
  Kameraführung in Kurven, Pistenbreiten oder neue Disziplinen (z. B. Super-G) geändert werden.
---

# Ski or Rye – Wissen über Spielsteuerung & Carving-Physik

Dieses Dokument speichert alle erprobten Erkenntnisse und Design-Regeln unserer Spielsteuerung, damit zukünftige Anpassungen (z. B. Feintuning, Balance-Board-Tests, Super-G-Pisten) niemals bereits gelöste Physik-Fallen wieder einführen.

## 1. Zentrale Dateien
- `src/input/BoardController.ts` — Eingabe-Sampling (idempotent pro Render-Frame über `performance.now()`), Tastatur-Progressionskurve (`activeKeySteer` vs. `smoothedKeySteer`), ESP32/MPU6050 EMA-Filter, Deadzone & Kennlinie.
- `src/scene/SkiEngine.ts` — Carving-Richtungsphysik (`heading`, `carveLean`, `lateralVel`), Pistenkrümmungs-Kopplung (`pisteYaw`), Tor-Außenseiten-Erkennung.
- `src/scene/TerrainMath.ts` — Pisten-Halbbreite (`getHalfWidth`), Torfahnen-Positionierung (`side: -1 | 1`) und C1-Hermite-`Ideallinie` (`getIdealLineLateral`).
- `src/data/worlds.ts` — `baseWidth`, `gateCount`, `grade`, `baseTopSpeedKmh`.

---

## 2. Goldene Gesetze der Carving-Steuerung (Unbedingt einhalten!)

### Gesetz A: Trennung von Drehimpuls (`carveDrive`) und Körper-Aufrichten (`steer` / `carveLean`)
- **Problem (Falle 1 – „Gummiband zurück in Geradeausfahrt“):**
  Wenn `heading` als Zielwinkel `targetHeading = steer * maxAngle` berechnet wird, zieht das weiche Abklingen von `steer -> 0` beim Loslassen der Taste den Skifahrer sofort wieder auf `0°` (Geradeausfahrt) zurück. Das fühlt sich völlig unnatürlich an.
- **Lösung:**
  - `InputSnapshot.carveDrive` liefert den **aktiven Aufkant-Impuls**:
    - **Tastatur (Klothoiden-Progression):** Startet ganz sanft bei `0.10` (feiner Kantenansatz ohne ruckartiges Abbiegen!) und erreicht erst nach **`1.75 s` kontinuierlichem Halten** über eine flache Ease-In-Kurve (`0.10 + 0.90 * u^1.45`) den vollen Einschlag (`1.0`). Beim Loslassen **sofort `0`**.
    - **ESP32 3-Achsen-Gyroskop:** Proportional zum Neigungswinkel (`|x|^1.32` außerhalb der Deadzone — weite Bögen bei leichter Neigung, enge Radien erst bei starkem Aufkanten), in neutraler Standposition `0`.
  - `InputSnapshot.steer` & `SkiEngine.carveLean` steuern das **weiche optische Aufkanten & Aufrichten** von Körper, Skiern, Schneespray und HUD-Balken (`releaseAlpha ~ 7.5/s`).
  - In `SkiEngine.updateRace` gilt:
    - Solange `|carveDrive| > 0.015`: `this.heading += carveDrive * baseTurnRate * modifier * turnGrip * dt`.
    - Sobald `|carveDrive| <= 0.015` (aufgerichtet auf flachen Skiern): **`this.heading` bleibt stabil erhalten** (`this.heading *= Math.exp(-0.035 * dt)` — nur minimalster natürlicher Hangabtrieb, kein Zurückschnappen!).

### Gesetz B: Keine Dreifach-Integrator-Verzögerung („Supertanker-Effekt“)
- **Problem (Falle 2 – „Schwammiges Nachlaufen & zu spätes Gegenlenken“):**
  Wenn Tastendruck langsam auf `steer` integriert, `steer` nach dem Loslassen noch 0,4 s weiter `heading` dreht und beim Gegenlenken erst langsam durch Null laufen muss, entsteht 270° Phasenverzug — man kommt in keinen Tor-zu-Tor-Rhythmus.
- **Lösung:**
  1. **Frame-Idempotenz in `BoardController.sample()`:** Da sowohl `SkiEngine` als auch `UIManager` pro Frame `sample()` aufrufen, cached `BoardController` den Snapshot für `< 2 ms` und misst das echte `dt` über `performance.now()`.
  2. **Sanfter Klothoiden-Gradient statt schnellem Voll-Abbiegen (Falle 3 – „Abbiegen nach wenigen 100 ms“):**
     Ein hoher Startwert (`> 0.2`) oder steiler linearer Aufbau führt dazu, dass der Skifahrer schon nach 300–400 ms voll abbiegt. Stattdessen gilt:
     - `initialBite = 0.10`, `fullTightnessSec = 1.75`, `progressiveMag = 0.10 + 0.90 * (holdTimer / 1.75)^1.45`
     - Ruhige Basis-Drehrate `baseTurnRate = 1.18 * tier.steerResp` (`rad/s`), sodass kurze Tastendrücke weite Gleitbögen erzeugen und sich die Kurve erst bei langem Halten allmählich zuzieht.
  3. **Athletischer Kanten-Rebound beim Gegenlenken (`counterTurn`):**
     Wenn `sign(carveDrive) !== sign(heading)`, unterstützt `modifier = 1.0 + 0.48 * (|heading| / maxHeading)` das geschmeidige Umlegen über die Falllinie in den Gegenschwung. In derselben Richtung rundet `modifier = max(0.08, 1 - (|heading| / maxHeading)^2.2)` bei `maxHeading = 0.74 rad` (~42,5°) weich ab.

### Gesetz C: Kopplung an die Pistenkrümmung (`pisteYaw`)
- Weil `worldX = centerX(dist) + lateralX` gilt, folgt das Koordinatensystem der Pistenmittellinie.
- Ski-Rotation (`yaw`), Schneespuren (`SkiTrackRibbon`) und Verfolgerkamera (`targetCamYaw`) müssen zwingend `pisteSlopeX = terrain.getCenterDerivative(dist)` (`pisteYaw = -atan(pisteSlopeX)`) einbeziehen, damit Skier, Spur im Schnee und Kamera exakt in die wahre 3D-Bewegungsrichtung zeigen.

---

## 3. Abstimmung von Pistenbreite, Torfahnen & Kurvenbewegung

- **Breite Carving-Pisten:**
  - `baseWidth` (= Halbwertsbreite `hw`) liegt bei **19 m bis 26 m** (also **38 m bis 52 m Gesamtbreite**).
- **Tor-Aufbau & Große Bögen (Riesenslalom / Carving-Slalom):**
  - Ein Tor ist **eine gespannte Fahne zwischen zwei Kippstangen** (`width ≈ 0.98 m`, ca. Skifahrer-Breite).
  - Tore stehen sowohl **quer weit auseinander** (`latMag ≈ ±8.2 .. ±15.2 m`, also **18–30 m Querabstand** von Tor zu Tor!) als auch **längs weit auseinander** (`~110–125 m` Längsabstand bzw. **ca. 4,5–6,5 Sekunden pro großem Carving-Bogen**), damit man nicht durch die Mitte schummeln kann, sondern echte große Bögen fahren muss!
  - **Regel:** Rechtes Tor **rechts außen** umfahren (`lateralX >= outerPole - forgive`), linkes Tor **links außen** umfahren (`lateralX <= outerPole + forgive`). Innen vorbeifahren = Tor fehlerhaft (`-15 Pkt.` Strafabzug).
  - **Ideallinie:** Führt in weichen C1-Hermite-S-Kurven jeweils `~1.05 m` außen um die Außenstange jedes Tors und wird komplett von Hindernissen freigehalten.
- **Ausblick Super-G:**
  - Keine engen Slalom-Pflichtpunkte bzw. sehr weite/keine Tore, höheres Grundtempo (`baseTopSpeedKmh`), weite Pistenradien — Fokus auf perfekte Linienwahl, Hocke (`pitch > 0`) vs. Anbremsen vor Klippen-Kurven und minimale Laufzeit ins Ziel.
