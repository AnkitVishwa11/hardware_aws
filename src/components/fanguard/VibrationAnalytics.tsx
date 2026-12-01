import React from 'react';
import { 
  ResponsiveContainer, 
  ComposedChart, 
  Line, 
  Area, 
  XAxis, 
  YAxis, 
  Tooltip, 
  ReferenceLine, 
  CartesianGrid 
} from 'recharts';
import { FanGuardTelemetry, TimeFilterOption } from '../../types/fanguard';
import { Activity, Clock } from 'lucide-react';

export interface VibrationAnalyticsProps {
  history: FanGuardTelemetry[];
  baselineRms: number | null;
  timeFilter: TimeFilterOption;
  onChangeTimeFilter: (filter: TimeFilterOption) => void;
  isDemo: boolean;
}

export const VibrationAnalytics: React.FC<VibrationAnalyticsProps> = ({
  history,
  baselineRms,
  timeFilter,
  onChangeTimeFilter,
  isDemo
}) => {
  // Format chart data
  const chartData = history.map((item, idx) => {
    const timeStr = item.timestamp ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : `#${idx}`;
    const rms = item.sensors.mpu6050.vibration_rms_ms2;
    const peak = item.sensors.mpu6050.vibration_peak_ms2;
    const round4 = (v: number | null) => (v === null ? null : parseFloat(v.toFixed(4)));

    return {
      time: timeStr,
      rms: round4(rms),
      peak: round4(peak),
      baseline: round4(baselineRms),
      warningThreshold: round4(baselineRms !== null ? baselineRms * 1.20 : null), // +20%
      criticalThreshold: round4(baselineRms !== null ? baselineRms * 1.50 : null), // +50%
      status: item.analysis.status
    };
  });

  const timeFilterButtons: { id: TimeFilterOption; label: string }[] = [
    { id: '1m', label: 'Last 1 Min' },
    { id: '5m', label: 'Last 5 Min' },
    { id: '30m', label: 'Last 30 Min' },
    { id: '24h', label: 'Last 24 Hours' }
  ];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-100 text-cyan-700">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900 text-sm sm:text-base">Dynamic Vibration RMS & Anomaly Timeline</h3>
              {isDemo && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-2xs font-bold text-amber-800">
                  DEMO DATA
                </span>
              )}
            </div>
            <p className="text-2xs text-slate-500">Live 100 Hz MPU6050 windowed dynamic acceleration (m/s²) vs Healthy Baseline</p>
          </div>
        </div>

        {/* Time Filter Buttons */}
        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
          {timeFilterButtons.map(btn => (
            <button
              key={btn.id}
              onClick={() => onChangeTimeFilter(btn.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                timeFilter === btn.id
                  ? 'bg-white text-cyan-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chart Canvas */}
      <div className="mt-6 h-72 w-full">
        {chartData.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-slate-400 text-sm">
            Awaiting vibration telemetry stream...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              
              <XAxis 
                dataKey="time" 
                tick={{ fontSize: 11, fill: '#94a3b8' }} 
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              
              <YAxis 
                domain={[0, (dataMax: number) => Math.max(dataMax * 1.25, 0.08)]}
                tick={{ fontSize: 11, fill: '#94a3b8' }} 
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
                tickFormatter={(val) => val.toFixed(3)}
                unit=" m/s²"
              />

              <Tooltip 
                content={({ active, payload, label }) => {
                  if (active && payload && payload.length) {
                    const data = payload[0].payload;
                    return (
                      <div className="rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg text-xs backdrop-blur-md">
                        <div className="flex items-center gap-1.5 text-slate-400 font-medium border-b border-slate-100 pb-1.5 mb-1.5">
                          <Clock className="h-3.5 w-3.5" />
                          <span>{label}</span>
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500 font-medium">Vibration RMS:</span>
                            <span className="font-bold text-cyan-600 font-mono">{data.rms} m/s²</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500 font-medium">Vibration Peak:</span>
                            <span className="font-bold text-slate-700 font-mono">{data.peak} m/s²</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500 font-medium">Healthy Baseline:</span>
                            <span className="font-semibold text-emerald-600 font-mono">{data.baseline !== null ? `${data.baseline} m/s²` : 'learning'}</span>
                          </div>
                          <div className="flex justify-between gap-4 border-t border-slate-100 pt-1 mt-1">
                            <span className="text-slate-500 font-medium">Classification:</span>
                            <span className={`font-bold ${
                              data.status === 'ABNORMAL' ? 'text-rose-600' : (data.status === 'WATCH' ? 'text-amber-600' : 'text-emerald-600')
                            }`}>
                              {data.status}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />

              {/* Reference lines (only once a baseline exists) */}
              {baselineRms !== null && (
                <ReferenceLine
                  y={baselineRms}
                  stroke="#10b981"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  label={{ value: `Baseline: ${baselineRms.toFixed(3)} m/s²`, position: 'insideTopLeft', fill: '#10b981', fontSize: 11, fontWeight: 600 }}
                />
              )}

              {baselineRms !== null && (
                <ReferenceLine
                  y={baselineRms * 1.20}
                  stroke="#f59e0b"
                  strokeDasharray="3 3"
                  label={{ value: '+20% Watch', position: 'insideTopRight', fill: '#f59e0b', fontSize: 10 }}
                />
              )}

              {baselineRms !== null && (
                <ReferenceLine
                  y={baselineRms * 1.50}
                  stroke="#f43f5e"
                  strokeDasharray="3 3"
                  label={{ value: '+50% Abnormal Alert', position: 'insideTopRight', fill: '#f43f5e', fontSize: 10, fontWeight: 700 }}
                />
              )}

              {/* Dynamic Vibration Area & Line */}
              <Area 
                type="monotone" 
                dataKey="rms" 
                fill="#06b6d4" 
                fillOpacity={0.12} 
                stroke="none" 
              />

              <Line 
                type="monotone" 
                dataKey="rms" 
                stroke="#0891b2" 
                strokeWidth={2.5} 
                dot={{ r: 2.5, fill: '#0891b2' }}
                activeDot={{ r: 5, fill: '#0e7490' }}
              />

              <Line 
                type="monotone" 
                dataKey="peak" 
                stroke="#94a3b8" 
                strokeWidth={1.5} 
                strokeDasharray="2 2"
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Legend & Key Indicators */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-3 text-2xs text-slate-500">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-cyan-600"></span>
            <span>Vibration RMS (Current)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-4 border-b-2 border-dashed border-emerald-500"></span>
            <span>Healthy Baseline ({baselineRms !== null ? `${baselineRms.toFixed(3)} m/s²` : 'learning'})</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-4 border-b-2 border-dotted border-amber-500"></span>
            <span>+20% Provisional Watch</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-4 border-b-2 border-dotted border-rose-500"></span>
            <span>+50% Persistent Abnormal</span>
          </div>
        </div>

        <div className="text-slate-400">
          Showing last {chartData.length} analysis windows
        </div>
      </div>
    </div>
  );
};

