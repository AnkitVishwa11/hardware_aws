import React from 'react';
import { DataSourceMode, ConnectionHealth, FanGuardHealthStatus } from '../../types/fanguard';
import { DemoScenario, DEMO_SCENARIOS } from '../../services/fanguardDemoSimulator';
import { 
  Fan, 
  RotateCw, 
  Radio, 
  Sliders, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  Clock, 
  Sparkles,
  Layers,
  ShieldCheck,
  ShieldAlert,
  Code2
} from 'lucide-react';

export interface FanGuardHeaderProps {
  mode: DataSourceMode;
  onToggleMode: (mode: DataSourceMode) => void;
  deviceId: string;
  connectionHealth: ConnectionHealth;
  healthStatus: FanGuardHealthStatus;
  lastUpdatedTime: string;
  isRefreshing: boolean;
  onManualRefresh: () => void;
  demoScenario: DemoScenario;
  onSelectDemoScenario: (scenario: DemoScenario) => void;
  onOpenSettings: () => void;
  onOpenLiveDemoCode?: () => void;
  onSwitchToSubSentry: () => void;
  activeNavTab: string;
  onSelectNavTab: (tab: string) => void;
}

export const FanGuardHeader: React.FC<FanGuardHeaderProps> = ({
  mode,
  onToggleMode,
  deviceId,
  connectionHealth,
  healthStatus,
  lastUpdatedTime,
  isRefreshing,
  onManualRefresh,
  demoScenario,
  onSelectDemoScenario,
  onOpenSettings,
  onOpenLiveDemoCode,
  onSwitchToSubSentry,
  activeNavTab,
  onSelectNavTab
}) => {
  const getStatusBadge = () => {
    switch (healthStatus) {
      case 'NORMAL':
        return {
          bg: 'bg-emerald-500/10 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800',
          icon: ShieldCheck,
          text: 'NORMAL / HEALTHY'
        };
      case 'WATCH':
        return {
          bg: 'bg-amber-500/10 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800',
          icon: AlertTriangle,
          text: 'WATCH / ELEVATED'
        };
      case 'ABNORMAL':
        return {
          bg: 'bg-rose-500/10 text-rose-700 border-rose-300 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800',
          icon: ShieldAlert,
          text: 'ABNORMAL ANOMALY'
        };
      case 'DEVICE OFFLINE':
        return {
          bg: 'bg-slate-500/10 text-slate-700 border-slate-300 dark:bg-slate-900/40 dark:text-slate-400 dark:border-slate-700',
          icon: XCircle,
          text: 'DEVICE OFFLINE'
        };
      default:
        return {
          bg: 'bg-blue-500/10 text-blue-700 border-blue-300',
          icon: AlertTriangle,
          text: 'INSUFFICIENT DATA'
        };
    }
  };

  const statusBadge = getStatusBadge();
  const StatusIcon = statusBadge.icon;

  const navTabs = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'device-monitoring', label: 'Device Monitoring' },
    { id: 'sensor-analytics', label: 'Sensor Analytics' },
    { id: 'health-history', label: 'Health History' },
    { id: 'alerts', label: 'Alerts & Actions' }
  ];

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur-md shadow-xs transition-colors">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-4">
          
          {/* Logo & Product Identity */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-tr from-cyan-600 via-sky-600 to-indigo-600 text-white shadow-sm ring-1 ring-black/5">
              <Fan className="h-5 w-5 animate-spin" style={{ animationDuration: healthStatus === 'ABNORMAL' ? '1s' : '4s' }} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-lg tracking-tight text-slate-900">FanGuard</span>
                <span className="rounded-full bg-cyan-100 px-2 py-0.5 text-xs font-semibold text-cyan-800 border border-cyan-200">
                  IoT v1.0
                </span>
              </div>
              <p className="text-xs text-slate-500 hidden sm:block">A Self-Aware Ceiling Fan That Knows When It Needs Care</p>
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="hidden md:flex items-center gap-1">
            {navTabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => onSelectNavTab(tab.id)}
                className={`px-3 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                  activeNavTab === tab.id
                    ? 'bg-cyan-50 text-cyan-700 font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Right Action Controls: Mode Switch, Scenario, Refresh, Settings */}
          <div className="flex items-center gap-2.5">
            {/* Live Operational Status Badge */}
            <div className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${statusBadge.bg}`}>
              <StatusIcon className="h-3.5 w-3.5" />
              <span>{statusBadge.text}</span>
            </div>

            {/* Mode Switcher: DEMO MODE vs LIVE MODE */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              <button
                onClick={() => onToggleMode('DEMO')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                  mode === 'DEMO'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Simulation mode using hardcoded demonstration data"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>DEMO</span>
              </button>
              <button
                onClick={() => onToggleMode('LIVE')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${
                  mode === 'LIVE'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Fetches actual ESP32 telemetry from AWS backend"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>LIVE</span>
              </button>
            </div>

            {/* Demo Scenario Selector (Visible only in DEMO mode) */}
            {mode === 'DEMO' && (
              <select
                value={demoScenario}
                onChange={(e) => onSelectDemoScenario(e.target.value as DemoScenario)}
                className="hidden xl:block rounded-lg border border-amber-300 bg-amber-50/70 px-2.5 py-1 text-xs font-medium text-amber-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                title="Select simulated physical vibration condition"
              >
                {DEMO_SCENARIOS.map(sc => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name}
                  </option>
                ))}
              </select>
            )}

            {/* Live Mode Demo Code & Simulator Button (Visible in LIVE mode) */}
            {mode === 'LIVE' && onOpenLiveDemoCode && (
              <button
                onClick={onOpenLiveDemoCode}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50/90 hover:bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 transition-colors shadow-2xs cursor-pointer"
                title="Open live telemetry simulator and ESP32 / Python / cURL demo code"
              >
                <Code2 className="h-3.5 w-3.5 text-emerald-600" />
                <span className="hidden sm:inline">Demo Code & Ingest</span>
                <span className="sm:hidden">Demo</span>
              </button>
            )}

            {/* Refresh Button */}
            <button
              onClick={onManualRefresh}
              disabled={isRefreshing}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors disabled:opacity-50"
              title={`Last updated: ${lastUpdatedTime}`}
            >
              <RotateCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin text-cyan-600' : ''}`} />
            </button>

            {/* Settings Modal Button */}
            <button
              onClick={onOpenSettings}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
              title="Configure Healthy Baseline & Anomaly Thresholds"
            >
              <Sliders className="h-4 w-4" />
            </button>

            {/* System Switcher to SubSentry SCADA (Legacy App Preservation) */}
            <button
              onClick={onSwitchToSubSentry}
              className="hidden sm:flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
              title="Open SubSentry Mine Rover SCADA System"
            >
              <Layers className="h-3.5 w-3.5 text-slate-500" />
              <span>SubSentry SCADA</span>
            </button>

          </div>
        </div>

        {/* Demo Mode Notice Banner */}
        {mode === 'DEMO' && (
          <div className="bg-amber-100/90 text-amber-900 border-t border-b border-amber-200 text-xs py-1 px-4 text-center font-medium flex items-center justify-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-500 animate-pulse"></span>
            <span>
              <strong>DEMO MODE ACTIVE:</strong> Telemetry values are simulated for testing and demonstrations. Switch to <strong>LIVE MODE</strong> to view actual ESP32 hardware readings.
            </span>
          </div>
        )}

      </div>
    </header>
  );
};

