# 🌀 FanGuard ESP32 Hardware Integration & Firmware Guide

## 📌 Hardware Overview

| Component | Function | Interface / Pins | Operating Voltage |
| :--- | :--- | :--- | :--- |
| **ESP32 DevKit V1** | Microcontroller, DSP, Wi-Fi HTTP Gateway | Micro-USB / 3.3V Logic | 3.3V / 5V USB |
| **MPU6050** | 6-DOF Accelerometer & Gyroscope (Vibration analysis) | I2C: SDA (GPIO 21), SCL (GPIO 22) | 3.3V |
| **DHT11** | Ambient Temperature & Humidity Monitoring | Digital: DATA (GPIO 4) | 3.3V |
| **MQ-2** | Combustible gas & smoke detection (Air quality) | Analog: AO (GPIO 34 via Voltage Divider) | 5V VCC |

---

## ⚡ Wiring & Pin Connections

### 1. MPU6050 Accelerometer / Gyroscope (I2C)
* **VCC** ➔ ESP32 **3.3V**
* **GND** ➔ ESP32 **GND**
* **SDA** ➔ ESP32 **GPIO 21**
* **SCL** ➔ ESP32 **GPIO 22**
* **AD0** ➔ ESP32 **GND** (sets I2C address to `0x68`)

> **Mounting Tip**: Secure the MPU6050 firmly onto the ceiling fan motor canopy or mounting bracket using vibration-dampening foam tape or rigid mechanical fixings. The sensor orientation can be arbitrary because the firmware automatically strips the DC gravity vector.

---

### 2. DHT11 Ambient Temperature & Humidity
* **VCC** ➔ ESP32 **3.3V**
* **GND** ➔ ESP32 **GND**
* **DATA** ➔ ESP32 **GPIO 4** (add a 4.7kΩ to 10kΩ pull-up resistor between DATA and 3.3V if your module does not include one).

> **Important**: The DHT11 measures **ambient room air temperature**, not internal motor winding temperature. It is displayed strictly as ambient environmental telemetry.

---

### 3. MQ-2 Gas & Smoke Sensor (Voltage Divider Protection)
The MQ-2 heater requires 5V to operate properly. Consequently, its Analog Output (AO) can swing up to 5V, which **exceeds the ESP32 GPIO 3.3V maximum tolerance**.

You **must** use a 2-resistor voltage divider to protect GPIO 34:

```
MQ-2 Sensor AO (0 to 5.0V)
          │
          ├─── [ R1: 1.0 kΩ ]
          │
          ├───► To ESP32 GPIO 34 (ADC1_CH6: Max 3.3V)
          │
          └─── [ R2: 2.0 kΩ ]
                  │
                 GND
```

* Formula: $V_{\text{ESP32}} = V_{\text{AO}} \times \frac{R_2}{R_1 + R_2} = 5.0\text{V} \times \frac{2}{3} \approx 3.33\text{V}$.
* Connect MQ-2 **VCC** to **5V (VIN)** pin and **GND** to **GND**.

---

## 🛠️ Arduino IDE Setup Instructions

1. Install the **ESP32 Board Package** in Arduino IDE:
   * Tools ➔ Board ➔ Boards Manager ➔ Search for `esp32` by Espressif Systems ➔ Install (v2.0.x or v3.0.x).
2. Install Required Libraries via Library Manager:
   * **DHT sensor library** by Adafruit
   * **Adafruit Unified Sensor** by Adafruit
3. Copy Configuration:
   * In `firmware/esp32_fanguard/`, copy `config.h.example` to `config.h`:
     ```bash
     cp config.h.example config.h
     ```
   * Set your Wi-Fi SSID, password, and public AWS backend API URL.
4. Select Board:
   * Tools ➔ Board ➔ ESP32 Arduino ➔ **ESP32 Dev Module**
   * Upload Speed: 115200 or 921600
5. Upload the sketch `esp32_fanguard.ino`.

---

## 🔬 How FanGuard Analyzes Vibration

1. **High-Rate Sampling**: The firmware samples the MPU6050 accelerometer at **100 Hz** (every 10 ms).
2. **Gravity Compensation (DC Subtraction)**: Raw acceleration measures both gravity ($1g \approx 9.81\text{ m/s}^2$) and dynamic fan vibration. The firmware computes the running mean acceleration vector $[\bar{a}_x, \bar{a}_y, \bar{a}_z]$ over the 1-second analysis window and subtracts it:
   $$\vec{a}_{\text{dyn}}[i] = \vec{a}[i] - \vec{\bar{a}}$$
3. **RMS Calculation**: The root-mean-square dynamic acceleration magnitude is computed:
   $$\text{RMS} = \sqrt{\frac{1}{N} \sum_{i=1}^N \left( |\vec{a}_{\text{dyn}}[i]| \right)^2}$$
4. **Baseline Comparison**:
   $$\text{deviation}_{\%} = \frac{\text{RMS}_{\text{current}} - \text{RMS}_{\text{baseline}}}{\text{RMS}_{\text{baseline}}} \times 100$$
5. **Persistence & Hysteresis**:
   * A single abnormal spike is classified as **WATCH**.
   * Only when vibration exceeds the configured warning threshold across **3 consecutive 1-second windows** does it transition to **ABNORMAL**.
   * To return to **NORMAL**, vibration must drop below `(WARNING_THRESHOLD - HYSTERESIS_PCT)` to eliminate noisy state flickering.

---

## 🕹️ Serial Monitor Commands

Open Serial Monitor at **115200 baud**:
* `CALIBRATE`: Runs 30 seconds of healthy sampling with the fan running at stable operating speed, computes the baseline RMS, and saves it permanently to ESP32 Flash (NVS Preferences).
* `STATUS`: Prints instantaneous RMS, peak, deviation %, and current health classification.
* `RESET`: Clears the saved baseline from Flash and resets to factory default ($0.030\text{ m/s}^2$).

