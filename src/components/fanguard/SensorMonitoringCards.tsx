import React from 'react';
import { FanGuardTelemetry } from '../../types/fanguard';
import {
  Activity,
  Thermometer,
  Droplets,
  Wind,
  TrendingUp,
  Info,
  RotateCw,
  Cpu
} from 'lucide-react';

export interface SensorMonitoringCardsProps {
  telemetry: FanGuardTelemetry | null;
  isOffline: boolean;
}

/** Formats a reading, or '---' when offline / not reported. */
const fmt = (v: number | null | undefined, digits: number, hidden: boolean, signed = false): string => {
  if (hidden || v === null || v === undefined) return '---';
  return `${signed && v > 0 ? '+' : ''}${v.toFixed(digits)}`;
};

const SensorStateBadge: React.FC<{ ok: boolean | undefined; hidden: boolean; okClass: string }> = ({ ok, hidden, okClass }) => {
  if (hidden) {
    return <span className="text-2xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">No data</span>;
  }
  if (ok === false) {
    return <span className="text-2xs font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">Read error</span>;
  }
  return <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full border ${okClass}`}>Active</span>;
};

export const SensorMonitoringCards: React.FC<SensorMonitoringCardsProps> = ({
  telemetry,
  isOffline
}) => {
  const mpu = telemetry?.sensors.mpu6050;
  const dht = telemetry?.sensors.dht11;
  const mq = telemetry?.sensors.mq2;

  const baseline = mpu?.healthy_baseline_ms2 ?? null;
  const rms = mpu?.vibration_rms_ms2 ?? null;
  const peak = mpu?.vibration_peak_ms2 ?? null;
  const devPct = mpu?.deviation_pct ?? null;

  const hideMpu = isOffline || !mpu;
  const hideDht = isOffline || !dht;
  const hideMq = isOffline || !mq;

  const adcMax = mq?.adc_max ?? 4095;
  const gasDetected = mq?.gas_detected ?? null;

  const getDevColor = (pct: number | null) => {
    if (pct === null) return 'text-slate-500 bg-slate-50 border-slate-200';
    if (pct >= 50) return 'text-rose-600 bg-rose-50 border-rose-200';
    if (pct >= 20) return 'text-amber-600 bg-amber-50 border-amber-200';
    if (pct <= -20) return 'text-blue-600 bg-blue-50 border-blue-200';
    return 'text-emerald-600 bg-emerald-50 border-emerald-200';
  };

  return (
    <div className="space-y-6">

      {/* 1. Primary Operational Sensor: MPU6050 Vibration Analysis */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-100 text-cyan-700">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">MPU6050 6-DOF IMU Vibration Analyzer</h3>
              <p className="text-2xs text-slate-500">I2C 0x68 (SDA: GPIO 25, SCL: GPIO 26) • Gravity-removed dynamic acceleration • 100 Hz, 1 s window</p>
            </div>
          </div>
          <SensorStateBadge ok={mpu?.ok} hidden={hideMpu} okClass="bg-cyan-50 text-cyan-700 border-cyan-200" />
        </div>

        {/* Vibration Metrics Grid */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4">

          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Vibration RMS</span>
              <span className="text-2xs font-mono">m/s²</span>
            </div>
            <div className="mt-1 text-2xl font-black text-slate-900">
              {fmt(rms, 4, hideMpu)}
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              Window dynamic acceleration
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Vibration Peak</span>
              <span className="text-2xs font-mono">m/s²</span>
            </div>
            <div className="mt-1 text-2xl font-black text-slate-800">
              {fmt(peak, 4, hideMpu)}
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              Crest factor: {rms && peak ? `${(peak / rms).toFixed(2)}x` : '---'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Healthy Baseline</span>
              <span className="text-2xs font-mono">m/s²</span>
            </div>
            <div className="mt-1 text-2xl font-black text-cyan-700">
              {baseline !== null ? baseline.toFixed(4) : 'Learning'}
            </div>
            <div className="mt-1 text-2xs text-cyan-600 font-medium">
              {baseline !== null ? 'Calibrated reference' : 'Auto-learning from live data'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Deviation from Baseline</span>
              <TrendingUp className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <div className="mt-1">
              <span className={`inline-block rounded-lg px-2.5 py-1 text-lg font-black border ${getDevColor(devPct)}`}>
                {devPct === null || hideMpu ? '---' : `${fmt(devPct, 1, false, true)}%`}
              </span>
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              {devPct === null ? 'Awaiting baseline' : (devPct >= 20 ? 'Above normal tolerance' : 'Within normal bounds')}
            </div>
          </div>

        </div>

        {/* Raw IMU vectors: acceleration (window mean, includes gravity) + gyro + die temp */}
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl bg-slate-900 text-white p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400 border-b border-slate-800 pb-2">
              <span>Acceleration, window mean (m/s²)</span>
              <span className="text-2xs">Includes gravity / tilt</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div>
                <span className="text-2xs text-slate-400 block">X</span>
                <span className="font-mono text-sm font-bold text-cyan-400">{fmt(mpu?.accel_x_ms2, 3, hideMpu, true)}</span>
              </div>
              <div>
                <span className="text-2xs text-slate-400 block">Y</span>
                <span className="font-mono text-sm font-bold text-sky-400">{fmt(mpu?.accel_y_ms2, 3, hideMpu, true)}</span>
              </div>
              <div>
                <span className="text-2xs text-slate-400 block">Z</span>
                <span className="font-mono text-sm font-bold text-indigo-400">{fmt(mpu?.accel_z_ms2, 3, hideMpu, true)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-900 text-white p-3.5">
            <div className="flex items-center justify-between text-xs text-slate-400 border-b border-slate-800 pb-2">
              <span className="flex items-center gap-1.5"><RotateCw className="h-3.5 w-3.5" /> Gyroscope (°/s)</span>
              <span className="flex items-center gap-1 text-2xs">
                <Cpu className="h-3 w-3" /> Die temp: <span className="font-mono text-slate-200">{fmt(mpu?.die_temperature_c, 1, hideMpu)}°C</span>
              </span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div>
                <span className="text-2xs text-slate-400 block">X</span>
                <span className="font-mono text-sm font-bold text-emerald-400">{fmt(mpu?.gyro_x_dps, 2, hideMpu, true)}</span>
              </div>
              <div>
                <span className="text-2xs text-slate-400 block">Y</span>
                <span className="font-mono text-sm font-bold text-teal-400">{fmt(mpu?.gyro_y_dps, 2, hideMpu, true)}</span>
              </div>
              <div>
                <span className="text-2xs text-slate-400 block">Z</span>
                <span className="font-mono text-sm font-bold text-lime-400">{fmt(mpu?.gyro_z_dps, 2, hideMpu, true)}</span>
              </div>
            </div>
          </div>
        </div>

      </div>

      {/* 2. Environmental Sensors: DHT11 & MQ */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

        {/* DHT11 Motor Heat Card (sensor mounted at the motor) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                <Thermometer className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">DHT11 Motor Heat Sensor</h3>
                <p className="text-2xs text-slate-500">Mounted at the motor • GPIO 4 • read every 2 s</p>
              </div>
            </div>
            <SensorStateBadge ok={dht?.ok} hidden={hideDht} okClass="bg-emerald-50 text-emerald-700 border-emerald-200" />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4">

            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Motor Temperature</span>
                <Thermometer className="h-3.5 w-3.5 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900">
                {fmt(dht?.ambient_temperature_c, 1, hideDht)}{dht?.ambient_temperature_c != null && !hideDht ? '°C' : ''}
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                Air at the motor housing
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Relative Humidity</span>
                <Droplets className="h-3.5 w-3.5 text-sky-500" />
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900">
                {fmt(dht?.humidity_pct, 1, hideDht)}{dht?.humidity_pct != null && !hideDht ? '%' : ''}
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                Humidity at the motor
              </div>
            </div>

          </div>

          <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50/70 p-2.5 text-2xs text-amber-800 border border-amber-200/60">
            <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <span>
              <strong>Motor heat:</strong> the DHT11 sits at the motor and tracks how hot it runs. It reads the air at the motor housing, so it lags behind the winding temperature, and it is rated up to 50 °C.
            </span>
          </div>
        </div>

        {/* MQ Gas Sensor (Flying-Fish module: analog AO + comparator DO) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                <Wind className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">MQ Gas / Smoke Sensor</h3>
                <p className="text-2xs text-slate-500">AO: GPIO 34 (ADC1, 12-bit) • DO: GPIO 27</p>
              </div>
            </div>
            <SensorStateBadge ok={mq?.ok} hidden={hideMq} okClass="bg-indigo-50 text-indigo-700 border-indigo-200" />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4">

            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Analog (AO)</span>
                <span className="text-2xs font-mono">0-{adcMax}</span>
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900">
                {hideMq || mq?.raw_adc == null ? '---' : mq.raw_adc}
              </div>
              <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all"
                  style={{ width: `${hideMq ? 0 : Math.min(100, mq?.level_pct ?? 0)}%` }}
                />
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                {hideMq || mq?.level_pct == null ? 'Uncalibrated ADC counts' : `${mq.level_pct.toFixed(1)}% of full scale (uncalibrated)`}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Digital (DO) Alarm</span>
                <Activity className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="mt-1">
                {hideMq || gasDetected === null ? (
                  <span className="inline-block px-2 py-0.5 rounded-md text-xs font-bold bg-slate-100 text-slate-500">---</span>
                ) : (
                  <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-bold ${
                    gasDetected ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    {gasDetected ? 'GAS DETECTED' : 'CLEAR'}
                  </span>
                )}
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                DO pin level: <span className="font-mono">{hideMq || mq?.digital_out == null ? '-' : (mq.digital_out ? 'HIGH' : 'LOW')}</span> • threshold set by module potentiometer
              </div>
            </div>

          </div>

          <div className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 p-2.5 text-2xs text-slate-600 border border-slate-200">
            <Info className="h-4 w-4 shrink-0 text-slate-500 mt-0.5" />
            <span>
              <strong>Gas and smoke:</strong> the MQ sensor watches for gas or smoke near the motor. It is uncalibrated: the alarm threshold is set with the potentiometer on the module.
            </span>
          </div>
        </div>

      </div>

    </div>
  );
};
