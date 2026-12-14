/*
 * ============================================================================
 * Ski or Rye – ESP32 + MPU6050 Balance-Board Firmware (USB-Serial)
 * ============================================================================
 *
 * Benötigte Bibliotheken: KEINE externen Libraries! Nur das eingebaute <Wire.h>.
 * Board in Arduino IDE: "ESP32 Dev Module" (Baudrate: 115200)
 *
 * Verdrahtung (ESP32 <-> MPU6050 / GY-521):
 *   ESP32 3V3      -->  MPU6050 VCC
 *   ESP32 GND      -->  MPU6050 GND
 *   ESP32 GPIO 21  -->  MPU6050 SDA
 *   ESP32 GPIO 22  -->  MPU6050 SCL
 *   Optional:
 *   ESP32 GPIO 4   -->  Taster (Start / Nullpunkt) --> GND (interner Pullup aktiv)
 *
 * Serielles Protokoll (115200 Baud, ASCII-Zeilen):
 *   Ausgabe (60 Hz):  D:<roll>,<pitch>,<btn>\n   z.B. "D:-6.42,1.85,0\n"
 *   Befehle vom PC:
 *     ZERO\n  -> setzt aktuelle Board-Lage als neuen Nullpunkt, Antwort: OK:ZERO\n
 *     PING\n  -> Verbindungstest, Antwort: PONG:SKI_OR_RYE\n
 */

#include <Wire.h>
#include <math.h>

// ---------------------------------------------------------------------------
// Hardware-Pins & Konstanten
// ---------------------------------------------------------------------------
static const int PIN_SDA = 21;
static const int PIN_SCL = 22;
static const int PIN_LED = 2;       // Onboard-LED bei den meisten ESP32 DevKits
static const int PIN_BTN = 4;       // Optionaler Taster gegen GND

// MPU6050 Register-Adressen
static const uint8_t REG_PWR_MGMT_1   = 0x6B;
static const uint8_t REG_CONFIG       = 0x1A;
static const uint8_t REG_GYRO_CONFIG  = 0x1B;
static const uint8_t REG_ACCEL_CONFIG = 0x1C;
static const uint8_t REG_ACCEL_XOUT_H = 0x3B;

// Empfindlichkeit bei ±2g und ±250 °/s
static const float ACCEL_SCALE = 16384.0f;
static const float GYRO_SCALE  = 131.0f;

// Komplementärfilter: 96% Gyroskop (reaktionsschnell), 4% Beschleunigungssensor (driftfrei)
static const float COMP_ALPHA = 0.96f;

// Timing-Intervalle (Mikrosekunden)
static const unsigned long FILTER_INTERVAL_US = 10000;  // 100 Hz Filter-Loop
static const unsigned long SEND_INTERVAL_US   = 16667;  // ~60 Hz USB-Ausgabe

// ---------------------------------------------------------------------------
// Zustandsvariablen
// ---------------------------------------------------------------------------
uint8_t mpuAddr = 0x68;
bool mpuReady = false;

// Gyro-Nullpunkt-Bias (beim Start ermittelt)
float gxBias = 0.0f;
float gyBias = 0.0f;
float gzBias = 0.0f;

// Gefilterte Winkel in Grad
float filteredRoll  = 0.0f;
float filteredPitch = 0.0f;

// Software-Nullpunkt (kann per "ZERO" im Spiel neu gesetzt werden)
float rollZero  = 0.0f;
float pitchZero = 0.0f;

// Timing & Serial-Empfangspuffer
unsigned long lastFilterUs = 0;
unsigned long lastSendUs   = 0;
String rxBuffer = "";

