import React, { useState } from 'react';
import { FanGuardTelemetry, DataSourceMode } from '../../types/fanguard';
import { ShieldCheck, ShieldAlert, ShieldOff, Power, PowerOff, FlaskConical, Info, Loader2 } from 'lucide-react';

const REASON_LABEL: Record<string, string> = {
  SEVERE_VIBRATION: 'Severe vibration (above trip multiple of baseline)',
  ABS_VIBRATION: 'Vibration above absolute limit',
  SELF_TEST: 'Self-test (no fault present)',
  OVERHEAT: 'Motor over-temperature',
  OVERCURRENT: 'Motor over-current'
};

/** Full-width banner shown while the device reports a trip */
export const StopUseBanner: React.FC<{ telemetry: FanGuardTelemetry | null; isOffline: boolean }> = ({ telemetry, isOffline }) => {
  const s = telemetry?.safety;
  if (!s || !s.tripped || isOffline) return null;
  const selfTest = s.reason === 'SELF_TEST';
  return (
    <div className={`rounded-2xl border-2 p-4 sm:p-5 flex items-start gap-3 shadow-sm ${
      selfTest ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-rose-400 bg-rose-50 text-rose-900'
    }`}>
      <PowerOff className={`h-7 w-7 shrink-0 ${selfTest ? 'text-amber-600' : 'text-rose-600 animate-pulse'}`} />
      <div className="space-y-1">
        <div className="text-base sm:text-lg font-black tracking-tight">
          {selfTest ? 'SELF-TEST: fan stopped by the fail-safe, as designed' : 'STOP USE: the fail-safe cut power to the fan'}
        </div>
        <p className="text-xs sm:text-sm">
          {selfTest
            ? 'No fault is present. Press the reset button on the device to restart the fan.'
            : 'Keep the fan switched off at the wall, wait until it stops completely, and inspect the blades and mounting. The fan restarts only when someone presses the reset button on the device.'}
        </p>
        {!selfTest && s.reason && (
          <p className="text-2xs font-semibold opacity-80">Reason reported by the device: {REASON_LABEL[s.reason] || s.reason}</p>
        )}
      </div>
    </div>
  );
};

export interface SafetyPanelProps {
  telemetry: FanGuardTelemetry | null;
  mode: DataSourceMode;
  isOffline: boolean;
  onRequestSelfTest: () => Promise<string>;
}

export const SafetyPanel: React.FC<SafetyPanelProps> = ({ telemetry, mode, isOffline, onRequestSelfTest }) => {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const s = telemetry?.safety ?? null;

  const badge = (() => {
    if (!s) return { text: 'NOT REPORTED', cls: 'bg-slate-100 text-slate-600 border-slate-200', Icon: ShieldOff, note: 'Firmware v2.1 or later reports the fail-safe state.' };
    if (isOffline) return { text: `LAST KNOWN: ${s.state}`, cls: 'bg-slate-100 text-slate-600 border-slate-200', Icon: ShieldOff, note: 'Device offline: the fail-safe keeps running on the ESP32, but this state may be outdated.' };
    switch (s.state) {
      case 'ARMED': return { text: 'ARMED', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', Icon: ShieldCheck, note: 'Watching every 2 s window against the healthy baseline.' };
      case 'LEARNING': return { text: 'ARMED (ABSOLUTE LIMIT)', cls: 'bg-sky-50 text-sky-700 border-sky-200', Icon: ShieldCheck, note: 'No baseline synced yet: only the absolute vibration limit applies.' };
      case 'TRIPPED': return { text: 'TRIPPED', cls: 'bg-rose-50 text-rose-700 border-rose-300', Icon: ShieldAlert, note: 'Motor power is cut and latched until the reset button is pressed.' };
      default: return { text: 'DISABLED', cls: 'bg-slate-100 text-slate-600 border-slate-200', Icon: ShieldOff, note: 'Fail-safe disabled in firmware (ENABLE_FAILSAFE = false).' };
    }
  })();
  const BadgeIcon = badge.Icon;

  const canSelfTest = mode === 'LIVE' && !isOffline && !!s && s.state !== 'TRIPPED' && s.state !== 'DISABLED';

  const handleSelfTest = async () => {
    if (!window.confirm('Run the fail-safe self-test? The ESP32 will cut power to the fan motor until the reset button on the device is pressed.')) return;
    setBusy(true);
    setMessage(await onRequestSelfTest());
    setBusy(false);
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-sm">On-device Fail-safe</h3>
            <p className="text-2xs text-slate-500">Runs on the ESP32 itself: trips even when Wi-Fi or the server is down</p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${badge.cls}`}>
          <BadgeIcon className="h-3.5 w-3.5" />
          {badge.text}
        </span>
      </div>

      <p className="mt-3 text-xs text-slate-600">{badge.note}</p>

      <div className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Motor power</span>
          <div className="mt-1 flex items-center gap-1.5 font-bold">
            {s?.motor_on === false ? (
              <><PowerOff className="h-4 w-4 text-rose-600" /><span className="text-rose-700">OFF (cut)</span></>
            ) : s?.motor_on === true ? (
              <><Power className="h-4 w-4 text-emerald-600" /><span className="text-emerald-700">ON</span></>
            ) : <span className="text-slate-400">---</span>}
          </div>
        </div>
        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Last trip reason</span>
          <div className="mt-1 font-bold text-slate-800">{s?.reason ? (REASON_LABEL[s.reason] || s.reason) : 'None'}</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Trips since boot</span>
          <div className="mt-1 font-mono font-bold text-slate-800">{s?.trip_count ?? '---'}</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-3 border border-slate-100">
          <span className="text-slate-400 font-medium">Trip rule (firmware default)</span>
          <div className="mt-1 font-semibold text-slate-800">RMS ≥ 3× baseline for 2 windows (4 s), or ≥ 3.0 m/s²</div>
        </div>
      </div>

      <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex items-start gap-2 text-2xs text-slate-600">
          <Info className="h-4 w-4 shrink-0 text-slate-400 mt-0.5" />
          <span>
            <strong>Self-test</strong> trips the real relay, buzzer and phone alert, like the test button on a smoke alarm.
            It never changes sensor readings and is logged as <em>SELF-TEST</em>. Also available on the device: hold the button 2 s.
            Restart always needs the physical reset button.
          </span>
        </div>
        <button
          onClick={handleSelfTest}
          disabled={!canSelfTest || busy}
          className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold px-4 py-2 text-xs shadow-xs transition-colors"
          title={canSelfTest ? 'Trip the fail-safe on the device' : 'Needs LIVE mode, the ESP32 online and the fail-safe armed'}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
          <span>Run fail-safe self-test</span>
        </button>
      </div>
      {message && <p className="mt-2 text-2xs font-semibold text-slate-700">{message}</p>}
    </div>
  );
};
