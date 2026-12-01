import React, { useCallback, useEffect, useState } from 'react';
import { DataSourceMode, DeviceStats } from '../../types/fanguard';
import { fanguardApi } from '../../services/fanguardApiService';
import { ClipboardList, Copy, Check, RefreshCw } from 'lucide-react';

const WINDOWS = [5, 15, 30, 60];

export interface TestStatsPanelProps {
  deviceId: string;
  mode: DataSourceMode;
}

/** Real numbers from the telemetry database, for filling in the test-results table */
export const TestStatsPanel: React.FC<TestStatsPanelProps> = ({ deviceId, mode }) => {
  const [minutes, setMinutes] = useState(30);
  const [stats, setStats] = useState<DeviceStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (mode !== 'LIVE') return;
    try {
      setStats(await fanguardApi.getStats(deviceId, minutes));
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Could not load stats');
    }
  }, [deviceId, minutes, mode]);

  useEffect(() => {
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, [load]);

  const fmt = (v: number | null | undefined, d = 4) => (v === null || v === undefined ? '---' : v.toFixed(d));
  const count = (k: string) => stats?.status_counts?.[k] ?? 0;

  const summary = stats
    ? `FanGuard ${stats.device_id}, last ${stats.minutes} min: ${stats.packets_received}/${stats.packets_expected} packets` +
      ` (${stats.delivery_pct ?? '---'} % delivered); windows NORMAL ${count('NORMAL')}, WATCH ${count('WATCH')}, ABNORMAL ${count('ABNORMAL')};` +
      ` ${stats.abnormal_episodes} ABNORMAL episode(s), ${stats.watch_episodes} WATCH episode(s); fail-safe trips ${stats.failsafe_trips}, self-tests ${stats.self_tests};` +
      ` RMS median ${fmt(stats.rms_ms2.median)} / p95 ${fmt(stats.rms_ms2.p95)} / max ${fmt(stats.rms_ms2.max)} m/s²; baseline ${fmt(stats.baseline_rms_ms2)} m/s².`
    : '';

  const copy = () => {
    navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const cells: { label: string; value: string; hint?: string }[] = stats ? [
    { label: 'Packets received', value: `${stats.packets_received} / ${stats.packets_expected}`, hint: 'stored / sent (from sequence numbers)' },
    { label: 'Delivery', value: stats.delivery_pct === null ? '---' : `${stats.delivery_pct} %` },
    { label: 'Windows NORMAL / WATCH / ABNORMAL', value: `${count('NORMAL')} / ${count('WATCH')} / ${count('ABNORMAL')}` },
    { label: 'ABNORMAL episodes', value: String(stats.abnormal_episodes), hint: `${stats.watch_episodes} WATCH-only episode(s)` },
    { label: 'Fail-safe trips / self-tests', value: `${stats.failsafe_trips} / ${stats.self_tests}` },
    { label: 'RMS median / p95 / max (m/s²)', value: `${fmt(stats.rms_ms2.median)} / ${fmt(stats.rms_ms2.p95)} / ${fmt(stats.rms_ms2.max)}` }
  ] : [];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
            <ClipboardList className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-sm">Test Results (from the live database)</h3>
            <p className="text-2xs text-slate-500">Measured counts for the report: run a test, then read the numbers for that window</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
            {WINDOWS.map(m => (
              <button
                key={m}
                onClick={() => setMinutes(m)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${minutes === m ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {m} min
              </button>
            ))}
          </div>
          <button onClick={load} disabled={mode !== 'LIVE'} className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40" title="Refresh">
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {mode !== 'LIVE' ? (
        <p className="mt-4 text-xs text-slate-500">Switch to LIVE mode: these numbers come only from real ESP32 telemetry, never from the demo simulator.</p>
      ) : error ? (
        <p className="mt-4 text-xs text-rose-600">{error}</p>
      ) : !stats ? (
        <p className="mt-4 text-xs text-slate-500">Loading…</p>
      ) : stats.packets_received === 0 ? (
        <p className="mt-4 text-xs text-slate-500">No packets from {deviceId} in the last {minutes} minutes.</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {cells.map(c => (
              <div key={c.label} className="rounded-xl bg-slate-50 p-3 border border-slate-100">
                <span className="text-slate-400 font-medium">{c.label}</span>
                <div className="mt-1 font-mono text-sm font-bold text-slate-900">{c.value}</div>
                {c.hint && <div className="text-2xs text-slate-400 mt-0.5">{c.hint}</div>}
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-2xs text-slate-500">
            <span>
              {stats.from ? new Date(stats.from).toLocaleTimeString() : ''} to {stats.to ? new Date(stats.to).toLocaleTimeString() : ''} · refreshes every 15 s
            </span>
            <button onClick={copy} className="flex items-center gap-1 font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy summary for report'}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};
