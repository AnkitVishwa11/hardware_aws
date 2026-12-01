import React from 'react';
import { 
  ResponsiveContainer, 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  Tooltip, 
  CartesianGrid 
} from 'recharts';
import { FanGuardTelemetry } from '../../types/fanguard';
import { Thermometer, Droplets, Info } from 'lucide-react';

export interface EnvironmentalAnalyticsProps {
  history: FanGuardTelemetry[];
}

export const EnvironmentalAnalytics: React.FC<EnvironmentalAnalyticsProps> = ({
  history
}) => {
  const chartData = history.map((item, idx) => {
    const timeStr = item.timestamp ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : `#${idx}`;
    return {
      time: timeStr,
      temp: item.sensors.dht11.ambient_temperature_c,
      humidity: item.sensors.dht11.humidity_pct,
      mq2: item.sensors.mq2.raw_adc
    };
  });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
            <Thermometer className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">Motor Heat & Gas Trends (DHT11 & MQ-2)</h3>
            <p className="text-2xs text-slate-500">Environmental factors tracked separately from fan mechanical vibration</p>
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5 text-amber-600 font-semibold">
            <span className="h-2 w-2 rounded-full bg-amber-500"></span>
            <span>Motor Temp (°C)</span>
          </div>
          <div className="flex items-center gap-1.5 text-sky-600 font-semibold">
            <span className="h-2 w-2 rounded-full bg-sky-500"></span>
            <span>Humidity (%)</span>
          </div>
        </div>
      </div>

      {/* Chart */}
      <div className="mt-4 h-56 w-full">
        {chartData.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-slate-400 text-sm">
            Awaiting environmental data...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              
              <XAxis 
                dataKey="time" 
                tick={{ fontSize: 11, fill: '#94a3b8' }} 
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              
              {/* Left Y Axis for Temperature */}
              <YAxis 
                yAxisId="temp"
                domain={['auto', 'auto']}
                tick={{ fontSize: 11, fill: '#f59e0b' }} 
                axisLine={{ stroke: '#f59e0b' }}
                tickLine={false}
                unit="°C"
              />

              {/* Right Y Axis for Humidity */}
              <YAxis 
                yAxisId="humidity"
                orientation="right"
                domain={[0, 100]}
                tick={{ fontSize: 11, fill: '#0284c7' }} 
                axisLine={{ stroke: '#0284c7' }}
                tickLine={false}
                unit="%"
              />

              <Tooltip 
                content={({ active, payload, label }) => {
                  if (active && payload && payload.length) {
                    const data = payload[0].payload;
                    return (
                      <div className="rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg text-xs backdrop-blur-md">
                        <div className="font-semibold text-slate-700 border-b border-slate-100 pb-1 mb-1.5">
                          {label}
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Motor Temp:</span>
                            <span className="font-bold text-amber-600">{data.temp}°C</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">Humidity:</span>
                            <span className="font-bold text-sky-600">{data.humidity}%</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-500">MQ-2 Raw ADC:</span>
                            <span className="font-bold text-indigo-600">{data.mq2}</span>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />

              <Line 
                yAxisId="temp"
                type="monotone" 
                dataKey="temp" 
                stroke="#f59e0b" 
                strokeWidth={2} 
                dot={{ r: 2, fill: '#f59e0b' }}
              />

              <Line 
                yAxisId="humidity"
                type="monotone" 
                dataKey="humidity" 
                stroke="#0284c7" 
                strokeWidth={2} 
                dot={{ r: 2, fill: '#0284c7' }}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2 text-2xs text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
        <Info className="h-4 w-4 shrink-0 text-slate-400" />
        <span>
          The DHT11 sits at the motor, so a temperature that keeps rising above the fan's usual running level points to a hot motor (overload or bearing friction). Readings are logged next to vibration, so heat and wobble can be compared.
        </span>
      </div>
    </div>
  );
};

