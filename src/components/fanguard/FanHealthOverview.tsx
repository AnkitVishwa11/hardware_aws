import React from 'react';
import { FanGuardHealthStatus, FanGuardTelemetry } from '../../types/fanguard';
import { ShieldCheck, AlertTriangle, ShieldAlert, WifiOff, Activity, Info, ArrowUpRight } from 'lucide-react';

export interface FanHealthOverviewProps {
  status: FanGuardHealthStatus;
  telemetry: FanGuardTelemetry | null;
  baselineRms: number;
  deviationPct: number | null;
}

export const FanHealthOverview: React.FC<FanHealthOverviewProps> = ({
  status,
  telemetry,
  baselineRms,
  deviationPct
}) => {
  const getStatusConfig = () => {
    switch (status) {
      case 'NORMAL':
        return {
          title: 'NORMAL OPERATION',
          badgeBg: 'bg-emerald-100 text-emerald-800 border-emerald-300',
          containerBg: 'bg-gradient-to-br from-emerald-500/5 via-emerald-500/10 to-teal-500/5 border-emerald-200',
          icon: ShieldCheck,
          iconColor: 'text-emerald-600',
          explanation: 'The dynamic vibration RMS measured by the MPU6050 is within the configured ±20% provisional tolerance of the healthy baseline. Ceiling fan mechanical balance is stable.',
          action: 'Continue continuous monitoring. No physical maintenance required.'
        };
      case 'WATCH':
        return {
          title: 'WATCH – PROVISIONAL ELEVATION',
          badgeBg: 'bg-amber-100 text-amber-800 border-amber-300',
          containerBg: 'bg-gradient-to-br from-amber-500/5 via-amber-500/10 to-orange-500/5 border-amber-200',
          icon: AlertTriangle,
          iconColor: 'text-amber-600',
          explanation: `Dynamic vibration RMS has exceeded the provisional warning threshold (${deviationPct !== null && deviationPct > 0 ? '+' : ''}${deviationPct?.toFixed(1)}% above baseline). However, it has not yet persisted across the required 3 consecutive windows to classify as an abnormal fault.`,
          action: 'Observe operating behavior over the next few minutes. Check if vibration stabilizes at current speed.'
        };
      case 'ABNORMAL':
        return {
          title: 'ABNORMAL – PERSISTENT ANOMALY',
          badgeBg: 'bg-rose-100 text-rose-800 border-rose-300',
          containerBg: 'bg-gradient-to-br from-rose-500/5 via-rose-500/10 to-red-500/5 border-rose-200',
          icon: ShieldAlert,
          iconColor: 'text-rose-600',
          explanation: `Persistent dynamic vibration deviation has been confirmed across 3 or more consecutive 1-second sampling windows (${deviationPct !== null && deviationPct > 0 ? '+' : ''}${deviationPct?.toFixed(1)}% above healthy baseline).`,
          action: 'Safety recommendation: Switch off power to the fan, wait until blades come to a complete standstill, and inspect mounting bracket and blade alignment.'
        };
      case 'DEVICE OFFLINE':
        return {
          title: 'DEVICE OFFLINE / DISCONNECTED',
          badgeBg: 'bg-slate-200 text-slate-800 border-slate-300',
          containerBg: 'bg-slate-50 border-slate-200',
          icon: WifiOff,
          iconColor: 'text-slate-500',
          explanation: 'No telemetry packets have been received from the ESP32 within the freshness timeout (15 seconds). The device may be unpowered, disconnected from Wi-Fi, or the backend service is unreachable.',
          action: 'Verify ESP32 power connection, Wi-Fi router link, and ensure backend API server is running.'
        };
      default:
        return {
          title: 'INSUFFICIENT DATA',
          badgeBg: 'bg-blue-100 text-blue-800 border-blue-300',
          containerBg: 'bg-blue-50/50 border-blue-200',
          icon: Activity,
          iconColor: 'text-blue-600',
          explanation: 'Baseline calibration has not yet been completed, or sample count is below the minimum threshold required for statistical RMS variance evaluation.',
          action: 'Perform a 30-second healthy baseline calibration with fan running at normal steady speed.'
        };
    }
  };

  const config = getStatusConfig();
  const StatusIcon = config.icon;
  const currentRms = telemetry?.sensors.mpu6050.vibration_rms_ms2 ?? 0;

  return (
    <div className={`rounded-2xl border p-5 sm:p-6 shadow-xs transition-all ${config.containerBg}`}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-black/5 pb-4">
        
        {/* Status Header */}
        <div className="flex items-center gap-3">
          <div className={`flex h-12 w-12 items-center justify-center rounded-xl bg-white shadow-xs ${config.iconColor}`}>
            <StatusIcon className="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">System Health Diagnosis</span>
              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold border ${config.badgeBg}`}>
                {config.title}
              </span>
            </div>
            <h2 className="text-lg font-black text-slate-900 mt-0.5">
              {status === 'NORMAL' && 'Ceiling Fan Operating Nominally'}
              {status === 'WATCH' && 'Elevated Vibration Detected (Observation Mode)'}
              {status === 'ABNORMAL' && 'Sustained Mechanical Vibration Anomaly'}
              {status === 'DEVICE OFFLINE' && 'Hardware Link Unavailable'}
              {status === 'INSUFFICIENT DATA' && 'Awaiting Baseline Reference'}
            </h2>
          </div>
        </div>

        {/* Quantitative Deviation Metric */}
        <div className="flex items-center gap-4 bg-white/80 rounded-xl p-3 border border-black/5 shadow-2xs">
          <div>
            <div className="text-2xs uppercase text-slate-400 font-bold">Relative Deviation</div>
            <div className="text-xl font-black text-slate-900">
              {status === 'DEVICE OFFLINE' || deviationPct === null ? '---' : `${deviationPct > 0 ? '+' : ''}${deviationPct.toFixed(1)}%`}
            </div>
          </div>
          <div className="border-l border-slate-200 pl-4">
            <div className="text-2xs uppercase text-slate-400 font-bold">Current vs Baseline RMS</div>
            <div className="font-mono text-xs font-bold text-slate-700">
              {status === 'DEVICE OFFLINE' ? '---' : `${currentRms.toFixed(4)} / ${baselineRms.toFixed(4)} m/s²`}
            </div>
          </div>
        </div>

      </div>

      {/* Diagnostic Explanation and Cautious Next Steps */}
      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        
        <div className="rounded-xl bg-white/70 p-4 border border-black/5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Info className="h-3.5 w-3.5 text-cyan-600" />
            <span>Diagnostic Rationale</span>
          </div>
          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
            {config.explanation}
          </p>
        </div>

        <div className="rounded-xl bg-white/70 p-4 border border-black/5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <ArrowUpRight className="h-3.5 w-3.5 text-indigo-600" />
            <span>Evidence-Based Next Step</span>
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-700 leading-relaxed">
            {config.action}
          </p>
        </div>

      </div>

      {/* Experimental Evaluation Formula Footnote */}
      <div className="mt-3 text-2xs text-slate-400 text-right">
        Formula: <code className="bg-white/60 px-1 py-0.5 rounded text-slate-600">deviation% = ((RMS - Baseline) / max(Baseline, 0.010)) × 100</code> • 3-Window Persistence Required
      </div>
    </div>
  );
};

