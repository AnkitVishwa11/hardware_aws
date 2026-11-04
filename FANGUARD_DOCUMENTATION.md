# 🌀 FanGuard – Complete IoT Ceiling Fan Health Monitoring Platform
### *A Self-Aware Ceiling Fan That Knows When It Needs Care*

---

## 📋 Executive Summary

**FanGuard** is an industrial-grade, commercial-aesthetic IoT monitoring platform designed to assess ceiling fan health, detect dynamic mechanical vibration anomalies, track environmental ambient factors, and provide evidence-based, safety-first maintenance recommendations before catastrophic failure or blade detachment occurs.

The platform is designed to run in two distinct operational modes:
1. **DEMO MODE**: Completely self-contained simulation featuring realistic vibration signals, provisional deviation spikes, persistent anomalies, and high-heat environmental stress. All values are explicitly watermarked as `DEMO / SIMULATED`.
2. **LIVE MODE**: Telemetry ingested in real-time from physical **ESP32** hardware running on-chip DSP feature extraction and streaming JSON payloads over Wi-Fi / HTTP to the AWS EC2 backend. Live mode strictly forbids synthetic data fallback, surfacing precise offline and latency states when the hardware link is disconnected.

---

## 🏛️ Target Architecture

```
+----------------------------------------------------------------------------------------------------+
|                                    1. PHYSICAL HARDWARE LAYER                                      |
|                                                                                                    |
|  • ESP32 DevKit V1 (Tensilica Xtensa 32-bit Dual-Core @ 240 MHz, 520 KB SRAM)                      |
|  • MPU6050 6-DOF IMU (I2C: SDA=GPIO21, SCL=GPIO22, 3.3V) - ±2g Accelerometer                       |
|  • DHT11 Sensor (Digital: DATA=GPIO4, 3.3V) - Ambient Room Temperature & Humidity                  |
|  • MQ-2 Analog Gas Sensor (Analog: AO=GPIO34 via 1kΩ/2kΩ 5V➔3.3V Divider) - VOC / Smoke           |
+----------------------------------+-----------------------------------------------------------------+
                                   |
                                   |  100 Hz Sampling Loop (10 ms)
                                   |  Gravity Strip: a_dyn = a - mean(a)
                                   |  Window RMS: sqrt( (1/N) * sum(a_dyn^2) )
                                   |  On-Chip Flash NVS: Healthy Baseline RMS
                                   |  3-Window Anomaly Persistence & Hysteresis
                                   v
+----------------------------------------------------------------------------------------------------+
|                                    2. WIRELESS TELEMETRY LAYER                                     |
|                                                                                                    |
|  • Wi-Fi (802.11 b/g/n) with Auto-Reconnect Logic & Exponential Backoff                            |
|  • NTP Network Time Protocol (UTC ISO-8601 Timestamps)                                             |
|  • HTTP POST JSON to /api/v1/telemetry/ with X-API-Key Authentication Header                       |
+----------------------------------+-----------------------------------------------------------------+
                                   |
                                   |  HTTP POST Port 80 / 5000
                                   v
+----------------------------------------------------------------------------------------------------+
|                                    3. AWS EC2 CLUSTER & BACKEND API                                |
|                                                                                                    |
|  • Nginx Reverse Proxy (Gzip compression, port 80 proxying /api/v1/ and /api/)                     |
|  • Node.js / Express REST API Server (Port 5000)                                                    |
|  • Ingestion Validator, Authentication Guard, Statistical Persistence Engine                       |
|  • PostgreSQL 15 Database (fanguard_telemetry, fanguard_alerts, fanguard_baselines)                |
|  • Dual Persistence: Automatic in-memory fallback for local development without DB                 |
+----------------------------------+-----------------------------------------------------------------+
                                   |
                                   |  HTTP GET Polling (2-3s interval) / REST API
                                   v
+----------------------------------------------------------------------------------------------------+
|                                    4. FANGUARD WEB DASHBOARD                                       |
|                                                                                                    |
|  • Top Navigation (Mode Switcher DEMO/LIVE, Navigation Tabs, System Switcher)                      |
|  • Device Overview Card (Connection Status derived from freshness, operational state, timestamps)  |
|  • Sensor Monitoring Cards (MPU6050, DHT11 Ambient, MQ-2 Gas, Pending Roadmap Sensors)             |
|  • Fan Health Diagnostic Overview (NORMAL, WATCH, ABNORMAL, INSUFFICIENT DATA, OFFLINE)            |
|  • Dynamic Vibration Recharts Analytics (Historical RMS, Baseline, +20% Watch, +50% Abnormal)     |
|  • Environmental Trends (Separated room ambient air temperature & humidity vs fan health)          |
|  • Actionable Recommendation Engine (Strict safety directives, no energized fan touching)          |
|  • Baseline Calibration Modal (Interactive baseline adjustment & threshold tuning)                 |
+----------------------------------------------------------------------------------------------------+
```

