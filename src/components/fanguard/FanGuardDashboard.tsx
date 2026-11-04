import React, { useState } from 'react';
import { useFanGuardData } from '../../hooks/useFanGuardData';
import { FanGuardHeader } from './FanGuardHeader';
import { DeviceOverviewCard } from './DeviceOverviewCard';
import { FanHealthOverview } from './FanHealthOverview';
import { SensorMonitoringCards } from './SensorMonitoringCards';
import { VibrationAnalytics } from './VibrationAnalytics';
import { EnvironmentalAnalytics } from './EnvironmentalAnalytics';
import { AlertsAndRecommendations } from './AlertsAndRecommendations';
import { FanGuardSettingsModal } from './FanGuardSettingsModal';
import { AlertCircle, WifiOff } from 'lucide-react';

export interface FanGuardDashboardProps {
  onSwitchToSubSentry: () => void;
}

export const FanGuardDashboard: React.FC<FanGuardDashboardProps> = ({
  onSwitchToSubSentry
}) => {
  const [activeNavTab, setActiveNavTab] = useState<string>('dashboard');
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const {
    mode,
    setMode,
    deviceId,
    demoScenario,
    setDemoScenario,
    timeFilter,
    setTimeFilter,
    currentTelemetry,
    history,
    alerts,
    healthStatus,
    connectionHealth,
    lastUpdatedTime,
    isLoading,
    apiError,
    refreshNow,
    calibrateBaseline,
    acknowledgeAlert
  } = useFanGuardData();

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await refreshNow();
    setTimeout(() => setIsRefreshing(false), 300);
  };

  const baselineRms = currentTelemetry?.analysis.baseline_rms_ms2 ?? 0.030;
  const deviationPct = currentTelemetry?.analysis.deviation_pct ?? null;
  const isOffline = connectionHealth === 'offline' || healthStatus === 'DEVICE OFFLINE';

  return (
    <div className="min-h-screen bg-slate-50/60 font-sans text-slate-800 antialiased selection:bg-cyan-500 selection:text-white pb-16">
      
      {/* 1. TOP NAVIGATION */}
      <FanGuardHeader
        mode={mode}
        onToggleMode={setMode}
        deviceId={deviceId}
        connectionHealth={connectionHealth}
        healthStatus={healthStatus}
        lastUpdatedTime={lastUpdatedTime}
        isRefreshing={isRefreshing}
        onManualRefresh={handleManualRefresh}
        demoScenario={demoScenario}
        onSelectDemoScenario={setDemoScenario}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onSwitchToSubSentry={onSwitchToSubSentry}
        activeNavTab={activeNavTab}
        onSelectNavTab={setActiveNavTab}
      />

      {/* Main Container */}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        
        {/* Live Mode API Error Banner (Never silently fallback to simulated values!) */}
        {mode === 'LIVE' && apiError && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/90 p-4 text-xs text-rose-800 flex items-start gap-3 shadow-2xs">
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold text-sm block">Live Hardware Connection Issue</span>
              <p>
                {apiError}. The dashboard will not display fabricated measurements. Please confirm your ESP32 is powered, connected to Wi-Fi, and that the backend API is reachable at <code>/api/v1/telemetry</code>.
              </p>
            </div>
          </div>
        )}

        {/* 2. DEVICE OVERVIEW */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'device-monitoring') && (
          <section id="section-device-overview">
            <DeviceOverviewCard
              telemetry={currentTelemetry}
              mode={mode}
              connectionHealth={connectionHealth}
              healthStatus={healthStatus}
              lastUpdatedTime={lastUpdatedTime}
              deviceId={deviceId}
            />
          </section>
        )}

        {/* 3. FAN HEALTH OVERVIEW */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'device-monitoring' || activeNavTab === 'alerts') && (
          <section id="section-fan-health">
            <FanHealthOverview
              status={healthStatus}
              telemetry={currentTelemetry}
              baselineRms={baselineRms}
              deviationPct={deviationPct}
            />
          </section>
        )}

        {/* 4. SENSOR MONITORING CARDS */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'sensor-analytics') && (
          <section id="section-sensor-monitoring">
            <SensorMonitoringCards
              telemetry={currentTelemetry}
              isOffline={isOffline}
            />
          </section>
        )}

        {/* 5. VIBRATION ANALYTICS (Graphs & Baseline Comparison) */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'sensor-analytics' || activeNavTab === 'health-history') && (
          <section id="section-vibration-analytics">
            <VibrationAnalytics
              history={history}
              baselineRms={baselineRms}
              timeFilter={timeFilter}
              onChangeTimeFilter={setTimeFilter}
              isDemo={mode === 'DEMO'}
            />
          </section>
        )}

        {/* 6. ENVIRONMENTAL ANALYTICS */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'sensor-analytics' || activeNavTab === 'health-history') && (
          <section id="section-environmental-analytics">
            <EnvironmentalAnalytics
              history={history}
            />
          </section>
        )}

        {/* 7. ALERT AND RECOMMENDATION PANEL */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'alerts') && (
          <section id="section-alerts">
            <AlertsAndRecommendations
              alerts={alerts}
              onAcknowledgeAlert={acknowledgeAlert}
            />
          </section>
        )}

      </main>

      {/* Settings Modal */}
      <FanGuardSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        currentBaselineRms={baselineRms}
        onSaveBaseline={calibrateBaseline}
        isDemo={mode === 'DEMO'}
      />

    </div>
  );
};

