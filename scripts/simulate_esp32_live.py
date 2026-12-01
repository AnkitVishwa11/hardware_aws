#!/usr/bin/env python3
"""
FanGuard IoT - Virtual ESP32 Live Hardware Telemetry Simulator
Sends realistic sensor telemetry to the FanGuard AWS EC2 backend.

Simulates:
  - MPU6050 Accelerometer: 100 Hz gravity-filtered dynamic vibration RMS & Peak
  - DHT11: Ambient air temperature & relative humidity
  - MQ-2: Experimental ambient air/smoke analog ADC reading

Usage:
  python simulate_esp32_live.py
  python simulate_esp32_live.py --scenario imbalance
  python simulate_esp32_live.py --scenario bearing --interval 1.0
  python simulate_esp32_live.py --url http://3.110.44.14/api/v1/telemetry
"""

import sys
import time
import json
import random
import argparse
from datetime import datetime, timezone

try:
    import urllib.request
    import urllib.error
except ImportError:
    pass

SCENARIOS = {
    "healthy": {
        "name": "Normal Operation (Healthy Baseline)",
        "base_rms": 0.0305,
        "rms_jitter": 0.002,
        "temp": 28.2,
        "hum": 57.0,
        "mq2": 118,
        "desc": "Within baseline bounds (+1.6% to +8%). Expected status: NORMAL"
    },
    "imbalance": {
        "name": "Blade Aerodynamic Imbalance / Dirt Clumping",
        "base_rms": 0.0465,
        "rms_jitter": 0.003,
        "temp": 29.1,
        "hum": 56.5,
        "mq2": 125,
        "desc": "Moderate vibration (+55% deviation). Expected status: WATCH / ABNORMAL"
    },
    "bearing": {
        "name": "Mechanical Bearing Wear / Loose Mounting",
        "base_rms": 0.0680,
        "rms_jitter": 0.005,
        "temp": 32.5,
        "hum": 54.0,
        "mq2": 140,
        "desc": "Severe harmonic vibration (+126% deviation). Expected status: ABNORMAL"
    },
    "heat": {
        "name": "Summer High Ambient Climate",
        "base_rms": 0.0315,
        "rms_jitter": 0.002,
        "temp": 38.2,
        "hum": 84.0,
        "mq2": 130,
        "desc": "Ambient heat elevated; mechanical vibration normal. Expected status: NORMAL"
    },
    "gas": {
        "name": "Ambient Air / Smoke Trace Event",
        "base_rms": 0.0310,
        "rms_jitter": 0.002,
        "temp": 29.5,
        "hum": 58.0,
        "mq2": 580,
        "desc": "MQ-2 ADC elevated. Mechanical status normal; atmospheric warning."
    }
}

def send_telemetry(url: str, api_key: str, payload: dict) -> dict:
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            'Content-Type': 'application/json',
            'User-Agent': 'FanGuard-Virtual-ESP32/1.0',
            'X-API-Key': api_key
        },
        method='POST'
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        body = resp.read().decode('utf-8')
        return json.loads(body)

def main():
    parser = argparse.ArgumentParser(description="FanGuard Virtual ESP32 Hardware Telemetry Simulator")
    parser.add_argument("--url", default="http://3.110.44.14/api/v1/telemetry", help="Target API URL")
    parser.add_argument("--key", default="fanguard-device-key-2026", help="X-API-Key header value")
    parser.add_argument("--device", default="fanguard-001", help="Device Identifier")
    parser.add_argument("--scenario", default="healthy", choices=list(SCENARIOS.keys()), help="Simulation scenario")
    parser.add_argument("--interval", type=float, default=1.0, help="Transmission interval in seconds")
    parser.add_argument("--count", type=int, default=0, help="Number of packets (0 for infinite loop)")
    args = parser.parse_args()

    sc_config = SCENARIOS[args.scenario]
    print("=" * 72)
    print("  FanGuard IoT - Virtual ESP32 Hardware Simulator")
    print(f"  Target URL: {args.url}")
    print(f"  Device ID:  {args.device}")
    print(f"  Scenario:   {sc_config['name']}")
    print(f"  Details:    {sc_config['desc']}")
    print(f"  Rate:       1 packet every {args.interval}s")
    print("=" * 72)
    print("  Streaming live telemetry to AWS backend... (Press Ctrl+C to stop)\n")

    seq = 1
    baseline_rms = 0.0300

    try:
        while True:
            # Generate realistic sensor values
            rms = sc_config["base_rms"] + (random.random() - 0.5) * sc_config["rms_jitter"]
            peak = rms * (2.0 + random.random() * 0.4)
            ax = (random.random() - 0.5) * 0.02
            ay = (random.random() - 0.5) * 0.02
            az = 9.806 + (random.random() - 0.5) * 0.015
            temp = sc_config["temp"] + (random.random() - 0.5) * 0.3
            hum = sc_config["hum"] + (random.random() - 0.5) * 0.8
            mq2 = int(sc_config["mq2"] + (random.random() - 0.5) * 6)

            dev_pct = round(((rms - baseline_rms) / baseline_rms) * 100.0, 1)
            status_tag = "NORMAL"
            if dev_pct >= 50.0:
                status_tag = "ABNORMAL"
            elif dev_pct >= 20.0:
                status_tag = "WATCH"

            payload = {
                "device_id": args.device,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "sequence": seq,
                "sensors": {
                    "mpu6050": {
                        "accel_x_ms2": round(ax, 4),
                        "accel_y_ms2": round(ay, 4),
                        "accel_z_ms2": round(az, 4),
                        "vibration_rms_ms2": round(rms, 4),
                        "vibration_peak_ms2": round(peak, 4)
                    },
                    "dht11": {
                        "ambient_temperature_c": round(temp, 1),
                        "humidity_pct": round(hum, 1)
                    },
                    "mq2": {
                        "raw_adc": mq2
                    }
                },
                "analysis": {
                    "baseline_rms_ms2": baseline_rms,
                    "deviation_pct": dev_pct,
                    "status": status_tag
                }
            }

            try:
                t0 = time.time()
                res = send_telemetry(args.url, args.key, payload)
                elapsed_ms = int((time.time() - t0) * 1000)

                backend_analysis = res.get("data", {}).get("analysis", {})
                b_status = backend_analysis.get("status", status_tag)
                consec = backend_analysis.get("consecutive_abnormal_windows", 0)

                print(f"[{datetime.now().strftime('%H:%M:%S')}] Seq #{seq:04d} | RMS: {rms:.4f} m/s² ({dev_pct:+.1f}%) | "
                      f"Temp: {temp:.1f}°C | Hum: {hum:.1f}% | MQ-2: {mq2} | "
                      f"Backend: {b_status} (Consec: {consec}) [{elapsed_ms}ms]")

            except urllib.error.HTTPError as e:
                print(f"[!] HTTP Error {e.code}: {e.read().decode('utf-8')}")
            except urllib.error.URLError as e:
                print(f"[!] Connection failed to {args.url}: {e.reason}")
            except Exception as e:
                print(f"[!] Unexpected error: {e}")

            seq += 1
            if args.count > 0 and seq > args.count:
                print(f"\nCompleted {args.count} transmissions.")
                break

            time.sleep(args.interval)

    except KeyboardInterrupt:
        print("\n\nVirtual ESP32 simulation stopped by user.")

if __name__ == "__main__":
    main()