---

## 🔬 FanGuard Intelligence & Vibration Physics

### 1. Gravity Removal via DC Bias Subtraction
Standard accelerometers measure both mechanical vibration dynamic acceleration $\vec{a}_{\text{dyn}}$ and constant gravitational acceleration ($1g \approx 9.80665\text{ m/s}^2$). Comparing raw $X, Y, Z$ magnitude leads to false positives whenever the sensor tilts.

FanGuard's DSP algorithm samples the accelerometer at **100 Hz** (every 10 ms) across a **1-second window** ($N = 100$ samples). It calculates the window DC mean vector representing gravity and sensor inclination:
$$\bar{a}_x = \frac{1}{N}\sum_{i=1}^N a_{x, i}, \quad \bar{a}_y = \frac{1}{N}\sum_{i=1}^N a_{y, i}, \quad \bar{a}_z = \frac{1}{N}\sum_{i=1}^N a_{z, i}$$

The dynamic acceleration vector is isolated for each sample:
$$\vec{a}_{\text{dyn}, i} = [a_{x, i} - \bar{a}_x, \; a_{y, i} - \bar{a}_y, \; a_{z, i} - \bar{a}_z]$$

### 2. Root Mean Square (RMS) & Peak Vibration
$$\text{RMS} = \sqrt{\frac{1}{N} \sum_{i=1}^N \left( |\vec{a}_{\text{dyn}, i}| \right)^2}$$
$$\text{Peak} = \max_{i=1 \dots N} \left( |\vec{a}_{\text{dyn}, i}| \right)$$

### 3. Baseline Comparison & Relative Deviation
Healthy reference RMS ($\text{RMS}_{\text{base}}$) is captured during a 30–60 second healthy run at constant speed and stored permanently in ESP32 Flash (NVS Preferences) and PostgreSQL.

To prevent division-by-zero or inflated deviations on near-zero noise, a configurable noise floor ($\text{RMS}_{\text{floor}} = 0.010\text{ m/s}^2$) is enforced:
$$\text{deviation}_{\%} = \frac{\text{RMS}_{\text{current}} - \max(\text{RMS}_{\text{base}}, \text{RMS}_{\text{floor}})}{\max(\text{RMS}_{\text{base}}, \text{RMS}_{\text{floor}})} \times 100$$

### 4. Classification State Machine & Hysteresis
* **NORMAL**: $\text{deviation}_{\%} < +20.0\%$. Fan is operating within healthy vibration boundaries.
* **WATCH**: $\text{deviation}_{\%} \ge +20.0\%$, but anomaly has lasted for fewer than 3 consecutive windows ($< 3\text{ seconds}$).
* **ABNORMAL**: $\text{deviation}_{\%} \ge +20.0\%$ sustained across **3 or more consecutive windows** ($\ge 3\text{ seconds}$).
* **Hysteresis Clearance**: To transition from **ABNORMAL** or **WATCH** back to **NORMAL**, vibration deviation must drop below:
  $$\text{Clearance Threshold} = \text{Warning Threshold} - \text{Hysteresis} = 20.0\% - 5.0\% = 15.0\%$$
  This prevents rapid flickering between normal and warning states.

---

## 📡 API Specification (`/api/v1/`)

### 1. Ingest Telemetry
* **Method**: `POST /api/v1/telemetry/`
* **Headers**:
  * `Content-Type: application/json`
  * `X-API-Key: fanguard-device-key-2026`
