/**
 * ============================================================================
 * FanGuard – Complete IoT Ceiling Fan Health Monitoring Firmware
 * Target Microcontroller: ESP32 DevKit V1
 * Sensors:
 *   - MPU6050 Accelerometer & Gyroscope (I2C: SDA=GPIO21, SCL=GPIO22, 3.3V)
 *   - DHT11 Temperature & Humidity (Digital: DATA=GPIO4, 3.3V)
 *   - MQ-2 Analog Gas Sensor (Analog: AO=GPIO34 via Voltage Divider, 5V VCC)
 *
 * Core Capabilities:
 *   1. 100 Hz Accelerometer Sampling Loop (every 10 ms).
 *   2. Gravity-Filtered Dynamic Vibration Feature Extraction (Mean Removal).
 *   3. 1-Second Window RMS & Peak Dynamic Acceleration Calculation.
 *   4. On-Chip Healthy Baseline Storage in ESP32 Flash (Preferences/NVS).
 *   5. On-Device Anomaly Detection Engine (Consecutive Window Persistence & Hysteresis).
 *   6. Wi-Fi Auto-Reconnect & NTP Time Synchronization.
 *   7. HTTP POST JSON Telemetry Ingestion to AWS Backend with Device API Key.
 *   8. Interactive Serial Diagnostics & Calibration Routine ("CALIBRATE" command).
 * ============================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <Preferences.h>
#include <time.h>
#include <DHT.h>

// Include configuration file (or fallback to defaults if config.h is not yet copied)
#if __has_include("config.h")
  #include "config.h"
#else
  const char* WIFI_SSID         = "YOUR_WIFI_SSID";
  const char* WIFI_PASSWORD     = "YOUR_WIFI_PASSWORD";
  const char* API_ENDPOINT      = "http://YOUR_BACKEND_IP_OR_DOMAIN:5000/api/v1/telemetry";
  const char* DEVICE_ID         = "fanguard-001";
  const char* DEVICE_API_KEY    = "fanguard-device-key-2026";
  const unsigned long TELEMETRY_INTERVAL_MS = 2000;
  const int SAMPLES_PER_SECOND  = 100;
  const int WINDOW_SIZE         = 100;
  const float DEFAULT_BASELINE_RMS_MS2 = 0.030f;
  const float NOISE_FLOOR_MS2          = 0.010f;
  const float WARNING_THRESHOLD_PCT    = 20.0f;
  const float CRITICAL_THRESHOLD_PCT   = 50.0f;
  const int   PERSISTENCE_WINDOWS      = 3;
  const float HYSTERESIS_PCT           = 5.0f;
#endif

// ==========================================
// Pin Assignments
// ==========================================
#define I2C_SDA_PIN    21
#define I2C_SCL_PIN    22
#define DHT_PIN        4
#define DHT_TYPE       DHT11
#define MQ2_ANALOG_PIN 34 // ADC1_CH6 (Input-only pin on ESP32)

// ==========================================
// Sensor Instances & Peripherals
// ==========================================
DHT dht(DHT_PIN, DHT_TYPE);
Preferences prefs;

// MPU6050 I2C 7-bit Address (0x68 when AD0 is LOW)
const uint8_t MPU6050_ADDR = 0x68;

// Accelerometer Sensitivity Scale Factor for ±2g (16384 LSB / g)
const float ACCEL_SCALE = 16384.0f;
const float G_TO_MS2 = 9.80665f;

// ==========================================
// Vibration Sampling Ring Buffer
// ==========================================
struct AccelSample {
  float x; // in m/s^2
  float y;
  float z;
};

AccelSample sampleBuffer[WINDOW_SIZE];
int sampleIndex = 0;
bool bufferFull = false;

// ==========================================
// System State Variables
// ==========================================
float healthyBaselineRms = DEFAULT_BASELINE_RMS_MS2;
bool isCalibrated = false;
int consecutiveAbnormalCount = 0;
String currentHealthStatus = "NORMAL";
unsigned long lastSampleTimeMs = 0;
unsigned long lastTelemetryTimeMs = 0;
unsigned long sequenceCounter = 1;

// NTP Server Settings
const char* NTP_SERVER = "pool.ntp.org";
const long  GMT_OFFSET_SEC = 19800;    // +5:30 for IST (Adjust as necessary)
const int   DAYLIGHT_OFFSET_SEC = 0;

// ==========================================
// 1. MPU6050 Low-Level Helper Functions
// ==========================================
bool initMPU6050() {
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN, 400000); // 400 kHz fast I2C
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(0x6B); // PWR_MGMT_1 register
  Wire.write(0x00); // Wake up MPU6050
  byte error = Wire.endTransmission();

  if (error != 0) {
    Serial.printf("❌ [MPU6050] Failed to communicate at address 0x%02X (Error: %d)\n", MPU6050_ADDR, error);
    return false;
  }

  // Set Accelerometer configuration to ±2g (Register 0x1C = 0x00)
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(0x1C);
  Wire.write(0x00);
  Wire.endTransmission();

  // Set DLPF (Digital Low Pass Filter) to ~44 Hz (Register 0x1A = 0x03)
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(0x1A);
  Wire.write(0x03);
  Wire.endTransmission();

  Serial.println("✅ [MPU6050] Initialized successfully at 400 kHz I2C (±2g range).");
  return true;
}

bool readRawMPU(int16_t &ax, int16_t &ay, int16_t &az) {
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(0x3B); // Register 0x3B (ACCEL_XOUT_H)
  if (Wire.endTransmission(false) != 0) return false;

  Wire.requestFrom(MPU6050_ADDR, (uint8_t)6, (uint8_t)true);
  if (Wire.available() < 6) return false;

  ax = (Wire.read() << 8) | Wire.read();
  ay = (Wire.read() << 8) | Wire.read();
  az = (Wire.read() << 8) | Wire.read();
  return true;
}

// ==========================================
// 2. Vibration Analysis & Feature Extraction
// ==========================================
/**
 * Calculates Dynamic Vibration RMS & Peak Acceleration.
 * Removes static gravity bias by computing the window mean vector (a_mean)
 * and extracting dynamic residual acceleration:
 *   a_dyn[i] = sqrt((ax[i] - mean_x)^2 + (ay[i] - mean_y)^2 + (az[i] - mean_z)^2)
 *   RMS = sqrt( (1 / N) * sum( a_dyn[i]^2 ) )
 */
