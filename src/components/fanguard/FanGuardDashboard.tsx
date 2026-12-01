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
import { LiveDemoCodeModal } from './LiveDemoCodeModal';
import { SafetyPanel, StopUseBanner } from './SafetyPanel';
import { TestStatsPanel } from './TestStatsPanel';
import { AlertCircle, WifiOff, Radio, Code2, Sparkles } from 'lucide-react';

export interface FanGuardDashboardProps {
  onSwitchToSubSentry: () => void;
}

export const FanGuardDashboard: React.FC<FanGuardDashboardProps> = ({
  onSwitchToSubSentry
}) => {
  const [activeNavTab, setActiveNavTab] = useState<string>('dashboard');
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isLiveDemoCodeOpen, setIsLiveDemoCodeOpen] = useState<boolean>(false);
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
    relearnBaseline,
    requestSelfTest,
    acknowledgeAlert
  } = useFanGuardData();

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await refreshNow();
    setTimeout(() => setIsRefreshing(false), 300);
  };

  const baselineRms = currentTelemetry?.analysis.baseline_rms_ms2 ?? null;
  const baselineLearning = currentTelemetry?.analysis.baseline_learning ?? null;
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
        onOpenLiveDemoCode={() => setIsLiveDemoCodeOpen(true)}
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
            <div className="space-y-1.5 flex-1">
              <span className="font-bold text-sm block">Live Hardware Connection Issue</span>
              <p>
                {apiError}. The dashboard will not display fabricated measurements. Please confirm your ESP32 is powered, connected to Wi-Fi, and that the backend API is reachable at <code>/api/v1/telemetry</code>.
              </p>
              <div>
                <button
                  onClick={() => setIsLiveDemoCodeOpen(true)}
                  className="inline-flex items-center gap-1.5 font-bold text-rose-900 hover:text-rose-950 underline cursor-pointer"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span>Launch in-browser Live Simulator or inspect ESP32 / Python demo code &rarr;</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Fail-safe trip: the most important thing on the page */}
        {mode === 'LIVE' && <StopUseBanner telemetry={currentTelemetry} isOffline={isOffline} />}

        {/* Live Mode Active Stream & Demo Ingestion Banner */}
        {mode === 'LIVE' && !apiError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 via-teal-50/60 to-cyan-50/40 p-3.5 sm:px-5 text-xs shadow-2xs">
            <div className="flex items-center gap-3">
              <div className={`flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-xs ${isOffline ? 'bg-slate-400' : 'bg-emerald-600'}`}>
                {isOffline ? <WifiOff className="h-4 w-4" /> : <Radio className="h-4 w-4 animate-pulse" />}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900 text-sm">
                    {isOffline ? 'Waiting for the ESP32' : 'Live: ESP32 streaming every 2 s'}
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-2xs font-bold text-emerald-800 border border-emerald-200">
                    POST /api/v1/telemetry
                  </span>
                </div>
                <p className="text-slate-600 text-2xs mt-0.5">
                  {isOffline
                    ? 'No packet in the last 15 s. Power the ESP32 and check it is on the 2.4 GHz Wi-Fi; readings below are the last ones received.'
                    : 'Every value below is a real reading from the device, stored in PostgreSQL on AWS.'}
                </p>
              </div>
            </div>
            <button
              onClick={() => setIsLiveDemoCodeOpen(true)}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3.5 py-2 text-xs shadow-xs transition-colors cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Live Demo Code & Simulator</span>
            </button>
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
              baselineLearning={baselineLearning}
            />
          </section>
        )}

        {/* 3b. ON-DEVICE FAIL-SAFE */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'device-monitoring' || activeNavTab === 'alerts') && (
          <section id="section-failsafe">
            <SafetyPanel
              telemetry={currentTelemetry}
              mode={mode}
              isOffline={isOffline}
              onRequestSelfTest={requestSelfTest}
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

        {/* 8. MEASURED TEST RESULTS (real database counts) */}
        {(activeNavTab === 'dashboard' || activeNavTab === 'health-history') && (
          <section id="section-test-stats">
            <TestStatsPanel deviceId={deviceId} mode={mode} />
          </section>
        )}

      </main>

      {/* Settings Modal */}
      <FanGuardSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        currentBaselineRms={baselineRms}
        onSaveBaseline={calibrateBaseline}
        onRelearnBaseline={relearnBaseline}
        isDemo={mode === 'DEMO'}
      />

      {/* Live Mode Demo Code & Telemetry Simulator Modal */}
      <LiveDemoCodeModal
        isOpen={isLiveDemoCodeOpen}
        onClose={() => setIsLiveDemoCodeOpen(false)}
        deviceId={deviceId}
        onDataSent={handleManualRefresh}
      />

    </div>
  );
};

