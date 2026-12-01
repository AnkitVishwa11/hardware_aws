import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Terminal,
  Play,
  Square,
  Copy,
  Check,
  Code2,
  Cpu,
  Radio,
  Send,
  Sparkles,
  Info,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Activity,
  Layers
} from 'lucide-react';
import { fanguardApi } from '../../services/fanguardApiService';
import esp32FirmwareSource from '../../../firmware/esp32_fanguard/esp32_fanguard.ino?raw';
import { DEMO_SCENARIOS, DemoScenario, FanGuardDemoSimulator } from '../../services/fanguardDemoSimulator';

export interface LiveDemoCodeModalProps {
  isOpen: boolean;
  onClose: () => void;
  deviceId: string;
  onDataSent?: () => void;
}

export const LiveDemoCodeModal: React.FC<LiveDemoCodeModalProps> = ({
  isOpen,
  onClose,
  deviceId,
  onDataSent
}) => {
  const [activeTab, setActiveTab] = useState<'simulator' | 'esp32' | 'python' | 'curl'>('simulator');
  const [selectedScenario, setSelectedScenario] = useState<DemoScenario>('HEALTHY_BASELINE');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [packetsSentCount, setPacketsSentCount] = useState<number>(0);
  const [lastResponse, setLastResponse] = useState<any | null>(null);
  const [copiedTab, setCopiedTab] = useState<string | null>(null);

  const simulatorRef = useRef<FanGuardDemoSimulator>(new FanGuardDemoSimulator('HEALTHY_BASELINE'));
  const streamIntervalRef = useRef<any>(null);

  useEffect(() => {
    simulatorRef.current.setScenario(selectedScenario);
  }, [selectedScenario]);

  // Clean up interval on unmount or close
  useEffect(() => {
    return () => {
      if (streamIntervalRef.current) {
        clearInterval(streamIntervalRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const copyToClipboard = (text: string, tabKey: string) => {
    navigator.clipboard.writeText(text);
    setCopiedTab(tabKey);
    setTimeout(() => setCopiedTab(null), 2000);
  };

  const handleSendSinglePacket = async () => {
    setIsSending(true);
    try {
      const demoTelemetry = simulatorRef.current.generateTelemetry();
      // Same contract (v2) the ESP32 firmware sends; the server stamps time and runs the analysis
      const { mpu6050: mpu, dht11: dht, mq2: mq } = demoTelemetry.sensors;
      const payload = {
        device_id: deviceId,
        sequence: demoTelemetry.sequence,
        meta: { firmware: 'browser-simulator' },
        sensors: {
          mpu6050: {
            ok: true,
            accel_x_ms2: mpu.accel_x_ms2,
            accel_y_ms2: mpu.accel_y_ms2,
            accel_z_ms2: mpu.accel_z_ms2,
            gyro_x_dps: mpu.gyro_x_dps,
            gyro_y_dps: mpu.gyro_y_dps,
            gyro_z_dps: mpu.gyro_z_dps,
            die_temperature_c: mpu.die_temperature_c,
            vibration_rms_ms2: mpu.vibration_rms_ms2,
            vibration_peak_ms2: mpu.vibration_peak_ms2
          },
          dht11: {
            ok: true,
            ambient_temperature_c: dht.ambient_temperature_c,
            humidity_pct: dht.humidity_pct
          },
          mq2: {
            ok: true,
            raw_adc: mq.raw_adc,
            adc_max: mq.adc_max,
            digital_out: mq.digital_out,
            gas_detected: mq.gas_detected
          }
        }
      };

      const res = await fanguardApi.postTelemetry(payload);
      setLastResponse(res);
      setPacketsSentCount(prev => prev + 1);
      if (onDataSent) onDataSent();
    } catch (err: any) {
      setLastResponse({ error: err.message || 'Failed to inject packet to live backend' });
    } finally {
      setIsSending(false);
    }
  };

  const toggleContinuousStream = () => {
    if (isStreaming) {
      if (streamIntervalRef.current) {
        clearInterval(streamIntervalRef.current);
        streamIntervalRef.current = null;
      }
      setIsStreaming(false);
    } else {
      setIsStreaming(true);
      // Immediately send one, then interval
      handleSendSinglePacket();
      streamIntervalRef.current = setInterval(() => {
        handleSendSinglePacket();
      }, 1000);
    }
  };

  const curlSnippet = `curl -X POST http://3.110.44.14/api/v1/telemetry \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: fanguard-device-key-2026" \\
  -d '{
    "device_id": "${deviceId}",
    "sequence": 1,
    "meta": { "firmware": "curl-test", "uptime_s": 0, "wifi_rssi_dbm": null },
    "sensors": {
      "mpu6050": {
        "ok": true,
        "accel_x_ms2": 0.118, "accel_y_ms2": -0.196, "accel_z_ms2": 9.807,
        "gyro_x_dps": -1.37, "gyro_y_dps": 0.84, "gyro_z_dps": 0.12,
        "die_temperature_c": 31.4,
        "vibration_rms_ms2": 0.0421,
        "vibration_peak_ms2": 0.1187
      },
      "dht11": { "ok": true, "ambient_temperature_c": 28.0, "humidity_pct": 61.0 },
      "mq2": { "ok": true, "raw_adc": 1184, "adc_max": 4095, "digital_out": 1, "gas_detected": false }
    }
  }'`;

  const pythonSnippet = `import requests, time, random

URL = "http://3.110.44.14/api/v1/telemetry"
HEADERS = {
    "Content-Type": "application/json",
    "X-API-Key": "fanguard-device-key-2026"
}

seq = 1

while True:
    rms = 0.0420 + (random.random() - 0.5) * 0.004

    # Contract v2: the server stamps the time and computes baseline / deviation / status
    payload = {
        "device_id": "${deviceId}",
        "sequence": seq,
        "meta": {"firmware": "python-simulator", "uptime_s": seq * 2},
        "sensors": {
            "mpu6050": {
                "ok": True,
                "accel_x_ms2": 0.118, "accel_y_ms2": -0.196, "accel_z_ms2": 9.807,
                "gyro_x_dps": -1.37, "gyro_y_dps": 0.84, "gyro_z_dps": 0.12,
                "die_temperature_c": 31.4,
                "vibration_rms_ms2": round(rms, 4),
                "vibration_peak_ms2": round(rms * 2.4, 4)
            },
            "dht11": {"ok": True, "ambient_temperature_c": 28.4, "humidity_pct": 57.5},
            "mq2": {"ok": True, "raw_adc": 1180, "adc_max": 4095, "digital_out": 1, "gas_detected": False}
        }
    }

    resp = requests.post(URL, json=payload, headers=HEADERS, timeout=5)
    print(f"[#{seq}] Sent telemetry -> HTTP {resp.status_code}")
    seq += 1
    time.sleep(1.0)`;

  // The exact production firmware from the repo (bundled at build time)
  const esp32Snippet = esp32FirmwareSource;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-3xl rounded-2xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150 my-8">

        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-slate-900 text-base">Live Mode: Demo Code & Hardware Ingestion</h3>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-2xs font-bold text-emerald-800">
                  Target: 3.110.44.14
                </span>
              </div>
              <p className="text-2xs text-slate-500">
                Stream simulated hardware directly into the AWS backend, or copy production firmware & scripts.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="mt-4 flex border-b border-slate-200 gap-1 text-xs font-semibold">
          <button
            onClick={() => setActiveTab('simulator')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 transition-all ${
              activeTab === 'simulator'
                ? 'border-emerald-600 text-emerald-700 font-bold bg-emerald-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
            <span>Interactive Live Simulator</span>
            {isStreaming && (
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('esp32')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 transition-all ${
              activeTab === 'esp32'
                ? 'border-cyan-600 text-cyan-700 font-bold bg-cyan-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Cpu className="h-3.5 w-3.5 text-cyan-600" />
            <span>ESP32 Arduino Code</span>
          </button>

          <button
            onClick={() => setActiveTab('python')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 transition-all ${
              activeTab === 'python'
                ? 'border-indigo-600 text-indigo-700 font-bold bg-indigo-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Terminal className="h-3.5 w-3.5 text-indigo-600" />
            <span>Python Simulator</span>
          </button>

          <button
            onClick={() => setActiveTab('curl')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 transition-all ${
              activeTab === 'curl'
                ? 'border-amber-600 text-amber-700 font-bold bg-amber-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Code2 className="h-3.5 w-3.5 text-amber-600" />
            <span>cURL Command</span>
          </button>
        </div>

        {/* Tab 1: Interactive Live API Simulator */}
        {activeTab === 'simulator' && (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs text-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                  <Radio className="h-4 w-4 text-emerald-600" />
                  Live Hardware Ingestion Feeder
                </span>
                <span className="font-mono text-2xs text-emerald-800 font-semibold bg-emerald-100/80 px-2 py-0.5 rounded-full">
                  POST /api/v1/telemetry
                </span>
              </div>
              <p className="text-2xs text-slate-600">
                Send real physical scenario payloads over HTTP into the live AWS EC2 PostgreSQL backend. This allows testing the complete live end-to-end pipeline before connecting your physical ESP32.
              </p>
            </div>

            {/* Scenario Selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Select Test Scenario:</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {DEMO_SCENARIOS.map(sc => (
                  <button
                    key={sc.id}
                    onClick={() => setSelectedScenario(sc.id)}
                    className={`text-left p-2.5 rounded-xl border transition-all ${
                      selectedScenario === sc.id
                        ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500 font-medium'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="font-bold text-slate-900">{sc.name}</div>
                    <div className="text-2xs text-slate-500 line-clamp-1 mt-0.5">{sc.description}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                onClick={handleSendSinglePacket}
                disabled={isSending}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2 text-xs shadow-xs transition-colors disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{isSending ? 'Sending to AWS...' : 'Inject 1 Live Telemetry Packet'}</span>
              </button>

              <button
                onClick={toggleContinuousStream}
                className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-all shadow-xs ${
                  isStreaming
                    ? 'bg-rose-600 hover:bg-rose-700 text-white animate-pulse'
                    : 'bg-slate-900 hover:bg-slate-800 text-white'
                }`}
              >
                {isStreaming ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Stop Virtual Stream</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Start Virtual Stream (1s)</span>
                  </>
                )}
              </button>

              {packetsSentCount > 0 && (
                <div className="flex items-center gap-1 text-2xs font-mono font-bold text-emerald-800 bg-emerald-100 px-2.5 py-1.5 rounded-lg border border-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{packetsSentCount} packet{packetsSentCount > 1 ? 's' : ''} ingested live</span>
                </div>
              )}
            </div>

            {/* Response Console */}
            {lastResponse && (
              <div className="rounded-xl border border-slate-200 bg-slate-900 p-3 text-slate-100 font-mono text-2xs space-y-1 shadow-inner">
                <div className="flex items-center justify-between text-slate-400 border-b border-slate-800 pb-1">
                  <span>Backend AWS EC2 Response:</span>
                  <span className="text-emerald-400">HTTP 201 Created</span>
                </div>
                <pre className="overflow-x-auto text-emerald-300 max-h-32">
                  {JSON.stringify(lastResponse, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: ESP32 Arduino C++ Code */}
        {activeTab === 'esp32' && (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">
                Production firmware sketch (<code className="font-mono text-cyan-700">esp32_fanguard.ino</code>)
              </span>
              <button
                onClick={() => copyToClipboard(esp32Snippet, 'esp32')}
                className="flex items-center gap-1 text-2xs font-bold text-cyan-700 hover:text-cyan-900 bg-cyan-50 px-2.5 py-1 rounded-lg border border-cyan-200 transition-colors"
              >
                {copiedTab === 'esp32' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy C++ Sketch</span>
                  </>
                )}
              </button>
            </div>
            <pre className="rounded-xl border border-slate-200 bg-slate-900 p-3.5 text-slate-100 font-mono text-2xs overflow-x-auto max-h-80 shadow-inner">
              {esp32Snippet}
            </pre>
          </div>
        )}

        {/* Tab 3: Python Simulator */}
        {activeTab === 'python' && (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">
                Standalone Python Simulator script (<code className="font-mono text-indigo-700">scripts/simulate_esp32_live.py</code>)
              </span>
              <button
                onClick={() => copyToClipboard(pythonSnippet, 'python')}
                className="flex items-center gap-1 text-2xs font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200 transition-colors"
              >
                {copiedTab === 'python' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Python Code</span>
                  </>
                )}
              </button>
            </div>
            <div className="rounded-lg bg-slate-100 p-2 text-2xs font-mono text-slate-700">
              Run locally: <span className="text-indigo-700 font-bold">python scripts/simulate_esp32_live.py --scenario imbalance</span>
            </div>
            <pre className="rounded-xl border border-slate-200 bg-slate-900 p-3.5 text-slate-100 font-mono text-2xs overflow-x-auto max-h-72 shadow-inner">
              {pythonSnippet}
            </pre>
          </div>
        )}

        {/* Tab 4: cURL */}
        {activeTab === 'curl' && (
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">
                Terminal cURL Telemetry Post Command
              </span>
              <button
                onClick={() => copyToClipboard(curlSnippet, 'curl')}
                className="flex items-center gap-1 text-2xs font-bold text-amber-700 hover:text-amber-900 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200 transition-colors"
              >
                {copiedTab === 'curl' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy cURL Command</span>
                  </>
                )}
              </button>
            </div>
            <pre className="rounded-xl border border-slate-200 bg-slate-900 p-3.5 text-amber-300 font-mono text-2xs overflow-x-auto max-h-72 shadow-inner">
              {curlSnippet}
            </pre>
          </div>
        )}

        {/* Modal Footer */}
        <div className="mt-5 border-t border-slate-100 pt-3 flex items-center justify-between text-2xs text-slate-500">
          <div className="flex items-center gap-1">
            <Info className="h-3.5 w-3.5 text-slate-400" />
            <span>Telemetry streams to PostgreSQL database table <code>fanguard_telemetry</code>.</span>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-100 hover:bg-slate-200 px-3 py-1.5 font-semibold text-slate-700 transition-colors"
          >
            Close
          </button>
        </div>

      </div>
    </div>
  );
};