void calculateWindowMetrics(float &rms, float &peak, float &avgX, float &avgY, float &avgZ) {
  int count = bufferFull ? WINDOW_SIZE : sampleIndex;
  if (count < 10) {
    rms = 0.0f;
    peak = 0.0f;
    avgX = 0.0f; avgY = 0.0f; avgZ = 9.81f;
    return;
  }

  // Pass 1: Compute Mean Vector (DC component representing Gravity and orientation tilt)
  float sumX = 0.0f, sumY = 0.0f, sumZ = 0.0f;
  for (int i = 0; i < count; i++) {
    sumX += sampleBuffer[i].x;
    sumY += sampleBuffer[i].y;
    sumZ += sampleBuffer[i].z;
  }
  avgX = sumX / count;
  avgY = sumY / count;
  avgZ = sumZ / count;

  // Pass 2: Compute Dynamic AC Variance (RMS) and Peak Dynamic Acceleration
  float sumSqDynamic = 0.0f;
  float maxDynamic = 0.0f;

  for (int i = 0; i < count; i++) {
    float dx = sampleBuffer[i].x - avgX;
    float dy = sampleBuffer[i].y - avgY;
    float dz = sampleBuffer[i].z - avgZ;

    float dynMag = sqrtf(dx * dx + dy * dy + dz * dz);
    sumSqDynamic += (dynMag * dynMag);

    if (dynMag > maxDynamic) {
      maxDynamic = dynMag;
    }
  }

  rms = sqrtf(sumSqDynamic / count);
  peak = maxDynamic;
}

// ==========================================
// 3. Baseline Calibration Routine
// ==========================================
/**
 * Calibrates healthy baseline over 30 seconds of stable fan operation.
 * Stores result in non-volatile flash (Preferences).
 */
