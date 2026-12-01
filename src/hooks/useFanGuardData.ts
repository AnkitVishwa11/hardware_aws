import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  FanGuardTelemetry, 
  FanGuardAlert, 
  FanGuardHealthStatus, 
  DataSourceMode, 
  ConnectionHealth,
  TimeFilterOption
} from '../types/fanguard';
import { FanGuardDemoSimulator, DemoScenario } from '../services/fanguardDemoSimulator';
import { fanguardApi } from '../services/fanguardApiService';

const DEFAULT_POLL_INTERVAL = parseInt(import.meta.env.VITE_POLL_INTERVAL_MS || '2000', 10);
const DEFAULT_MODE: DataSourceMode = (import.meta.env.VITE_DEFAULT_MODE === 'LIVE') ? 'LIVE' : 'DEMO';
const DEFAULT_DEVICE_ID = import.meta.env.VITE_DEFAULT_DEVICE_ID || 'fanguard-001';

export function useFanGuardData() {
  const [mode, setModeState] = useState<DataSourceMode>(DEFAULT_MODE);
  const [deviceId, setDeviceId] = useState<string>(DEFAULT_DEVICE_ID);
  const [demoScenario, setDemoScenarioState] = useState<DemoScenario>('HEALTHY_BASELINE');
  const [timeFilter, setTimeFilter] = useState<TimeFilterOption>('5m');
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(DEFAULT_POLL_INTERVAL);

  const [currentTelemetry, setCurrentTelemetry] = useState<FanGuardTelemetry | null>(null);
  const [history, setHistory] = useState<FanGuardTelemetry[]>([]);
  const [alerts, setAlerts] = useState<FanGuardAlert[]>([]);
  const [healthStatus, setHealthStatus] = useState<FanGuardHealthStatus>('NORMAL');
  const [connectionHealth, setConnectionHealth] = useState<ConnectionHealth>('online');
  const [lastUpdatedTime, setLastUpdatedTime] = useState<string>('Not updated yet');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [apiError, setApiError] = useState<string | null>(null);

  // Singleton demo simulator reference
  const demoSimulatorRef = useRef<FanGuardDemoSimulator>(new FanGuardDemoSimulator('HEALTHY_BASELINE'));

  // Switch demo scenario
  const setDemoScenario = useCallback((scenario: DemoScenario) => {
    setDemoScenarioState(scenario);
    demoSimulatorRef.current.setScenario(scenario);
    if (mode === 'DEMO') {
      const fresh = demoSimulatorRef.current.generateTelemetry();
      setCurrentTelemetry(fresh);
      setHealthStatus(fresh.operational_status);
      setAlerts(demoSimulatorRef.current.generateDemoAlerts());
      setLastUpdatedTime(new Date().toLocaleTimeString());
    }
  }, [mode]);

  // Switch between DEMO and LIVE mode
  const setMode = useCallback((newMode: DataSourceMode) => {
    setModeState(newMode);
    setIsLoading(true);
    setApiError(null);

    if (newMode === 'DEMO') {
      const demo = demoSimulatorRef.current.generateTelemetry();
      setCurrentTelemetry(demo);
      setHistory(demoSimulatorRef.current.generateHistory(30));
      setAlerts(demoSimulatorRef.current.generateDemoAlerts());
      setHealthStatus(demo.operational_status);
      setConnectionHealth('online');
      setLastUpdatedTime(new Date().toLocaleTimeString());
      setIsLoading(false);
    } else {
      // In LIVE MODE, clear demo readings and attempt immediate backend fetch
      setCurrentTelemetry(null);
      setHistory([]);
      setAlerts([]);
      setConnectionHealth('stale');
    }
  }, []);

  // Fetch telemetry cycle
  const fetchTelemetry = useCallback(async () => {
    if (mode === 'DEMO') {
      // MODE A: DEMO MODE
      const newPacket = demoSimulatorRef.current.generateTelemetry();
      setCurrentTelemetry(newPacket);
      setHealthStatus(newPacket.operational_status);
      setConnectionHealth('online');
      setApiError(null);
      setLastUpdatedTime(new Date().toLocaleTimeString());
      setAlerts(demoSimulatorRef.current.generateDemoAlerts());

      setHistory(prev => {
        const next = [...prev, newPacket];
        return next.slice(-60); // Keep last 60 points in memory
      });
      setIsLoading(false);
    } else {
      // MODE B: LIVE MODE
      try {
        const [latest, hist, liveAlerts, health] = await Promise.all([
          fanguardApi.getLatestTelemetry(deviceId),
          fanguardApi.getTelemetryHistory(deviceId, 60),
          fanguardApi.getAlerts(deviceId),
          fanguardApi.getDeviceHealth(deviceId)
        ]);

        setCurrentTelemetry(latest);
        setHistory(hist.length > 0 ? hist : (latest ? [latest] : []));
        setAlerts(liveAlerts);
        setHealthStatus(health.status);
        setConnectionHealth(latest.connection_status || (health.is_offline ? 'offline' : 'online'));
        setApiError(null);
        setLastUpdatedTime(new Date().toLocaleTimeString());
      } catch (err: any) {
        // LIVE ERROR STATE: Do not substitute with fake data!
        setApiError(err.message || 'Failed to fetch live telemetry from backend');
        setConnectionHealth('offline');
        setHealthStatus('DEVICE OFFLINE');
      } finally {
        setIsLoading(false);
      }
    }
  }, [mode, deviceId]);

  // Initial load & Polling loop
  useEffect(() => {
    let isMounted = true;

    // Run first fetch immediately
    fetchTelemetry();

    // Setup periodic polling
    const interval = setInterval(() => {
      if (isMounted) {
        fetchTelemetry();
      }
    }, pollIntervalMs);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [fetchTelemetry, pollIntervalMs]);

  // Manual refresh
  const refreshNow = useCallback(async () => {
    setIsLoading(true);
    await fetchTelemetry();
    setIsLoading(false);
  }, [fetchTelemetry]);

  // Calibrate healthy baseline
  const calibrateBaseline = useCallback(async (newBaselineRms: number) => {
    if (mode === 'DEMO') {
      demoSimulatorRef.current.setBaseline(newBaselineRms);
      await refreshNow();
      return true;
    } else {
      try {
        await fanguardApi.setBaseline(deviceId, newBaselineRms);
        await refreshNow();
        return true;
      } catch (err: any) {
        setApiError(err.message || 'Baseline calibration failed on backend');
        return false;
      }
    }
  }, [mode, deviceId, refreshNow]);

  // Discard the baseline and let the backend re-learn it from live vibration data
  const relearnBaseline = useCallback(async () => {
    if (mode === 'DEMO') return true;
    try {
      await fanguardApi.relearnBaseline(deviceId);
      await refreshNow();
      return true;
    } catch (err: any) {
      setApiError(err.message || 'Baseline re-learn request failed on backend');
      return false;
    }
  }, [mode, deviceId, refreshNow]);

  // Ask the ESP32 to run its fail-safe self-test (it trips the real relay / buzzer path)
  const requestSelfTest = useCallback(async (): Promise<string> => {
    if (mode === 'DEMO') return 'Self-test is only available in LIVE mode with the ESP32 online.';
    try {
      const msg = await fanguardApi.requestSelfTest(deviceId);
      setTimeout(() => { refreshNow(); }, 3000);
      return msg;
    } catch (err: any) {
      return err.message || 'Self-test request failed';
    }
  }, [mode, deviceId, refreshNow]);

  // Acknowledge alert
  const acknowledgeAlert = useCallback(async (alertId: string) => {
    if (mode === 'DEMO') {
      setAlerts(prev => prev.map(a => a.id === alertId ? { ...a, status: 'ACKNOWLEDGED' } : a));
    } else {
      try {
        await fanguardApi.acknowledgeAlert(deviceId, alertId);
        setAlerts(prev => prev.map(a => a.id === alertId ? { ...a, status: 'ACKNOWLEDGED' } : a));
      } catch (err: any) {
        console.error('Failed to acknowledge alert:', err);
      }
    }
  }, [mode, deviceId]);

  return {
    mode,
    setMode,
    deviceId,
    setDeviceId,
    demoScenario,
    setDemoScenario,
    timeFilter,
    setTimeFilter,
    pollIntervalMs,
    setPollIntervalMs,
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
  };
}