* **Payload**:
```json
{
  "device_id": "fanguard-001",
  "timestamp": "2026-11-04T08:30:00Z",
  "sequence": 101,
  "sensors": {
    "mpu6050": {
      "accel_x_ms2": 0.015,
      "accel_y_ms2": 0.012,
      "accel_z_ms2": 9.805,
      "vibration_rms_ms2": 0.0312,
      "vibration_peak_ms2": 0.0754
    },
    "dht11": {
      "ambient_temperature_c": 28.5,
      "humidity_pct": 58.0
    },
    "mq2": {
      "raw_adc": 120
    }
  },
  "fan": {
    "rpm": null,
    "current_a": null,
    "motor_temperature_c": null
  },
  "analysis": {
    "baseline_rms_ms2": 0.0300,
    "deviation_pct": 4.0,
    "status": "NORMAL"
  }
}
```
* **Success Response (201 Created)**:
```json
{
  "success": true,
  "data": {
    "received": true,
    "id": 105,
    "device_id": "fanguard-001",
    "timestamp": "2026-11-04T08:30:00Z",
    "sequence": 101,
    "analysis": {
      "vibration_rms_ms2": 0.0312,
      "baseline_rms_ms2": 0.0300,
      "deviation_pct": 4.0,
      "status": "NORMAL",
      "consecutive_abnormal_windows": 0,
      "persistence_seconds": 0
    },
    "recommendation": "Fan behaviour is currently within its recorded healthy operating range. Continue monitoring."
  }
}
```

### 2. Fetch Latest Telemetry
* **Method**: `GET /api/v1/devices/{device_id}/latest/`
* **Response**: Returns the most recent record with calculated data freshness (`is_stale: false` if $< 15\text{s}$, `connection_status: 'online' | 'stale' | 'offline'`).

### 3. Fetch Historical Telemetry
* **Method**: `GET /api/v1/devices/{device_id}/history/?limit=100`
* **Response**: Chronological array of timestamped telemetry records for Recharts graphing.

### 4. Fetch Health Status
* **Method**: `GET /api/v1/devices/{device_id}/health/`
* **Response**: Summary including `status`, `baseline_rms_ms2`, `current_vibration_rms_ms2`, `deviation_pct`, `active_alerts_count`, and `recommendation`.

### 5. Calibrate Baseline
* **Method**: `POST /api/v1/devices/{device_id}/baseline/`
* **Payload**: `{"baseline_rms_ms2": 0.032, "notes": "Calibrated under steady speed"}`

### 6. Acknowledge Alert
* **Method**: `POST /api/v1/devices/{device_id}/alerts/{alert_id}/acknowledge`

---

## ⚡ Hardware Wiring & Schematic Guide

```
                      +-------------------+
                      |   ESP32 DevKit    |
                      |                   |
  MPU6050 3.3V <----- | 3.3V          GND | -----> All GNDs
  DHT11   3.3V <----- | 3.3V              |
                      |                   |
  MPU6050 SDA  <----> | GPIO 21           |
  MPU6050 SCL  <----> | GPIO 22           |
  DHT11   DATA <----> | GPIO 4            |
                      |                   |
  MQ-2 AO (via Div) ->| GPIO 34 (ADC1_CH6)|
                      |                   |
  MQ-2 VCC (5V) <---- | VIN (5V from USB) |
                      +-------------------+

       MQ-2 Voltage Divider:
       MQ-2 AO (0-5V) ----[ 1 kΩ ]----+----> ESP32 GPIO 34 (Max 3.3V)
                                       |
                                    [ 2 kΩ ]
                                       |
                                      GND
```

---

## 🧪 Testing with cURL / Postman

### Test 1: Ingest Telemetry
```bash
curl -X POST http://localhost:5000/api/v1/telemetry \
  -H "Content-Type: application/json" \
  -H "X-API-Key: fanguard-device-key-2026" \
  -d '{
    "device_id": "fanguard-001",
    "timestamp": "'$(date -u +"%Y-%m-%dT%H:%M:%SZ")'",
    "sequence": 1,
    "sensors": {
      "mpu6050": { "accel_x_ms2": 0.015, "accel_y_ms2": 0.012, "accel_z_ms2": 9.805, "vibration_rms_ms2": 0.0315, "vibration_peak_ms2": 0.076 },
      "dht11": { "ambient_temperature_c": 28.5, "humidity_pct": 58.0 },
      "mq2": { "raw_adc": 120 }
    },
    "fan": { "rpm": null, "current_a": null, "motor_temperature_c": null },
    "analysis": { "baseline_rms_ms2": 0.030, "deviation_pct": 5.0, "status": "NORMAL" }
  }'
```

### Test 2: Ingestion Rejection (Without Key)
```bash
curl -i -X POST http://localhost:5000/api/v1/telemetry \
  -H "Content-Type: application/json" \
  -d '{"device_id":"fanguard-001"}'
# Expect HTTP 401 Unauthorized
```

### Test 3: Get Latest Reading
```bash
curl -s http://localhost:5000/api/v1/devices/fanguard-001/latest | jq .
```

