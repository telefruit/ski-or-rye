# Ski or Rye – Hardware-Aufbau: ESP32 + MPU6050 Balance-Board

Diese Anleitung erklärt die Verdrahtung, das Flashen des ESP32 sowie drei erprobte, kinderleichte Ideen für das Holz-Board unterm Weihnachtsbaum.

---

## 1. Schaltplan (ESP32 <-> MPU6050 / GY-521)

Der MPU6050 arbeitet mit 3,3 V Logik und passt direkt an den ESP32 — ohne zusätzliche Widerstände oder Pegelwandler.

```text
   ESP32 DevKit                    MPU6050 (GY-521)
  +--------------+                +----------------+
  |          3V3 |--------------->| VCC            |
  |          GND |--------------->| GND            |
  |      GPIO 21 |--------------->| SDA            |
  |      GPIO 22 |--------------->| SCL            |
  +--------------+                +----------------+
         |
         | (Optionaler Start-/Nullpunkt-Taster)
         +-- GPIO 4 ---> [ Taster ] ---> GND
```

**Hinweise:**
* Falls auf dem GY-521-Modul ein Pin `AD0` herausgeführt ist: offen lassen (oder an `GND` für Adresse `0x68`). Die Firmware erkennt `0x68` und `0x69` automatisch.
* Der MPU6050 sollte flach und möglichst **mittig unter dem Brett** befestigt werden (Heißkleber, doppelseitiges Montageband oder 2 kleine Schräubchen mit Abstandshaltern).
* **Welche Richtung ist vorne?** Egal! Im Spiel unter *„Board kalibrieren“* gibt es sowohl **„Links/Rechts umkehren“** als auch **„Achsen tauschen (Roll ↔ Pitch)“** — du kannst den Sensor also so herum aufkleben, wie das Kabel am saubersten liegt.

---

## 2. Firmware auf den ESP32 flashen (Arduino IDE)

1. Datei `esp32-firmware/ski_board_mpu6050.ino` in der **Arduino IDE** öffnen.
2. **Keine** externen Libraries nötig — es wird ausschließlich `<Wire.h>` verwendet.
3. Unter *Werkzeuge → Board* das passende Board wählen (meist **ESP32 Dev Module**).
4. Unter *Werkzeuge → Port* den USB-Port des ESP32 wählen.
5. **Hochladen** klicken.
6. Danach zum kurzen Test den *Seriellen Monitor* öffnen (`115200 Baud`):
   - Beim Start blinkt die blaue ESP32-LED ~1 Sekunde lang (Ruhe-Kalibrierung).
   - Danach leuchtet sie dauerhaft und es erscheinen Zeilen wie:
     ```text
     OK:READY:0x68
     D:-0.12,0.04,0
     D:-4.85,0.22,0
     ```
   - **Wichtig:** Den Seriellen Monitor der Arduino IDE wieder **schließen**, bevor du im Browser auf *„ESP32 verbinden“* klickst (ein USB-COM-Port kann immer nur von einem Programm gleichzeitig geöffnet sein).

---

## 3. Drei einfache, wohnzimmertaugliche Board-Ideen

Das Spiel benötigt typischerweise nur **±10° bis ±15° Neigung**. Weniger Kippwinkel fühlt sich beim Stehen kontrollierter und sicherer an — besonders für Kinder und Großeltern!

### Variante A: Die sichere Wipp-Kufe (Ideal für Familien & Kids – nur Links/Rechts)
* **Brett:** Multiplex-Platte oder stabiles Schneidebrett/Regalbrett (ca. `60 × 30 cm`, mind. `15–18 mm` stark).
* **Unterbau:** Mittig längs eine halbrunde Holzleiste (z. B. Rundstab Ø 25–35 mm halbiert oder abgerundete Dachlatte) anschrauben/leimen.
* **Anschlag (sehr wichtig!):** Links und rechts außen unter die Brettkanten **Gummitürstopper oder dicke Filz-/Schaumstoffklötze** kleben, sodass das Brett bei ca. **12–14° Neigung** weich auf dem Boden aufliegt. So kann niemand umknicken!
* **Tipp:** Im Spiel dann optional *„Vor/Zurück (Hocke/Bremsen)“* deaktivieren, damit man sich ganz auf das Carving konzentrieren kann.

### Variante B: Halber Schaumstoff- oder Tennisball-Puffer (2-Achsen: Lenken + Hocke/Bremsen)
* **Brett:** Wie oben (`60 × 35 cm`).
* **Unterbau:** Mittig unter das Brett einen halbierten harten Gummiball, einen Türpuffer-Dom oder einen großen Möbelgleiter setzen.
* **Rundum-Sicherung:** An allen 4 Ecken/Kanten weiche EVA-Schaumstoffkeile (z. B. aus alten Puzzlematten oder Rohrisolierung) als sanfte Neigungsbegrenzung auf ±12° anbringen.
* **Vorteil:** Jetzt funktioniert auch Vorbeugen (Schuss-Hocke!) und Zurücklehnen (Schneepflug-Bremsen!).

### Variante C: Altes Skateboard-Deck auf Querrolle / Gummifüßen
* Ein altes Skateboard (ohne Rollen/Achsen!) hat schon Grip-Tape und genau die richtige Breite.
* Auf ein Stück Schwimmnudel mit hartem Kern, ein PVC-Rohr mit Antirutsch-Matte oder zwei flache Türstopper-Keile legen.

---

## 4. Sicherheit & Praxis-Tipps fürs Wohnzimmer

1. **Antirutsch-Unterlage:** Immer eine Yoga-Matte, einen Teppich oder eine Antirutsch-Unterlage unter das Board legen, damit nichts auf Parkett oder Fliesen wegrutscht (und der Boden geschützt bleibt).
2. **„Skistock“-Hilfe für Kids & Einsteiger:** Einen stabilen Stuhl mit der Lehne zum Board direkt davor stellen — kleine Kinder können sich leicht abstützen und trotzdem voll mitfahren.
3. **Kabel-Zugentlastung:** Das USB-Kabel mit einem kleinen Kabelbinder oder Klebeband unter dem Brett fixieren, bevor es Richtung Laptop läuft, damit niemand am ESP32-Stecker zieht.
4. **Steuerungs-Tipp:** Wenn jemand nicht aufs Board steigen möchte, funktionieren im selben Rennen jederzeit die **Pfeiltasten / WASD** parallel!
