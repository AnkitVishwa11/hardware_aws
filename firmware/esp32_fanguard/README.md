# FanGuard ESP32 Firmware (v2.0.0)

Reads the DHT11, the MQ gas module and the MPU6050, and sends one JSON packet every
2 s to the FanGuard API on AWS. The server stamps the time, learns the fan's healthy
vibration baseline and classifies NORMAL / WATCH / ABNORMAL, so the ESP32 needs no
clock sync and no calibration step.

## Wiring

| Sensor | Pin | ESP32 |
| :--- | :--- | :--- |
| DHT11 | DATA | GPIO 4 |
| MQ module (Flying-Fish) | AO | GPIO 34 (ADC1, input-only) |
| MQ module | DO | GPIO 27 |
| MPU6050 | SDA / SCL | GPIO 25 / GPIO 26 (I2C 100 kHz) |
| MPU6050 | AD0 | GND (address 0x68) |

* GPIO 34 must stay on **ADC1**: ADC2 pins return garbage once Wi-Fi is on.
* If the MQ module is powered from 5 V, its AO can exceed 3.3 V. Use a 1 kΩ / 2 kΩ divider into GPIO 34.
* The DO comparator threshold is set with the potentiometer on the MQ module. Its LED lights and DO goes LOW when gas is detected (`MQ_DO_ACTIVE_LOW = true`).

### v2.1 additions (optional parts)

| Part | Pin | Config flag |
| :--- | :--- | :--- |
| Relay module IN (motor supply through the relay's **NO** contact) | GPIO 23 | `ENABLE_FAILSAFE`, `RELAY_ACTIVE_LOW` |
| Active buzzer | GPIO 19 | `ENABLE_FAILSAFE` |
| Red LED + 220 Ω | GPIO 18 | `ENABLE_FAILSAFE` |
| Push button to GND (press = reset, hold 2 s = self-test) | GPIO 13 | `ENABLE_FAILSAFE` |
| IR obstacle / Hall sensor OUT (RPM) | GPIO 32 | `ENABLE_RPM_SENSOR`, `RPM_PULSES_PER_REV` |
| INA219 SDA / SCL (current, voltage, power) | GPIO 25 / 26 | `ENABLE_INA219` |

The fail-safe trips when RMS ≥ 3 × the server's baseline for 2 windows, or ≥ 3.0 m/s². It works without Wi-Fi, using the baseline last synced to flash. **Re-learn the baseline with the fan running before testing.** A baseline learned with the fan off makes the fail-safe trip as soon as the fan spins.

## Setup (Arduino IDE)

1. Board: **ESP32 Dev Module** (Espressif `esp32` core 2.x or 3.x; tested compile on 3.1.1).
2. Libraries: **DHT sensor library** (Adafruit) and **Adafruit Unified Sensor**. No JSON library is needed.
3. Open `esp32_fanguard.ino` and edit the `CONFIG` block at the top:
   ```cpp
   const char* WIFI_SSID     = "YOUR_WIFI_SSID";
   const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
   const char* API_URL       = "http://3.110.44.14/api/v1/telemetry";
   const char* API_KEY       = "fanguard-device-key-2026";
   const char* DEVICE_ID     = "fanguard-001";
   ```
   The ESP32 needs a 2.4 GHz network.
4. Upload, then open Serial Monitor at **115200 baud**.

## What you should see

```
DHT11 -> Temp: 28.0 C | Hum: 61.0% | MQ -> AO: 1184 | DO: 1
MPU6050 -> Accel (m/s2): X=0.12 Y=-0.20 Z=9.81 | Gyro (deg/s): X=-1.37 Y=0.84 Z=0.12 | DieTemp: 31.4 C
Vibration -> RMS: 0.0421 m/s2 | Peak: 0.1187 m/s2 | 198 samples
HTTP -> 201 OK | server is learning the healthy baseline: 7/15 windows
```

After 15 packets (~30 s) the baseline is learned and the line changes to
`HTTP -> 201 OK | fan status: NORMAL | deviation: 5.78% | baseline RMS: 0.0398 m/s2`.
Keep the fan running at its normal speed while it learns. You can re-learn at any time from
the dashboard (Settings, then **Re-learn automatically**).

Set `PRINT_JSON = true` to also print every payload.

## How vibration is measured

1. The MPU6050 is sampled at 100 Hz (DLPF ≈ 44 Hz, ±2 g, ±250 °/s).
2. For each 2 s window (all samples since the last packet), the mean acceleration vector (gravity plus mounting tilt) is subtracted from every sample.
3. `vibration_rms_ms2` is the RMS of the remaining dynamic acceleration magnitude. `vibration_peak_ms2` is its maximum.
4. The server compares the RMS with the learned baseline: `deviation% = (RMS − baseline) / baseline × 100`. Three consecutive windows at +20% or more is ABNORMAL, and +50% or more raises a CRITICAL alert.

## Troubleshooting

| Serial output | Fix |
| :--- | :--- |
| `HTTP -> 401 Unauthorized` | `API_KEY` must equal the server's `DEVICE_API_KEY` |
| `HTTP -> failed: connection refused / timeout` | Check `API_URL`, that the phone or laptop can open `http://3.110.44.14/health`, and that the Wi-Fi has internet access |
| `MPU6050 -> Read error on GPIO 25/26` | Check SDA/SCL, 3.3 V and GND. The firmware retries every 5 s |
| `DHT11 -> Reading...` | Wiring, or a missing 10 kΩ pull-up on bare DHT11 sensors. Sent as `"ok": false` / `null` |

The full JSON contract and all endpoints are in [FANGUARD_DOCUMENTATION.md](../../FANGUARD_DOCUMENTATION.md#-api-specification-apiv1).