### Test 4: Run Automated Backend Suite
```bash
npm run test:backend
# Executes 19 automated integration tests covering ingestion, auth, persistence, and health
```

---

## 🚢 AWS EC2 Deployment Instructions

### 1. Requirements
* AWS EC2 Instance (e.g. `t2.micro` or `t3.small` running Ubuntu 22.04 LTS).
* Open Inbound Security Group Ports:
  * Port `22` (SSH - restrict to your IP: `152.58.153.191/32`)
  * Port `80` (HTTP Web Dashboard & Ingestion Gateway)
  * Port `443` (HTTPS with SSL certificate)
  * Ensure Port `5432` is **NOT** exposed to `0.0.0.0/0`.
* Your SSH Private Key (`.pem` file).

### 2. Deploy Using PowerShell (From Windows)
Open PowerShell in the workspace and execute:
```powershell
.\deploy.ps1 -Ec2Host "YOUR_EC2_PUBLIC_IP" -PemKey "C:\Users\anubh\Videos\your-key.pem"
```

### 3. Deploy Using Bash (Linux / macOS / WSL)
```bash
chmod +x deploy.sh
./deploy.sh YOUR_EC2_PUBLIC_IP ubuntu /path/to/your-key.pem
```

### 4. Direct Git & Docker Deployment on EC2
Alternatively, connect directly via SSH:
```bash
ssh -i "your-key.pem" ubuntu@YOUR_EC2_PUBLIC_IP
cd hardware_aws
git checkout feature/fanguard-iot-dashboard
sudo docker compose down --remove-orphans
sudo docker compose up --build -d
```

---

## 📊 Feature Audit Matrix

| Feature / Component | Status | Verification Evidence | Notes |
| :--- | :---: | :--- | :--- |
| **MPU6050 Vibration Acquisition** | ✅ PASS | Firmware 100 Hz timer loop; Gravity mean stripped | Compilable C++ firmware in `firmware/esp32_fanguard/` |
| **Vibration RMS Feature Extraction**| ✅ PASS | Window variance $\sqrt{\frac{1}{N}\sum a_{\text{dyn}}^2}$ | Validated in automated test suite & firmware |
| **Healthy Baseline Calibration** | ✅ PASS | ESP32 Preferences/NVS + Backend DB API | 30s calibration routine with Serial trigger `CALIBRATE` |
| **Persistent Anomaly Engine** | ✅ PASS | 3 consecutive abnormal windows requirement | Tested via `test_fanguard_api.js` (Test 8 PASS) |
| **Hysteresis State Stabilizer** | ✅ PASS | Requires dropping below $(20\% - 5\%)$ to reset | Prevents status flickering between WATCH and NORMAL |
| **POST /api/v1/telemetry/** | ✅ PASS | Token authentication + payload validation | 19 of 19 automated API tests passed |
| **GET Latest / History / Health** | ✅ PASS | Freshness age calculation & offline detection | Validated with real HTTP test harness |
| **Dual Data Modes (DEMO / LIVE)** | ✅ PASS | Clean UI toggle, zero silent fallback | Explicit `is_demo` labelling; offline error banner |
| **Actionable Safety Directives** | ✅ PASS | Cautious wording, power cutoff directives | Never recommends touching an energized fan |
| **Pending Roadmap Sensors** | ✅ PASS | Displayed as "Pending Integration" | RPM, Motor Current, Motor Temp not fabricated |
| **Preservation of SubSentry SCADA**| ✅ PASS | 1-Click Platform Switcher in Top Navigation | All mine rover tabs, GIS map, AI forecast intact |
| **Production Frontend Build** | ✅ PASS | `npm run build` succeeds in 15.47s with 0 errors | TypeScript compilation clean; assets in `dist/` |
| **Docker & Nginx Reverse Proxy** | ✅ PASS | Port 5432 secured to localhost; `/api/v1/` routed | Verified in `docker-compose.yml` & `nginx.conf` |

---

## ⚠️ Known Limitations & Safety Directives

1. **Experimental Algorithm Disclaimer**: Vibration RMS baseline comparison is a prototype diagnostic metric. It does not replace certified industrial vibration analysis or laboratory fault isolation.
2. **Motor Temperature vs Ambient Air**: The DHT11 measures room air temperature surrounding the fan, **not** motor winding temperature. It must not be cited as stator core thermal telemetry.
3. **Electrical Safety**: Any physical inspection of mounting brackets, canopy screws, or blade balance clips must **only** occur after electrical power is isolated at the wall switch or main circuit breaker.

