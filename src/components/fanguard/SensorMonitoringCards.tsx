import React from 'react';
import { FanGuardTelemetry } from '../../types/fanguard';
import { 
  Activity, 
  Thermometer, 
  Droplets, 
  Wind, 
  Gauge, 
  Zap, 
  HelpCircle, 
  AlertCircle,
  TrendingUp,
  Info
} from 'lucide-react';

export interface SensorMonitoringCardsProps {
  telemetry: FanGuardTelemetry | null;
  isOffline: boolean;
}

export const SensorMonitoringCards: React.FC<SensorMonitoringCardsProps> = ({
  telemetry,
  isOffline
}) => {
  const mpu = telemetry?.sensors.mpu6050;
  const dht = telemetry?.sensors.dht11;
  const mq = telemetry?.sensors.mq2;

  const baseline = mpu?.healthy_baseline_ms2 ?? 0.030;
  const rms = mpu?.vibration_rms_ms2 ?? 0;
  const peak = mpu?.vibration_peak_ms2 ?? 0;
  const devPct = mpu?.deviation_pct ?? 0;

  const getDevColor = (pct: number) => {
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
              <p className="text-2xs text-slate-500">I2C (SDA: GPIO 21, SCL: GPIO 22) • Dynamic AC Acceleration • 100 Hz Sample Window</p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full bg-cyan-50 px-2.5 py-0.5 text-xs font-semibold text-cyan-700 border border-cyan-200">
            Primary Vibration Engine
          </span>
        </div>

        {/* Vibration Metrics Grid */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
          
          {/* Vibration RMS */}
          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Vibration RMS</span>
              <span className="text-2xs font-mono">m/s²</span>
            </div>
            <div className="mt-1 text-2xl font-black text-slate-900">
              {isOffline || !mpu ? '---' : mpu.vibration_rms_ms2.toFixed(4)}
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              Window dynamic acceleration
            </div>
          </div>

          {/* Vibration Peak */}
          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Vibration Peak</span>
              <span className="text-2xs font-mono">m/s²</span>
            </div>
            <div className="mt-1 text-2xl font-black text-slate-800">
              {isOffline || !mpu ? '---' : peak.toFixed(4)}
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              Crest factor: {(rms > 0 ? (peak / rms).toFixed(2) : '1.00')}x
            </div>
          </div>

          {/* Healthy Baseline */}
          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Healthy Baseline</span>
              <span className="text-2xs font-mono">m/s²</span>
            </div>
            <div className="mt-1 text-2xl font-black text-cyan-700">
              {baseline.toFixed(4)}
            </div>
            <div className="mt-1 text-2xs text-cyan-600 font-medium">
              Calibrated reference
            </div>
          </div>

          {/* Deviation Percentage */}
          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Deviation from Baseline</span>
              <TrendingUp className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <div className="mt-1">
              <span className={`inline-block rounded-lg px-2.5 py-1 text-lg font-black border ${getDevColor(devPct)}`}>
                {isOffline || !mpu ? '---' : `${devPct > 0 ? '+' : ''}${devPct.toFixed(1)}%`}
              </span>
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              {devPct >= 20 ? 'Above normal tolerance' : 'Within normal bounds'}
            </div>
          </div>

        </div>

        {/* 3-Axis Raw Static Acceleration (Includes Gravity & Tilt) */}
        <div className="mt-4 rounded-xl bg-slate-900 text-white p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400 border-b border-slate-800 pb-2">
            <span>Static 3-Axis Vector (m/s²)</span>
            <span className="text-2xs">Gravity bias stripped in DSP RMS calculation</span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div>
              <span className="text-2xs text-slate-400 block">X-Axis</span>
              <span className="font-mono text-sm font-bold text-cyan-400">
                {isOffline || !mpu ? '---' : `${mpu.accel_x_ms2 > 0 ? '+' : ''}${mpu.accel_x_ms2.toFixed(3)}`}
              </span>
            </div>
            <div>
              <span className="text-2xs text-slate-400 block">Y-Axis</span>
              <span className="font-mono text-sm font-bold text-sky-400">
                {isOffline || !mpu ? '---' : `${mpu.accel_y_ms2 > 0 ? '+' : ''}${mpu.accel_y_ms2.toFixed(3)}`}
              </span>
            </div>
            <div>
              <span className="text-2xs text-slate-400 block">Z-Axis (Vertical)</span>
              <span className="font-mono text-sm font-bold text-indigo-400">
                {isOffline || !mpu ? '---' : `${mpu.accel_z_ms2.toFixed(3)}`}
              </span>
            </div>
          </div>
        </div>

      </div>

      {/* 2. Environmental Sensors: DHT11 & MQ-2 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* DHT11 Ambient Environmental Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                <Thermometer className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">DHT11 Environmental Sensor</h3>
                <p className="text-2xs text-slate-500">Digital Pin: GPIO 4</p>
              </div>
            </div>
            <span className="text-2xs font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              Active
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4">
            
            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Ambient Air Temp</span>
                <Thermometer className="h-3.5 w-3.5 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900">
                {isOffline || !dht ? '---' : `${dht.ambient_temperature_c.toFixed(1)}°C`}
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                Room climate temperature
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Relative Humidity</span>
                <Droplets className="h-3.5 w-3.5 text-sky-500" />
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900">
                {isOffline || !dht ? '---' : `${dht.humidity_pct.toFixed(1)}%`}
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                Ambient moisture level
              </div>
            </div>

          </div>

          {/* Scientific Disclaimer Note */}
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50/70 p-2.5 text-2xs text-amber-800 border border-amber-200/60">
            <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <span>
              <strong>Scientific Notice:</strong> DHT11 measures <em>ambient room air</em> around the fan. This reading is strictly environmental and is <strong>not</strong> the internal ceiling fan motor core temperature.
            </span>
          </div>
        </div>

        {/* MQ-2 Analog Gas & Air Quality Sensor */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                <Wind className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">MQ-2 Gas / VOC Sensor</h3>
                <p className="text-2xs text-slate-500">Analog Pin: GPIO 34 (via 5V➔3.3V Divider)</p>
              </div>
            </div>
            <span className="text-2xs font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
              Experimental
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4">
            
            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Raw ADC Reading</span>
                <span className="text-2xs font-mono">0-1023</span>
              </div>
              <div className="mt-1 text-2xl font-black text-slate-900">
                {isOffline || !mq ? '---' : mq.raw_adc}
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                Uncalibrated ADC counts
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Air Quality Status</span>
                <Activity className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="mt-1">
                <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-bold ${
                  (mq?.raw_adc ?? 0) > 400 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {(mq?.raw_adc ?? 0) > 400 ? 'ELEVATED VOC' : 'NORMAL AIR'}
                </span>
              </div>
              <div className="mt-1 text-2xs text-slate-400">
                Ambient air quality indicator
              </div>
            </div>

          </div>

          {/* Scientific Disclaimer Note */}
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 p-2.5 text-2xs text-slate-600 border border-slate-200">
            <Info className="h-4 w-4 shrink-0 text-slate-500 mt-0.5" />
            <span>
              <strong>Scientific Notice:</strong> MQ-2 is an auxiliary environmental sensor for detecting room air impurities and smoke traces. It is <strong>not</strong> a direct measurement of ceiling fan mechanical health.
            </span>
          </div>
        </div>

      </div>

      {/* 3. Future Hardware Integrations (Strictly Marked "Pending Integration") */}
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/50 p-5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h3 className="font-bold text-slate-700 text-sm">Future Hardware Integrations (Planned Roadmap)</h3>
            <p className="text-2xs text-slate-500">Hardware extensions slated for future revision. Values are not fabricated.</p>
          </div>
          <span className="text-2xs font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
            Pending Physical Integration
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
          
          {/* Fan RPM */}
          <div className="rounded-xl bg-white p-3.5 border border-slate-200 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Blade RPM Speed</span>
              <Gauge className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-2 text-sm font-semibold text-slate-400 italic">
              Pending Integration
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              Optical / Hall-effect sensor planned
            </div>
          </div>

          {/* Motor Current */}
          <div className="rounded-xl bg-white p-3.5 border border-slate-200 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Motor Current (A)</span>
              <Zap className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-2 text-sm font-semibold text-slate-400 italic">
              Pending Integration
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              ACS712 current shunt planned
            </div>
          </div>

          {/* Motor Core Temperature */}
          <div className="rounded-xl bg-white p-3.5 border border-slate-200 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Motor Core Temp (°C)</span>
              <Thermometer className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-2 text-sm font-semibold text-slate-400 italic">
              Pending Integration
            </div>
            <div className="mt-1 text-2xs text-slate-400">
              Embedded stator thermocouple planned
            </div>
          </div>

        </div>
      </div>

    </div>
  );
};