// ---------------------------------------------------------------------------
// Hilfsfunktionen für I2C-Zugriff
// ---------------------------------------------------------------------------
bool writeRegister(uint8_t addr, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool probeAddress(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

bool readMpuRaw(int16_t &ax, int16_t &ay, int16_t &az,
                int16_t &gx, int16_t &gy, int16_t &gz) {
  Wire.beginTransmission(mpuAddr);
  Wire.write(REG_ACCEL_XOUT_H);
  if (Wire.endTransmission(false) != 0) {
    return false;
  }

  uint8_t received = Wire.requestFrom((int)mpuAddr, 14, (int)true);
  if (received < 14) {
    return false;
  }

  ax = (int16_t)((Wire.read() << 8) | Wire.read());
  ay = (int16_t)((Wire.read() << 8) | Wire.read());
  az = (int16_t)((Wire.read() << 8) | Wire.read());
  Wire.read(); Wire.read(); // Temperatur-Register überspringen
  gx = (int16_t)((Wire.read() << 8) | Wire.read());
  gy = (int16_t)((Wire.read() << 8) | Wire.read());
  gz = (int16_t)((Wire.read() << 8) | Wire.read());
  return true;
}

bool initMpu6050() {
  // Automatische Suche auf Standardadresse 0x68 oder Alternativadresse 0x69 (AD0=HIGH)
  if (probeAddress(0x68)) {
    mpuAddr = 0x68;
  } else if (probeAddress(0x69)) {
    mpuAddr = 0x69;
  } else {
    return false;
  }

  // MPU6050 aufwecken
  if (!writeRegister(mpuAddr, REG_PWR_MGMT_1, 0x00)) return false;
  delay(50);

  // Digital Low-Pass Filter (DLPF ~44 Hz) aktiviert: filtert Vibrationen beim Draufstehen!
  if (!writeRegister(mpuAddr, REG_CONFIG, 0x03)) return false;

  // Gyro-Messbereich ±250 °/s (131.0 LSB/°/s)
  if (!writeRegister(mpuAddr, REG_GYRO_CONFIG, 0x00)) return false;

  // Beschleunigungsmessbereich ±2g (16384.0 LSB/g)
  if (!writeRegister(mpuAddr, REG_ACCEL_CONFIG, 0x00)) return false;

  delay(50);
  return true;
}

// ---------------------------------------------------------------------------
// Start-Kalibrierung (ca. 1 Sekunde ruhig liegen lassen)
// ---------------------------------------------------------------------------
void calibrateStartup() {
  const int SAMPLES = 100;
  double sumGx = 0, sumGy = 0, sumGz = 0;
  double sumRoll = 0, sumPitch = 0;
  int validCount = 0;

  for (int i = 0; i < SAMPLES; i++) {
    // LED während Kalibrierung schnell blinken lassen
    digitalWrite(PIN_LED, (i % 6) < 3 ? HIGH : LOW);

    int16_t ax, ay, az, gx, gy, gz;
    if (readMpuRaw(ax, ay, az, gx, gy, gz)) {
      float axg = ax / ACCEL_SCALE;
      float ayg = ay / ACCEL_SCALE;
      float azg = az / ACCEL_SCALE;

      float accRoll  = atan2f(ayg, azg) * 180.0f / M_PI;
      float accPitch = atan2f(-axg, sqrtf(ayg * ayg + azg * azg)) * 180.0f / M_PI;

      sumGx += gx / GYRO_SCALE;
      sumGy += gy / GYRO_SCALE;
      sumGz += gz / GYRO_SCALE;
      sumRoll  += accRoll;
      sumPitch += accPitch;
      validCount++;
    }
    delay(10);
  }

  if (validCount > 0) {
    gxBias = (float)(sumGx / validCount);
    gyBias = (float)(sumGy / validCount);
    gzBias = (float)(sumGz / validCount);

    filteredRoll  = (float)(sumRoll / validCount);
    filteredPitch = (float)(sumPitch / validCount);

    rollZero  = filteredRoll;
    pitchZero = filteredPitch;
  }

  // Kalibrierung abgeschlossen -> LED dauerhaft AN
  digitalWrite(PIN_LED, HIGH);
}

// ---------------------------------------------------------------------------
// Eingehende Serial-Kommandos vom Spiel verarbeiten (non-blocking)
// ---------------------------------------------------------------------------
void handleSerialCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      rxBuffer.trim();
      if (rxBuffer == "ZERO") {
        rollZero  = filteredRoll;
        pitchZero = filteredPitch;
        Serial.println("OK:ZERO");
      } else if (rxBuffer == "PING") {
        Serial.println("PONG:SKI_OR_RYE");
      }
      rxBuffer = "";
    } else if (rxBuffer.length() < 64) {
      rxBuffer += c;
    }
  }
}

