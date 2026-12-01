import React from 'react';
import { FanGuardTelemetry, DataSourceMode, ConnectionHealth, FanGuardHealthStatus } from '../../types/fanguard';
import { Cpu, Wifi, WifiOff, Clock, Activity, ShieldCheck, AlertTriangle, ShieldAlert, Sparkles, Radio } from 'lucide-react';

const formatUptime = (s: number): string => {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
};

export interface DeviceOverviewCardProps {
  telemetry: FanGuardTelemetry | null;
  mode: DataSourceMode;
  connectionHealth: ConnectionHealth;
  healthStatus: FanGuardHealthStatus;
  lastUpdatedTime: string;
  deviceId: string;
}

export const DeviceOverviewCard: React.FC<DeviceOverviewCardProps> = ({
  telemetry,
  mode,
  connectionHealth,
  healthStatus,
  lastUpdatedTime,
  deviceId
}) => {
  const isDemo = mode === 'DEMO';
  const isOffline = connectionHealth === 'offline' || healthStatus === 'DEVICE OFFLINE';

  const getConnectionBadge = () => {
    if (isDemo) {
      return {
        bg: 'bg-amber-100 text-amber-800 border-amber-300',
        dot: 'bg-amber-500',
        text: 'SIMULATED LINK'
      };
    }
    if (connectionHealth === 'online') {
      return {
        bg: 'bg-emerald-100 text-emerald-800 border-emerald-300',
        dot: 'bg-emerald-500 animate-ping',
        text: 'ESP32 ONLINE'
      };
    }
    if (connectionHealth === 'stale') {
      return {
        bg: 'bg-amber-100 text-amber-800 border-amber-300',
        dot: 'bg-amber-500',
        text: 'DATA STALE'
      };
    }
    return {
      bg: 'bg-rose-100 text-rose-800 border-rose-300',
      dot: 'bg-rose-500',
      text: 'ESP32 OFFLINE'
    };
  };

  const getHealthBadge = () => {
    switch (healthStatus) {
      case 'NORMAL':
        return {
          bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          icon: ShieldCheck,
          label: 'NOMINAL OPERATION',
          desc: 'Vibration metrics match healthy baseline.'
        };
      case 'WATCH':
        return {
          bg: 'bg-amber-50 text-amber-700 border-amber-200',
          icon: AlertTriangle,
          label: 'WATCH CONDITION',
          desc: 'Transient elevated vibration observed.'
        };
      case 'ABNORMAL':
        return {
          bg: 'bg-rose-50 text-rose-700 border-rose-200',
          icon: ShieldAlert,
          label: 'PERSISTENT ANOMALY',
          desc: 'Vibration deviation sustained over consecutive windows.'
        };
      case 'DEVICE OFFLINE':
        return {
          bg: 'bg-slate-100 text-slate-700 border-slate-200',
          icon: WifiOff,
          label: 'DEVICE OFFLINE',
          desc: 'No telemetry packets received within freshness timeout.'
        };
      default:
        return {
          bg: 'bg-blue-50 text-blue-700 border-blue-200',
          icon: Activity,
          label: 'INSUFFICIENT DATA',
          desc: 'Awaiting initial baseline calibration.'
        };
    }
  };

  const connBadge = getConnectionBadge();
  const healthBadge = getHealthBadge();
  const HealthIcon = healthBadge.icon;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition-all">
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        
        {/* Device Identity */}
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <Cpu className="h-6 w-6 text-cyan-600" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">{deviceId}</h2>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${connBadge.bg}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${connBadge.dot}`}></span>
                {connBadge.text}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Ceiling Fan Motor Canopy Node • ESP32 DevKit V1
              {telemetry?.meta?.firmware && <> • fw <span className="font-mono">{telemetry.meta.firmware}</span></>}
              {telemetry?.meta?.uptime_s != null && <> • up {formatUptime(telemetry.meta.uptime_s)}</>}
            </p>
          </div>
        </div>

        {/* Operational Status Pill */}
        <div className="flex items-center gap-3">
          <div className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 ${healthBadge.bg}`}>
            <HealthIcon className="h-5 w-5" />
            <div>
              <div className="text-xs font-bold uppercase tracking-wider">{healthBadge.label}</div>
              <div className="text-2xs opacity-80">{healthBadge.desc}</div>
            </div>
          </div>
        </div>

      </div>

      {/* Grid of Key Metadata */}
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
        
        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Monitoring Mode</span>
          <div className="mt-1 flex items-center gap-1.5 font-bold text-slate-800">
            {isDemo ? (
              <>
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span className="text-amber-700 font-semibold">DEMO (Simulated)</span>
              </>
            ) : (
              <>
                <Radio className="h-3.5 w-3.5 text-emerald-600" />
                <span className="text-emerald-700 font-semibold">LIVE (ESP32 Stream)</span>
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Last Telemetry Packet</span>
          <div className="mt-1 flex items-center gap-1.5 font-bold text-slate-800">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span>{telemetry?.timestamp ? new Date(telemetry.timestamp).toLocaleTimeString() : lastUpdatedTime}</span>
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Sequence Counter</span>
          <div className="mt-1 font-mono font-bold text-slate-800">
            #{telemetry?.sequence ?? '---'}
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Connectivity Freshness</span>
          <div className="mt-1 flex items-center gap-1.5 font-bold">
            {isOffline ? (
              <span className="text-rose-600">STALE / NO SIGNAL</span>
            ) : (
              <span className="text-emerald-600">
                {telemetry?.data_age_ms != null ? `${Math.max(0, Math.round(telemetry.data_age_ms / 1000))}s old` : 'ONLINE'}
                {telemetry?.meta?.wifi_rssi_dbm != null && (
                  <span className="ml-1.5 font-mono text-slate-500">{telemetry.meta.wifi_rssi_dbm} dBm</span>
                )}
              </span>
            )}
          </div>
        </div>

      </div>
    </div>
  );
};

