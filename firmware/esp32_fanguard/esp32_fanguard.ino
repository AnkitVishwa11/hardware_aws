/*
 * ============================================================================
 * FanGuard ESP32 firmware v2.0.0  -  DHT11 + MQ gas + MPU6050 -> AWS dashboard
 * ============================================================================
 * Board:      ESP32 Dev Module (Arduino-ESP32 core 2.x or 3.x)
 * Libraries:  "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor"
 *
 * Wiring (same as the tested bench sketch):
 *   DHT11   DATA -> GPIO 4
 *   MQ      AO   -> GPIO 34 (ADC1, input-only; ADC2 pins stop working with Wi-Fi on)
 *           DO   -> GPIO 27
 *   MPU6050 SDA  -> GPIO 25, SCL -> GPIO 26, AD0 -> GND (address 0x68)
 *
 * What it does:
 *   - Samples the MPU6050 at 100 Hz (accel + gyro) into a ring buffer
 *   - Every SEND_INTERVAL_MS it computes, over all samples since the last send:
 *       mean accel / gyro, and gravity-removed vibration RMS + peak (m/s^2)
 *   - Reads DHT11 every 2 s and the MQ analog (averaged) + digital outputs
 *   - POSTs one JSON packet to the FanGuard API with the X-API-Key header
 *   - The server stamps the time, learns the healthy baseline and classifies
 *     NORMAL / WATCH / ABNORMAL, so no NTP or on-device calibration is needed
 *
 * A sensor that cannot be read is sent as "ok": false with null values;
 * the dashboard never shows made-up numbers.
 *
 * v2.1 adds (all optional, the JSON contract only gains new blocks):
 *   - On-device FAIL-SAFE: severe vibration for 2 windows cuts the motor relay,
 *     sounds the buzzer and latches until the reset button is pressed. It runs
 *     without Wi-Fi, using the baseline last synced from the server (kept in flash).
 *   - SELF-TEST: hold the button 2 s, type TEST in Serial Monitor, or press
 *     "Run self-test" on the dashboard. It trips the real relay / buzzer / alert
 *     path; sensor readings are never altered and the trip is labelled SELF_TEST.
 *   - Optional RPM (IR / Hall pulse sensor) and INA219 motor current + power.
 *
 * Extra wiring (only for the parts you use):
 *   Relay module IN -> GPIO 23 (motor supply through the relay's NO contact)
 *   Buzzer (active) -> GPIO 19, red LED (+220 ohm) -> GPIO 18
 *   Push button     -> GPIO 13 to GND (internal pull-up)
 *   RPM sensor OUT  -> GPIO 32         INA219 SDA/SCL -> GPIO 25/26 (shared bus)
 * ============================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <DHT.h>
#include <Preferences.h>

// =============================== CONFIG ====================================
const char* WIFI_SSID        = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD    = "YOUR_WIFI_PASSWORD";

const char* API_URL          = "http://3.110.44.14/api/v1/telemetry";
const char* API_KEY          = "fanguard-device-key-2026";   // must match DEVICE_API_KEY on the server
const char* DEVICE_ID        = "fanguard-001";               // the dashboard shows fanguard-001
const char* FIRMWARE_VERSION = "fanguard-esp32-2.1.0";

const unsigned long SEND_INTERVAL_MS = 2000;   // one packet (= one analysis window) every 2 s
const bool MQ_DO_ACTIVE_LOW = true;            // Flying-Fish MQ modules pull DO LOW when gas exceeds the pot threshold
const bool PRINT_JSON = false;                 // true = also print every JSON payload to Serial

// ---- On-device fail-safe (works without Wi-Fi) ----
const bool  ENABLE_FAILSAFE        = true;     // false = no relay / buzzer / button wired
const bool  RELAY_ACTIVE_LOW       = true;     // most blue 5 V relay modules switch ON when IN is LOW; set false if yours is HIGH-trigger
const float FAILSAFE_MULTIPLIER    = 3.0f;     // trip when RMS >= 3 x the healthy baseline ...
const int   FAILSAFE_TRIP_WINDOWS  = 2;        // ... for 2 consecutive windows (4 s)
const float FAILSAFE_ABS_RMS_MS2   = 3.0f;     // also trip above this absolute RMS (works even before a baseline exists)
const unsigned long BUZZER_SECONDS = 20;       // beep this long after a trip (LED keeps blinking until reset)

// ---- Optional fan sensors: set true only for parts that are wired ----
const bool  ENABLE_RPM_SENSOR      = false;    // IR obstacle / Hall sensor pulse output on GPIO 32
const int   RPM_PULSES_PER_REV     = 1;        // 1 magnet or 1 reflective strip; = number of blades if the IR sensor sees each blade
const bool  ENABLE_INA219          = false;    // INA219 on the I2C bus (0x40) in series with the motor supply
const float INA219_SHUNT_OHMS      = 0.1f;     // "R100" shunt on common INA219 modules
// ===========================================================================

// ---------------- Pin Definitions ----------------
#define DHT_PIN       4
#define DHT_TYPE      DHT11

#define MQ_AO_PIN     34     // Analog output (ADC1 input-only pin)
#define MQ_DO_PIN     27     // Digital output

#define MPU_SDA_PIN   25     // Working I2C SDA
#define MPU_SCL_PIN   26     // Working I2C SCL
#define MPU_ADDR      0x68

#define RELAY_PIN     23     // relay IN: switches the fan motor supply
#define BUZZER_PIN    19     // active buzzer, HIGH = on
#define LED_PIN       18     // red alarm LED, HIGH = on
#define BUTTON_PIN    13     // button to GND: press = reset after a trip, hold 2 s = self-test
#define RPM_PIN       32     // optional IR / Hall pulse sensor
#define INA219_ADDR   0x40

// ---------------- MPU6050 Registers ----------------
#define REG_SMPLRT_DIV    0x19
#define REG_CONFIG        0x1A
#define REG_GYRO_CONFIG   0x1B
#define REG_ACCEL_CONFIG  0x1C
#define REG_ACCEL_XOUT_H  0x3B
#define REG_PWR_MGMT_1    0x6B

// ---------------- Sampling / timing ----------------
const float         G_TO_MS2            = 9.80665f;
const int           SAMPLE_RATE_HZ      = 100;
const unsigned long SAMPLE_PERIOD_MS    = 1000 / SAMPLE_RATE_HZ;
const int           BUF_SIZE            = 256;     // > 2 s of samples at 100 Hz
const int           MIN_WINDOW_SAMPLES  = 20;      // fewer than this -> vibration reported as unavailable
const unsigned long DHT_INTERVAL_MS     = 2000;    // DHT11 cannot be read faster than every ~1-2 s
const unsigned long DHT_MAX_AGE_MS      = 10000;   // older last-good reading -> reported as failed
const unsigned long MPU_RETRY_MS        = 5000;
const unsigned long WIFI_RETRY_MS       = 20000;   // a WPA2 join + DHCP can take several seconds
const int           MQ_ADC_MAX          = 4095;    // ESP32 12-bit ADC

DHT dht(DHT_PIN, DHT_TYPE);
WiFiClient wifiClient;

// Types are declared before any function so the Arduino IDE's auto-generated prototypes can see them
struct ImuSample { float ax, ay, az, gx, gy, gz; };   // accel in m/s^2, gyro in deg/s

struct WindowStats {
  int   n;
  float ax, ay, az;       // mean acceleration (includes gravity), m/s^2
  float gx, gy, gz;       // mean angular rate, deg/s
  float rms, peak;        // gravity-removed dynamic acceleration, m/s^2
};
ImuSample imuBuf[BUF_SIZE];
int  bufHead = 0;          // next write position
int  windowCount = 0;      // samples collected since the last send (capped at BUF_SIZE)
float lastDieTempC = NAN;
bool mpuOk = false;
int  mpuConsecutiveErrors = 0;

float latestTempC = NAN;
float latestHumidity = NAN;
unsigned long lastDhtReadMs = 0;
unsigned long lastDhtGoodMs = 0;

unsigned long lastSampleMs = 0;
unsigned long lastSendMs = 0;
unsigned long lastMpuRetryMs = 0;
unsigned long lastWifiRetryMs = 0;
unsigned long sequenceCounter = 0;

// Fail-safe state
Preferences prefs;
bool  fsTripped = false;
const char* fsReason = nullptr;     // "SEVERE_VIBRATION" | "ABS_VIBRATION" | "SELF_TEST"
int   fsConsecutive = 0;
unsigned long fsTripCount = 0;
unsigned long fsTripMs = 0;
float fsBaseline = NAN;             // healthy RMS synced from the server, kept in flash for offline use
unsigned long btnDownMs = 0;
bool  btnWasDown = false;
bool  btnLongFired = false;

// Optional fan sensors (NaN = not wired / not readable -> sent as null)
volatile uint32_t rpmPulses = 0;
volatile uint32_t rpmLastPulseUs = 0;
portMUX_TYPE rpmMux = portMUX_INITIALIZER_UNLOCKED;
unsigned long rpmWindowStartMs = 0;
float fanRpm = NAN, fanCurrentA = NAN, fanBusV = NAN, fanPowerW = NAN;

// ============================ MPU6050 ======================================
bool writeMpuReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission(true) == 0;
}

bool readMpuData(float &ax_g, float &ay_g, float &az_g,
                 float &gx_dps, float &gy_dps, float &gz_dps,
                 float &mpuTempC) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(REG_ACCEL_XOUT_H);
  if (Wire.endTransmission(false) != 0) {
    return false;
  }

  size_t count = Wire.requestFrom((uint8_t)MPU_ADDR, (uint8_t)14, (uint8_t)true);
  if (count < 14) {
    return false;
  }

  int16_t rawAx = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawAy = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawAz = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawTemp = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawGx = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawGy = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawGz = (int16_t)((Wire.read() << 8) | Wire.read());

  ax_g = rawAx / 16384.0f;   // +-2 g range
  ay_g = rawAy / 16384.0f;
  az_g = rawAz / 16384.0f;

  mpuTempC = (rawTemp / 340.0f) + 36.53f;

  gx_dps = rawGx / 131.0f;   // +-250 deg/s range
  gy_dps = rawGy / 131.0f;
  gz_dps = rawGz / 131.0f;

  return true;
}

bool initMpu() {
  bool ok = writeMpuReg(REG_PWR_MGMT_1, 0x01);   // wake up, clock = PLL (X gyro)
  delay(100);
  ok = ok && writeMpuReg(REG_SMPLRT_DIV, 9);      // 1 kHz / (1 + 9) = 100 Hz output rate
  ok = ok && writeMpuReg(REG_CONFIG, 0x03);       // digital low-pass ~44 Hz (anti-alias for 100 Hz sampling)
  ok = ok && writeMpuReg(REG_GYRO_CONFIG, 0x00);  // +-250 deg/s  -> 131 LSB per deg/s
  ok = ok && writeMpuReg(REG_ACCEL_CONFIG, 0x00); // +-2 g        -> 16384 LSB per g
  if (!ok) return false;

  float ax, ay, az, gx, gy, gz, t;
  return readMpuData(ax, ay, az, gx, gy, gz, t);
}

void sampleImu() {
  float ax, ay, az, gx, gy, gz, t;
  if (readMpuData(ax, ay, az, gx, gy, gz, t)) {
    imuBuf[bufHead] = { ax * G_TO_MS2, ay * G_TO_MS2, az * G_TO_MS2, gx, gy, gz };
    bufHead = (bufHead + 1) % BUF_SIZE;
    if (windowCount < BUF_SIZE) windowCount++;
    lastDieTempC = t;
    mpuConsecutiveErrors = 0;
  } else if (++mpuConsecutiveErrors >= 20) {     // ~0.2 s of failed reads
    mpuOk = false;
    Serial.println("MPU6050 -> lost on GPIO 25/26, retrying every 5 s");
  }
}

// Statistics over every sample collected since the last send
bool computeWindow(WindowStats &w) {
  int n = windowCount;
  if (!mpuOk || n < MIN_WINDOW_SAMPLES) return false;

  int start = (bufHead - n + BUF_SIZE) % BUF_SIZE;
  float sx = 0, sy = 0, sz = 0, sgx = 0, sgy = 0, sgz = 0;
  for (int i = 0; i < n; i++) {
    const ImuSample &s = imuBuf[(start + i) % BUF_SIZE];
    sx += s.ax;  sy += s.ay;  sz += s.az;
    sgx += s.gx; sgy += s.gy; sgz += s.gz;
  }
  w.n = n;
  w.ax = sx / n;  w.ay = sy / n;  w.az = sz / n;
  w.gx = sgx / n; w.gy = sgy / n; w.gz = sgz / n;

  // Subtract the mean vector (gravity + mounting tilt) -> pure vibration
  float sumSq = 0, peakSq = 0;
  for (int i = 0; i < n; i++) {
    const ImuSample &s = imuBuf[(start + i) % BUF_SIZE];
    float dx = s.ax - w.ax, dy = s.ay - w.ay, dz = s.az - w.az;
    float magSq = dx * dx + dy * dy + dz * dz;
    sumSq += magSq;
    if (magSq > peakSq) peakSq = magSq;
  }
  w.rms = sqrtf(sumSq / n);
  w.peak = sqrtf(peakSq);
  return true;
}

// ============================ DHT11 / MQ ===================================
void updateDht(unsigned long now) {
  if (now - lastDhtReadMs < DHT_INTERVAL_MS && lastDhtReadMs != 0) return;
  lastDhtReadMs = now;
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  if (!isnan(h) && !isnan(t)) {
    latestHumidity = h;
    latestTempC = t;
    lastDhtGoodMs = now;
  }
}

bool dhtFresh(unsigned long now) {
  return lastDhtGoodMs != 0 && (now - lastDhtGoodMs) <= DHT_MAX_AGE_MS;
}

int readMqAnalogAveraged() {
  long sum = 0;
  for (int i = 0; i < 16; i++) sum += analogRead(MQ_AO_PIN);
  return (int)(sum / 16);
}

// ============================ Wi-Fi ========================================
bool wifiWasConnected = false;

const char* wifiStatusText(wl_status_t s) {
  switch (s) {
    case WL_CONNECTED:      return "connected";
    case WL_NO_SSID_AVAIL:  return "network not found - ESP32 only sees 2.4 GHz networks";
    case WL_CONNECT_FAILED: return "connection failed - check the password";
    case WL_CONNECTION_LOST:return "connection lost";
    case WL_DISCONNECTED:   return "disconnected";
    case WL_IDLE_STATUS:    return "still connecting";
    default:                return "unknown";
  }
}

// Prints the networks the ESP32 can actually see (it has a 2.4 GHz-only radio)
void listVisibleNetworks() {
  Serial.println("Wi-Fi -> scanning: networks this ESP32 can see (2.4 GHz only):");
  int n = WiFi.scanNetworks();
  bool found = false;
  for (int i = 0; i < n; i++) {
    Serial.printf("   %-32s %4d dBm  channel %d\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i), WiFi.channel(i));
    if (WiFi.SSID(i) == WIFI_SSID) found = true;
  }
  if (n <= 0) Serial.println("   (none found)");
  if (!found) {
    Serial.printf("Wi-Fi -> \"%s\" is NOT in this list. If it is a 5 GHz network, set WIFI_SSID to your router's 2.4 GHz name.\n", WIFI_SSID);
  } else {
    Serial.printf("Wi-Fi -> \"%s\" is visible, so the band is fine: check the password.\n", WIFI_SSID);
  }
  WiFi.scanDelete();
}

void connectWifi(unsigned long timeoutMs) {
  Serial.printf("Wi-Fi -> connecting to \"%s\"", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < timeoutMs) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    wifiWasConnected = true;
    Serial.printf("\nWi-Fi -> connected, IP %s, RSSI %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    Serial.printf("\nWi-Fi -> not connected (%s)\n", wifiStatusText(WiFi.status()));
    WiFi.disconnect();
    listVisibleNetworks();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    Serial.println("Wi-Fi -> will keep retrying in the background");
  }
  lastWifiRetryMs = millis();
}

void maintainWifi(unsigned long now) {
  wl_status_t st = WiFi.status();
  if (st == WL_CONNECTED) {
    if (!wifiWasConnected) {
      wifiWasConnected = true;
      Serial.printf("Wi-Fi -> connected, IP %s, RSSI %d dBm\n",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI());
    }
    return;
  }
  if (wifiWasConnected) {
    wifiWasConnected = false;
    lastWifiRetryMs = now;   // give the driver's own auto-reconnect a chance first
    Serial.println("Wi-Fi -> connection lost, reconnecting...");
    return;
  }
  // Restart the attempt only occasionally: restarting too often aborts a connection in progress
  if (now - lastWifiRetryMs < WIFI_RETRY_MS) return;
  lastWifiRetryMs = now;
  Serial.printf("Wi-Fi -> still not connected (%s), retrying...\n", wifiStatusText(st));
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

// ============================ Fail-safe ====================================
void setMotor(bool on) {
  if (!ENABLE_FAILSAFE) return;
  bool high = RELAY_ACTIVE_LOW ? !on : on;
  digitalWrite(RELAY_PIN, high ? HIGH : LOW);
}

bool motorOn() { return !ENABLE_FAILSAFE || !fsTripped; }

const char* failsafeState() {
  if (!ENABLE_FAILSAFE) return "DISABLED";
  if (fsTripped) return "TRIPPED";
  if (isnan(fsBaseline)) return "LEARNING";   // absolute limit only until a baseline is known
  return "ARMED";
}

void tripFailsafe(const char* reason) {
  if (!ENABLE_FAILSAFE || fsTripped) return;
  fsTripped = true;
  fsReason = reason;
  fsTripCount++;
  fsTripMs = millis();
  setMotor(false);
  Serial.printf("!!! FAIL-SAFE TRIPPED (%s): motor power cut. Inspect the fan, then press the reset button.\n", reason);
}

void resetFailsafe() {
  fsTripped = false;
  fsReason = nullptr;
  fsConsecutive = 0;
  digitalWrite(BUZZER_PIN, LOW);
  digitalWrite(LED_PIN, LOW);
  setMotor(true);
  Serial.println("Fail-safe -> reset by button, motor power restored");
}

// Self-test exercises the real trip path (relay, buzzer, LED, alert); sensor data is not touched
void runSelfTest(const char* source) {
  if (!ENABLE_FAILSAFE || fsTripped) return;
  Serial.printf("Fail-safe -> SELF-TEST requested from %s\n", source);
  tripFailsafe("SELF_TEST");
}

// Called once per window: severe vibration must persist for FAILSAFE_TRIP_WINDOWS windows
void evaluateFailsafe(bool imuValid, const WindowStats &w) {
  if (!ENABLE_FAILSAFE || fsTripped || !imuValid) return;
  bool overAbs = w.rms >= FAILSAFE_ABS_RMS_MS2;
  bool overRel = !isnan(fsBaseline) && w.rms >= FAILSAFE_MULTIPLIER * fsBaseline;
  fsConsecutive = (overAbs || overRel) ? fsConsecutive + 1 : 0;
  if (fsConsecutive >= FAILSAFE_TRIP_WINDOWS) {
    tripFailsafe(overAbs ? "ABS_VIBRATION" : "SEVERE_VIBRATION");
  }
}

// Short press = reset after a trip; hold 2 s while running = self-test
void handleButton(unsigned long now) {
  if (!ENABLE_FAILSAFE) return;
  bool down = digitalRead(BUTTON_PIN) == LOW;
  if (down && !btnWasDown) { btnDownMs = now; btnLongFired = false; }
  if (down && !btnLongFired && !fsTripped && now - btnDownMs >= 2000) {
    btnLongFired = true;
    runSelfTest("button");
  }
  if (!down && btnWasDown && !btnLongFired && now - btnDownMs >= 50 && fsTripped) {
    resetFailsafe();
  }
  btnWasDown = down;
}

void updateAlarmOutputs(unsigned long now) {
  if (!ENABLE_FAILSAFE || !fsTripped) return;
  unsigned long since = now - fsTripMs;
  bool beep = since < BUZZER_SECONDS * 1000UL && (since / 300) % 2 == 0;
  digitalWrite(BUZZER_PIN, beep ? HIGH : LOW);
  digitalWrite(LED_PIN, (since / 500) % 2 == 0 ? HIGH : LOW);   // blinks until reset
}

// The server's learned baseline comes back in every response; keep it in flash for offline trips
void syncBaselineFromServer(const String &resp) {
  String b = responseField(resp, "baseline_rms_ms2");
  if (b == "?") return;                        // field absent: keep what we have
  float v = (b == "null") ? NAN : b.toFloat();
  if (isnan(v) || v <= 0) {
    if (!isnan(fsBaseline)) {                  // server is re-learning: fall back to the absolute limit
      fsBaseline = NAN;
      prefs.remove("fs_base");
    }
    return;
  }
  if (isnan(fsBaseline) || fabsf(v - fsBaseline) > 0.005f * fsBaseline) {
    fsBaseline = v;
    prefs.putFloat("fs_base", v);
    Serial.printf("Fail-safe -> baseline synced from server: %.4f m/s2 (trip at %.4f)\n", v, v * FAILSAFE_MULTIPLIER);
  }
}

void handleSerialCommands() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toUpperCase();
  if (cmd == "TEST") runSelfTest("serial");
}

// ============================ Fan sensors (optional) =======================
void IRAM_ATTR onRpmPulse() {
  uint32_t nowUs = micros();
  portENTER_CRITICAL_ISR(&rpmMux);
  if (nowUs - rpmLastPulseUs >= 2000) {       // ignore bounce faster than 30,000 pulses/min
    rpmPulses++;
    rpmLastPulseUs = nowUs;
  }
  portEXIT_CRITICAL_ISR(&rpmMux);
}

void updateRpm(unsigned long now) {
  if (!ENABLE_RPM_SENSOR) return;
  portENTER_CRITICAL(&rpmMux);
  uint32_t pulses = rpmPulses;
  rpmPulses = 0;
  portEXIT_CRITICAL(&rpmMux);
  unsigned long elapsed = now - rpmWindowStartMs;
  rpmWindowStartMs = now;
  fanRpm = elapsed > 0 ? (pulses * 60000.0f) / (elapsed * (float)RPM_PULSES_PER_REV) : NAN;
}

bool readI2cReg16(uint8_t addr, uint8_t reg, int16_t &out) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(true) != 0) return false;
  if (Wire.requestFrom(addr, (uint8_t)2, (uint8_t)true) < 2) return false;
  out = (int16_t)((Wire.read() << 8) | Wire.read());
  return true;
}

// INA219 at its power-on defaults (32 V, +-320 mV shunt range): no library needed
void updateIna219() {
  if (!ENABLE_INA219) return;
  float sumI = 0, sumV = 0;
  int ok = 0;
  for (int i = 0; i < 4; i++) {
    int16_t shunt, bus;
    if (readI2cReg16(INA219_ADDR, 0x01, shunt) && readI2cReg16(INA219_ADDR, 0x02, bus)) {
      sumI += fabsf(shunt * 10e-6f / INA219_SHUNT_OHMS);   // shunt LSB = 10 uV
      sumV += ((uint16_t)bus >> 3) * 0.004f;                // bus LSB = 4 mV
      ok++;
    }
  }
  if (ok == 0) { fanCurrentA = fanBusV = fanPowerW = NAN; return; }
  fanCurrentA = sumI / ok;
  fanBusV = sumV / ok;
  fanPowerW = fanCurrentA * fanBusV;
}

// ============================ JSON =========================================
// Appends "key":value, writing null for NaN so failed readings are explicit
void addFloat(String &s, const char *key, float v, int decimals) {
  s += '"'; s += key; s += "\":";
  if (isnan(v) || isinf(v)) s += "null";
  else s += String(v, decimals);
}

String buildPayload(unsigned long now, bool imuValid, const WindowStats &w,
                    bool dhtOk, int mqRaw, int mqDo, bool gasDetected) {
  String j;
  j.reserve(900);
  j += "{\"device_id\":\""; j += DEVICE_ID; j += "\",";
  j += "\"sequence\":"; j += String(sequenceCounter); j += ',';

  j += "\"meta\":{";
  j += "\"firmware\":\""; j += FIRMWARE_VERSION; j += "\",";
  j += "\"uptime_s\":"; j += String(now / 1000); j += ',';
  j += "\"wifi_rssi_dbm\":"; j += String(WiFi.RSSI());
  j += "},";

  j += "\"sensors\":{";

  // MPU6050
  float nanv = NAN;
  j += "\"mpu6050\":{";
  j += "\"ok\":"; j += imuValid ? "true" : "false"; j += ',';
  j += "\"sample_rate_hz\":"; j += String(SAMPLE_RATE_HZ); j += ',';
  j += "\"window_samples\":"; j += String(imuValid ? w.n : 0); j += ',';
  addFloat(j, "accel_x_ms2", imuValid ? w.ax : nanv, 3); j += ',';
  addFloat(j, "accel_y_ms2", imuValid ? w.ay : nanv, 3); j += ',';
  addFloat(j, "accel_z_ms2", imuValid ? w.az : nanv, 3); j += ',';
  addFloat(j, "gyro_x_dps", imuValid ? w.gx : nanv, 2); j += ',';
  addFloat(j, "gyro_y_dps", imuValid ? w.gy : nanv, 2); j += ',';
  addFloat(j, "gyro_z_dps", imuValid ? w.gz : nanv, 2); j += ',';
  addFloat(j, "die_temperature_c", imuValid ? lastDieTempC : nanv, 1); j += ',';
  addFloat(j, "vibration_rms_ms2", imuValid ? w.rms : nanv, 4); j += ',';
  addFloat(j, "vibration_peak_ms2", imuValid ? w.peak : nanv, 4);
  j += "},";

  // DHT11
  j += "\"dht11\":{";
  j += "\"ok\":"; j += dhtOk ? "true" : "false"; j += ',';
  addFloat(j, "ambient_temperature_c", dhtOk ? latestTempC : nanv, 1); j += ',';
  addFloat(j, "humidity_pct", dhtOk ? latestHumidity : nanv, 1);
  j += "},";

  // MQ (key is "mq2" in the API contract)
  j += "\"mq2\":{";
  j += "\"ok\":true,";
  j += "\"raw_adc\":"; j += String(mqRaw); j += ',';
  j += "\"adc_max\":"; j += String(MQ_ADC_MAX); j += ',';
  j += "\"digital_out\":"; j += String(mqDo); j += ',';
  j += "\"gas_detected\":"; j += gasDetected ? "true" : "false";
  j += "}";
  j += "},";   // end of "sensors"

  // Fan motor sensors (null when not wired)
  j += "\"fan\":{";
  addFloat(j, "rpm", fanRpm, 0); j += ',';
  addFloat(j, "current_a", fanCurrentA, 3); j += ',';
  addFloat(j, "bus_voltage_v", fanBusV, 2); j += ',';
  addFloat(j, "power_w", fanPowerW, 2); j += ',';
  j += "\"motor_temperature_c\":null";
  j += "},";

  // On-device fail-safe
  j += "\"safety\":{";
  j += "\"enabled\":"; j += ENABLE_FAILSAFE ? "true" : "false"; j += ',';
  j += "\"state\":\""; j += failsafeState(); j += "\",";
  j += "\"reason\":";
  if (fsReason) { j += '"'; j += fsReason; j += '"'; } else { j += "null"; }
  j += ',';
  j += "\"motor_on\":"; j += motorOn() ? "true" : "false"; j += ',';
  addFloat(j, "baseline_rms_ms2", fsBaseline, 4); j += ',';
  j += "\"trip_count\":"; j += String(fsTripCount);
  j += "}";

  j += "}";
  return j;
}

// Tiny helper to show what the server decided (first matching key in the response)
String responseField(const String &resp, const char *key) {
  String k = String("\"") + key + "\":";
  int i = resp.indexOf(k);
  if (i < 0) return "?";
  i += k.length();
  bool quoted = resp.charAt(i) == '"';
  if (quoted) i++;
  int e = i;
  while (e < (int)resp.length() && resp.charAt(e) != (quoted ? '"' : ',') && resp.charAt(e) != '}') e++;
  return resp.substring(i, e);
}

bool postTelemetry(const String &json) {
  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(4000);
  if (!http.begin(wifiClient, API_URL)) {
    Serial.println("HTTP -> invalid API_URL");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", API_KEY);

  int code = http.POST(json);
  String resp = code > 0 ? http.getString() : "";
  http.end();

  if (code == 200 || code == 201) {
    String status = responseField(resp, "status");
    if (status == "INSUFFICIENT DATA") {
      Serial.printf("HTTP -> %d OK | server is learning the healthy baseline: %s/%s windows\n",
                    code, responseField(resp, "learning_collected").c_str(),
                    responseField(resp, "learning_required").c_str());
    } else {
      Serial.printf("HTTP -> %d OK | fan status: %s | deviation: %s%% | baseline RMS: %s m/s2\n",
                    code, status.c_str(),
                    responseField(resp, "deviation_pct").c_str(),
                    responseField(resp, "baseline_rms_ms2").c_str());
    }
    syncBaselineFromServer(resp);
    if (responseField(resp, "command") == "self_test") runSelfTest("dashboard");
    return true;
  }
  if (code == 401) {
    Serial.println("HTTP -> 401 Unauthorized: API_KEY does not match the server DEVICE_API_KEY");
  } else if (code > 0) {
    Serial.printf("HTTP -> %d error: %s\n", code, resp.c_str());
  } else {
    Serial.printf("HTTP -> failed: %s\n", http.errorToString(code).c_str());
  }
  return false;
}

// ============================ setup / loop =================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println();
  Serial.setTimeout(50);
  Serial.println("FanGuard ESP32 v2.1.0 - DHT11 + MQ Gas + MPU6050 -> AWS");
  Serial.printf("Device: %s | API: %s\n", DEVICE_ID, API_URL);

  // Fail-safe outputs: motor ON at start, alarms off; baseline from the last server sync
  prefs.begin("fanguard", false);
  fsBaseline = prefs.isKey("fs_base") ? prefs.getFloat("fs_base", NAN) : NAN;
  if (ENABLE_FAILSAFE) {
    pinMode(RELAY_PIN, OUTPUT);
    pinMode(BUZZER_PIN, OUTPUT);
    pinMode(LED_PIN, OUTPUT);
    pinMode(BUTTON_PIN, INPUT_PULLUP);
    digitalWrite(BUZZER_PIN, LOW);
    digitalWrite(LED_PIN, LOW);
    setMotor(true);
    if (isnan(fsBaseline)) {
      Serial.printf("Fail-safe -> armed with absolute limit %.2f m/s2 until the server baseline arrives\n", FAILSAFE_ABS_RMS_MS2);
    } else {
      Serial.printf("Fail-safe -> armed, baseline %.4f m/s2 from flash (trip at %.4f)\n", fsBaseline, fsBaseline * FAILSAFE_MULTIPLIER);
    }
  }
  if (ENABLE_RPM_SENSOR) {
    pinMode(RPM_PIN, INPUT_PULLUP);
    attachInterrupt(digitalPinToInterrupt(RPM_PIN), onRpmPulse, FALLING);
    rpmWindowStartMs = millis();
  }

  // DHT11 setup
  dht.begin();

  // MQ gas sensor pins
  pinMode(MQ_AO_PIN, INPUT);
  pinMode(MQ_DO_PIN, INPUT);
  analogReadResolution(12);   // 0 - 4095

  // MPU6050 I2C setup on GPIO 25 & 26
  Wire.begin(MPU_SDA_PIN, MPU_SCL_PIN);
  Wire.setClock(100000);
  mpuOk = initMpu();
  Serial.println(mpuOk ? "MPU6050 ready on GPIO 25/26 (100 Hz, DLPF 44 Hz)." : "MPU6050 check failed, will retry.");
  lastMpuRetryMs = millis();

  connectWifi(15000);
  lastSendMs = millis();
}

void loop() {
  unsigned long now = millis();

  // 1. 100 Hz IMU sampling (or periodic re-init if the MPU dropped out)
  if (mpuOk) {
    if (now - lastSampleMs >= SAMPLE_PERIOD_MS) {
      lastSampleMs = now;
      sampleImu();
    }
  } else if (now - lastMpuRetryMs >= MPU_RETRY_MS) {
    lastMpuRetryMs = now;
    mpuOk = initMpu();
    if (mpuOk) {
      windowCount = 0;
      Serial.println("MPU6050 -> recovered");
    }
  }

  // 2. DHT11 every 2 s
  updateDht(now);

  // 3. Keep Wi-Fi up without blocking sampling
  maintainWifi(now);

  // 3b. Fail-safe button / alarm outputs / serial TEST command (independent of Wi-Fi)
  handleButton(now);
  updateAlarmOutputs(now);
  handleSerialCommands();

  // 4. Build + send one packet per window
  if (now - lastSendMs >= SEND_INTERVAL_MS) {
    lastSendMs = now;
    sequenceCounter++;

    WindowStats w = {};
    bool imuValid = computeWindow(w);
    windowCount = 0;   // next window starts now

    bool dhtOk = dhtFresh(now);
    int mqRaw = readMqAnalogAveraged();
    int mqDo = digitalRead(MQ_DO_PIN);
    bool gasDetected = MQ_DO_ACTIVE_LOW ? (mqDo == LOW) : (mqDo == HIGH);

    // Same serial view as the bench sketch
    if (dhtOk) {
      Serial.printf("DHT11 -> Temp: %.1f C | Hum: %.1f%% | ", latestTempC, latestHumidity);
    } else {
      Serial.print("DHT11 -> Reading... | ");
    }
    Serial.printf("MQ -> AO: %d | DO: %d%s\n", mqRaw, mqDo, gasDetected ? " (GAS DETECTED)" : "");
    if (imuValid) {
      Serial.printf("MPU6050 -> Accel (m/s2): X=%.2f Y=%.2f Z=%.2f | Gyro (deg/s): X=%.2f Y=%.2f Z=%.2f | DieTemp: %.1f C\n",
                    w.ax, w.ay, w.az, w.gx, w.gy, w.gz, lastDieTempC);
      Serial.printf("Vibration -> RMS: %.4f m/s2 | Peak: %.4f m/s2 | %d samples\n", w.rms, w.peak, w.n);
    } else {
      Serial.println("MPU6050 -> Read error on GPIO 25/26");
    }

    // On-device fail-safe decision for this window (runs even when Wi-Fi is down)
    evaluateFailsafe(imuValid, w);
    updateRpm(now);
    updateIna219();
    if (ENABLE_FAILSAFE) {
      Serial.printf("Fail-safe -> %s | reason: %s | motor %s | trips: %lu\n", failsafeState(),
                    fsReason ? fsReason : "-", motorOn() ? "ON" : "OFF", fsTripCount);
    }
    if (ENABLE_RPM_SENSOR || ENABLE_INA219) {
      Serial.printf("Fan -> RPM: %.0f | Current: %.3f A | Bus: %.2f V | Power: %.2f W\n", fanRpm, fanCurrentA, fanBusV, fanPowerW);
    }

    String json = buildPayload(now, imuValid, w, dhtOk, mqRaw, mqDo, gasDetected);
    if (PRINT_JSON) Serial.println(json);

    if (WiFi.status() == WL_CONNECTED) {
      postTelemetry(json);
    } else {
      Serial.println("HTTP -> skipped (Wi-Fi not connected)");
    }
    Serial.println("--------------------------------------------------------------------------------");
  }
}