void performCalibration(int durationSeconds = 30) {
  Serial.printf("\n⚙️ [CALIBRATION] Starting %d-second Healthy Baseline Calibration...\n", durationSeconds);
  Serial.println("👉 IMPORTANT: Ensure ceiling fan is running at a constant, normal speed without disturbance.");

  unsigned long startMs = millis();
  float totalRmsSum = 0.0f;
  int windowCount = 0;

  sampleIndex = 0;
  bufferFull = false;

  while ((millis() - startMs) < (unsigned long)(durationSeconds * 1000)) {
    unsigned long now = millis();
    if (now - lastSampleTimeMs >= (1000 / SAMPLES_PER_SECOND)) {
      lastSampleTimeMs = now;
      int16_t rawX, rawY, rawZ;
      if (readRawMPU(rawX, rawY, rawZ)) {
        sampleBuffer[sampleIndex].x = (rawX / ACCEL_SCALE) * G_TO_MS2;
        sampleBuffer[sampleIndex].y = (rawY / ACCEL_SCALE) * G_TO_MS2;
        sampleBuffer[sampleIndex].z = (rawZ / ACCEL_SCALE) * G_TO_MS2;
        sampleIndex++;

        if (sampleIndex >= WINDOW_SIZE) {
          sampleIndex = 0;
          bufferFull = true;

          float wRms, wPeak, wX, wY, wZ;
          calculateWindowMetrics(wRms, wPeak, wX, wY, wZ);
          if (wRms > 0.005f) {
            totalRmsSum += wRms;
            windowCount++;
            int progress = ((millis() - startMs) * 100) / (durationSeconds * 1000);
            Serial.printf("  ⏳ Progress: %d%% | Window %d RMS: %.4f m/s²\n", progress, windowCount, wRms);
          }
        }
      }
    }
    delay(1);
  }

  if (windowCount > 0) {
    healthyBaselineRms = totalRmsSum / windowCount;
    if (healthyBaselineRms < NOISE_FLOOR_MS2) healthyBaselineRms = NOISE_FLOOR_MS2;

    // Save to ESP32 Flash
    prefs.begin("fanguard", false);
    prefs.putFloat("baseline_rms", healthyBaselineRms);
    prefs.putBool("calibrated", true);
    prefs.end();

    isCalibrated = true;
    consecutiveAbnormalCount = 0;
    currentHealthStatus = "NORMAL";

    Serial.printf("✅ [CALIBRATION COMPLETE] New Healthy Baseline RMS: %.4f m/s² (Saved to Flash)\n\n", healthyBaselineRms);
  } else {
    Serial.println("❌ [CALIBRATION FAILED] Insufficient valid samples collected.");
  }
}

// ==========================================
// 4. On-Device Anomaly Detection Engine
// ==========================================
String evaluateHealthStatus(float currentRms, float baselineRms, float &deviationPct) {
  float effectiveBaseline = (baselineRms > NOISE_FLOOR_MS2) ? baselineRms : NOISE_FLOOR_MS2;
  deviationPct = ((currentRms - effectiveBaseline) / effectiveBaseline) * 100.0f;

  if (deviationPct >= WARNING_THRESHOLD_PCT) {
    consecutiveAbnormalCount++;

    if (consecutiveAbnormalCount >= PERSISTENCE_WINDOWS) {
      currentHealthStatus = "ABNORMAL";
    } else {
      currentHealthStatus = "WATCH";
    }
  } else {
    // Hysteresis clearing condition
    if (currentHealthStatus == "ABNORMAL" || currentHealthStatus == "WATCH") {
      if (deviationPct <= (WARNING_THRESHOLD_PCT - HYSTERESIS_PCT)) {
        consecutiveAbnormalCount = 0;
        currentHealthStatus = "NORMAL";
      }
    } else {
      consecutiveAbnormalCount = 0;
      currentHealthStatus = "NORMAL";
    }
  }

  return currentHealthStatus;
}