// ---------------------------------------------------------------------------
// Setup & Hauptschleife
// ---------------------------------------------------------------------------
void setup() {
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BTN, INPUT_PULLUP);
  digitalWrite(PIN_LED, LOW);

  Serial.begin(115200);
  delay(200);

  // Expliziter I2C-Start auf den Standard-ESP32-Pins GPIO 21 (SDA) / 22 (SCL)
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000); // 400 kHz Fast-Mode

  mpuReady = initMpu6050();
  if (!mpuReady) {
    Serial.println("ERR:MPU6050_NOT_FOUND");
  } else {
    calibrateStartup();
    Serial.print("OK:READY:0x");
    Serial.println(mpuAddr, HEX);
  }

  lastFilterUs = micros();
  lastSendUs   = micros();
}

void loop() {
  handleSerialCommands();

  // Falls MPU6050 beim Start nicht gefunden wurde, alle 2 Sekunden erneut suchen
  if (!mpuReady) {
    static unsigned long lastRetryMs = 0;
    if (millis() - lastRetryMs >= 2000) {
      lastRetryMs = millis();
      digitalWrite(PIN_LED, !digitalRead(PIN_LED));
      mpuReady = initMpu6050();
      if (mpuReady) {
        calibrateStartup();
        Serial.print("OK:READY:0x");
        Serial.println(mpuAddr, HEX);
      } else {
        Serial.println("ERR:MPU6050_NOT_FOUND");
      }
    }
    return;
  }

  unsigned long nowUs = micros();

  // 1) 100 Hz Sensorfusion (Komplementärfilter)
  if ((unsigned long)(nowUs - lastFilterUs) >= FILTER_INTERVAL_US) {
    float dt = (nowUs - lastFilterUs) * 1e-6f;
    lastFilterUs = nowUs;
    if (dt <= 0.0f || dt > 0.1f) dt = 0.01f;

    int16_t ax, ay, az, gx, gy, gz;
    if (readMpuRaw(ax, ay, az, gx, gy, gz)) {
      float axg = ax / ACCEL_SCALE;
      float ayg = ay / ACCEL_SCALE;
      float azg = az / ACCEL_SCALE;

      // Korrigierte Winkelgeschwindigkeiten in °/s
      float gxRate = (gx / GYRO_SCALE) - gxBias;
      float gyRate = (gy / GYRO_SCALE) - gyBias;

      // Winkel aus Beschleunigungsvektor
      float accRoll  = atan2f(ayg, azg) * 180.0f / M_PI;
      float accPitch = atan2f(-axg, sqrtf(ayg * ayg + azg * azg)) * 180.0f / M_PI;

      // Komplementärfilter zusammenführen
      filteredRoll  = COMP_ALPHA * (filteredRoll  + gxRate * dt) + (1.0f - COMP_ALPHA) * accRoll;
      filteredPitch = COMP_ALPHA * (filteredPitch + gyRate * dt) + (1.0f - COMP_ALPHA) * accPitch;
    }
  }

  // 2) 60 Hz Datenausgabe über USB-Serial an das Browser-Spiel
  if ((unsigned long)(nowUs - lastSendUs) >= SEND_INTERVAL_US) {
    lastSendUs = nowUs;

    float rollOut  = filteredRoll  - rollZero;
    float pitchOut = filteredPitch - pitchZero;
    int btnState   = (digitalRead(PIN_BTN) == LOW) ? 1 : 0;

    Serial.print("D:");
    Serial.print(rollOut, 2);
    Serial.print(',');
    Serial.print(pitchOut, 2);
    Serial.print(',');
    Serial.println(btnState);
  }
}
