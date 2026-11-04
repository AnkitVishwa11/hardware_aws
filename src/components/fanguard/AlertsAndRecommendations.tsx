import React from 'react';
import { FanGuardAlert } from '../../types/fanguard';
import { 
  AlertTriangle, 
  ShieldCheck, 
  ShieldAlert, 
  Info, 
  CheckCircle, 
  Clock, 
  ArrowRight,
  PowerOff
} from 'lucide-react';

export interface AlertsAndRecommendationsProps {
  alerts: FanGuardAlert[];
  onAcknowledgeAlert: (alertId: string) => void;
}

export const AlertsAndRecommendations: React.FC<AlertsAndRecommendationsProps> = ({
  alerts,
  onAcknowledgeAlert
}) => {
  const getSeverityBadge = (severity: string) => {
    switch (severity) {
      case 'CRITICAL':
        return {
          bg: 'bg-rose-100 text-rose-800 border-rose-300',
          icon: ShieldAlert,
          label: 'CRITICAL ANOMALY'
        };
      case 'WARNING':
      case 'WATCH':
        return {
          bg: 'bg-amber-100 text-amber-800 border-amber-300',
          icon: AlertTriangle,
          label: 'WATCH / ELEVATED'
        };
      case 'INFO':
      default:
        return {
          bg: 'bg-cyan-100 text-cyan-800 border-cyan-300',
          icon: Info,
          label: 'SYSTEM INFO'
        };
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">Alerts & Actionable Recommendations</h3>
            <p className="text-2xs text-slate-500">Persistent anomaly logs and safety protocols</p>
          </div>
        </div>

        <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
          {alerts.filter(a => a.status === 'ACTIVE').length} Active Alerts
        </span>
      </div>

      {/* Safety Banner */}
      <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-slate-900 text-white p-3.5 text-xs">
        <PowerOff className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
        <div>
          <span className="font-bold text-amber-400">CRITICAL SAFETY DIRECTIVE:</span> Never attempt to touch, clean, or inspect a ceiling fan while it is moving or energized. Always switch off power at the wall switch or main breaker and wait until all blades have completely halted before physical inspection.
        </div>
      </div>

      {/* Alerts Timeline List */}
      <div className="mt-4 divide-y divide-slate-100">
        {alerts.length === 0 ? (
          <div className="py-8 text-center text-slate-400 text-xs">
            <ShieldCheck className="h-8 w-8 mx-auto text-emerald-500 mb-2 opacity-60" />
            No active or historical alerts. Fan operating within healthy limits.
          </div>
        ) : (
          alerts.map(alert => {
            const badge = getSeverityBadge(alert.severity);
            const SeverityIcon = badge.icon;
            const isAcknowledged = alert.status === 'ACKNOWLEDGED';

            return (
              <div key={alert.id} className="py-4 first:pt-2 last:pb-2 flex flex-col md:flex-row md:items-start justify-between gap-4">
                
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${badge.bg}`}>
                    <SeverityIcon className="h-4 w-4" />
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-md px-2 py-0.5 text-2xs font-bold border ${badge.bg}`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-2xs text-slate-400">
                        {alert.id}
                      </span>
                      <span className="text-2xs text-slate-400 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {new Date(alert.timestamp).toLocaleTimeString()}
                      </span>
                      {isAcknowledged && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-2xs font-semibold text-slate-600">
                          Acknowledged
                        </span>
                      )}
                    </div>

                    <p className="text-xs font-bold text-slate-900">
                      {alert.message}
                    </p>

                    <div className="flex items-start gap-1.5 text-2xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-100 mt-1">
                      <ArrowRight className="h-3.5 w-3.5 text-cyan-600 shrink-0 mt-0.5" />
                      <div>
                        <strong>Recommended Protocol: </strong>
                        <span>{alert.recommendation}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 text-2xs text-slate-400 pt-0.5">
                      <span>Observed Deviation: <strong>{alert.observed_deviation_pct > 0 ? '+' : ''}{alert.observed_deviation_pct.toFixed(1)}%</strong></span>
                      <span>Vibration RMS: <strong>{alert.vibration_rms_ms2.toFixed(4)} m/s²</strong></span>
                      {alert.duration_abnormal_seconds > 0 && (
                        <span>Abnormal Duration: <strong>{alert.duration_abnormal_seconds}s</strong></span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Acknowledgement Action */}
                {!isAcknowledged && (
                  <button
                    onClick={() => onAcknowledgeAlert(alert.id)}
                    className="shrink-0 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors shadow-2xs"
                  >
                    Acknowledge
                  </button>
                )}

              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