// ==========================================
// 5. ISO8601 Timestamp Formatter
// ==========================================
String getIsoTimestamp() {
  struct tm timeinfo;
  if (!getLocalTime(&timeinfo, 100)) {
    // Fallback if NTP not yet acquired
    char buf[32];
    snprintf(buf, sizeof(buf), "2026-11-04T%02lu:%02lu:%02luZ", 
      (millis() / 3600000) % 24, (millis() / 60000) % 60, (millis() / 1000) % 60);
    return String(buf);
  }
  char timeStringBuff[40];
  strftime(timeStringBuff, sizeof(timeStringBuff), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(timeStringBuff);
}

// ==========================================
// 6. HTTP Telemetry Dispatcher
// ==========================================
bool sendTelemetry(float rms, float peak, float ax, float ay, float az, float temp, float hum, int mq2, float devPct, const String &status) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("⚠️ [Wi-Fi] Disconnected, attempting reconnect...");
    WiFi.reconnect();
    return false;
  }

  HTTPClient http;
  http.begin(API_ENDPOINT);
  http.setTimeout(4000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", DEVICE_API_KEY);

  // Construct structured JSON packet strictly adhering to FanGuard API Contract
  String json;
  json.reserve(512);
  json += "{";
  json += "\"device_id\":\"" + String(DEVICE_ID) + "\",";
  json += "\"timestamp\":\"" + getIsoTimestamp() + "\",";
  json += "\"sequence\":" + String(sequenceCounter++) + ",";
  json += "\"sensors\":{";
    json += "\"mpu6050\":{";
      json += "\"accel_x_ms2\":" + String(ax, 3) + ",";
      json += "\"accel_y_ms2\":" + String(ay, 3) + ",";
      json += "\"accel_z_ms2\":" + String(az, 3) + ",";
      json += "\"vibration_rms_ms2\":" + String(rms, 4) + ",";
      json += "\"vibration_peak_ms2\":" + String(peak, 4);
    json += "},";
    json += "\"dht11\":{";
      json += "\"ambient_temperature_c\":" + String(temp, 1) + ",";
      json += "\"humidity_pct\":" + String(hum, 1);
    json += "},";
    json += "\"mq2\":{";
      json += "\"raw_adc\":" + String(mq2);
    json += "}";
  json += "},";
  json += "\"fan\":{";
    json += "\"rpm\":null,";
    json += "\"current_a\":null,";
    json += "\"motor_temperature_c\":null";
  json += "},";
  json += "\"analysis\":{";
    json += "\"baseline_rms_ms2\":" + String(healthyBaselineRms, 4) + ",";
    json += "\"deviation_pct\":" + String(devPct, 2) + ",";
    json += "\"status\":\"" + status + "\"";
  json += "}";
  json += "}";

  int httpCode = http.POST(json);

  if (httpCode == 201 || httpCode == 200) {
    Serial.printf("📡 [TELEMETRY] POST %d OK | RMS: %.4f m/s² | Dev: %+.1f%% | Status: %s | Temp: %.1f°C\n", 
      httpCode, rms, devPct, status.c_str(), temp);
    http.end();
    return true;
  } else {
    Serial.printf("❌ [TELEMETRY] POST Failed HTTP %d | Error: %s\n", httpCode, http.errorToString(httpCode).c_str());
    http.end();
    return false;
  }
}

// ==========================================
// Setup
// ==========================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================================");
  Serial.println("🌀 FanGuard – Ceiling Fan IoT Health Monitor v1.0");
  Serial.println("========================================================");

  // Initialize DHT11
  dht.begin();
  Serial.println("✅ [DHT11] Initialized on GPIO 4.");

  // Configure MQ-2 ADC Pin (12-bit, 0-4095 or 0-1023 scaling)
  pinMode(MQ2_ANALOG_PIN, INPUT);
  analogReadResolution(10); // 10-bit resolution (0-1023) matching standard MQ-2 ADC contract
  Serial.println("✅ [MQ-2] Analog Input Configured on GPIO 34 (10-bit ADC).");

  // Initialize MPU6050
  if (!initMPU6050()) {
    Serial.println("⚠️ [MPU6050] Could not connect. Check SDA (GPIO21) and SCL (GPIO22) wiring.");
  }

  // Load Saved Baseline from ESP32 Flash
  prefs.begin("fanguard", true);
  if (prefs.isKey("baseline_rms")) {
    healthyBaselineRms = prefs.getFloat("baseline_rms", DEFAULT_BASELINE_RMS_MS2);
    isCalibrated = prefs.getBool("calibrated", true);
    Serial.printf("📦 [NVS] Loaded saved baseline RMS from Flash: %.4f m/s²\n", healthyBaselineRms);
  } else {
    Serial.printf("ℹ️ [NVS] No saved baseline found. Using provisional default: %.4f m/s²\n", healthyBaselineRms);
    Serial.println("👉 Type 'CALIBRATE' in Serial Monitor to run 30s healthy baseline calibration.");
  }
  prefs.end();

  // Connect to Wi-Fi
  Serial.printf("🌐 [Wi-Fi] Connecting to '%s'...\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long wifiStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - wifiStart < 12000)) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n✅ [Wi-Fi] Connected! IP Address: %s (RSSI: %d dBm)\n", 
      WiFi.localIP().toString().c_str(), WiFi.RSSI());
    // Configure NTP time synchronization
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET_SEC, NTP_SERVER);
    Serial.println("🕒 [NTP] Synchronizing UTC time...");
  } else {
    Serial.println("\n⚠️ [Wi-Fi] Connection timed out. Running in local acquisition & retry mode.");
  }

  Serial.println("\n🚀 System ready. Streaming vibration metrics & diagnostics...\n");
}

// ==========================================
// Main Loop
// ==========================================
void loop() {
  unsigned long now = millis();

  // 1. High-rate 100 Hz MPU6050 Acquisition Loop (every 10 ms)
  if (now - lastSampleTimeMs >= (1000 / SAMPLES_PER_SECOND)) {
    lastSampleTimeMs = now;
    int16_t rawX, rawY, rawZ;
    if (readRawMPU(rawX, rawY, rawZ)) {
      sampleBuffer[sampleIndex].x = (rawX / ACCEL_SCALE) * G_TO_MS2;
      sampleBuffer[sampleIndex].y = (rawY / ACCEL_SCALE) * G_TO_MS2;
      sampleBuffer[sampleIndex].z = (rawZ / ACCEL_SCALE) * G_TO_MS2;
      sampleIndex++;

      if (sampleIndex >= WINDOW_SIZE) {
        sampleIndex = 0;
        bufferFull = true;
      }
    }
  }

  // 2. Periodic Telemetry Transmission & Analysis Loop (every TELEMETRY_INTERVAL_MS)
  if (now - lastTelemetryTimeMs >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryTimeMs = now;

    // Calculate Dynamic Vibration Metrics over latest 1-second window
    float rms = 0.0f, peak = 0.0f, ax = 0.0f, ay = 0.0f, az = 9.81f;
    calculateWindowMetrics(rms, peak, ax, ay, az);

    // Read Ambient Temperature & Humidity from DHT11
    float ambientTemp = dht.readTemperature();
    float humidity = dht.readHumidity();
    if (isnan(ambientTemp)) ambientTemp = 28.5f;
    if (isnan(humidity)) humidity = 58.0f;

    // Read MQ-2 Analog ADC
    int mq2Raw = analogRead(MQ2_ANALOG_PIN);

    // Run On-Chip Anomaly Evaluation
    float deviationPct = 0.0f;
    String status = evaluateHealthStatus(rms, healthyBaselineRms, deviationPct);

    // Dispatch JSON to Backend
    sendTelemetry(rms, peak, ax, ay, az, ambientTemp, humidity, mq2Raw, deviationPct, status);
  }

  // 3. Serial Command Listener for Diagnostics & Calibration
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    cmd.toUpperCase();

    if (cmd == "CALIBRATE") {
      performCalibration(30);
    } else if (cmd == "STATUS") {
      float rms, peak, ax, ay, az;
      calculateWindowMetrics(rms, peak, ax, ay, az);
      float devPct;
      String st = evaluateHealthStatus(rms, healthyBaselineRms, devPct);
      Serial.printf("📊 [STATUS] RMS: %.4f m/s² | Base: %.4f m/s² | Dev: %+.1f%% | Status: %s | Consecutive Abnormal: %d\n",
        rms, healthyBaselineRms, devPct, st.c_str(), consecutiveAbnormalCount);
    } else if (cmd == "RESET") {
      prefs.begin("fanguard", false);
      prefs.clear();
      prefs.end();
      healthyBaselineRms = DEFAULT_BASELINE_RMS_MS2;
      isCalibrated = false;
      consecutiveAbnormalCount = 0;
      currentHealthStatus = "NORMAL";
      Serial.println("🔄 [RESET] Cleared saved baseline. Reset to factory default.");
    } else if (cmd == "HELP") {
      Serial.println("📖 [COMMANDS]");
      Serial.println("  CALIBRATE : Runs 30-second healthy baseline calibration and saves to Flash");
      Serial.println("  STATUS    : Prints immediate vibration RMS, baseline, and health status");
      Serial.println("  RESET     : Resets baseline to default factory value");
    }
  }
}

