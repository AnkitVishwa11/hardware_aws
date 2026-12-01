import { FanGuardTelemetry, FanGuardAlert, FanGuardBaseline, FanGuardHealthStatus, DeviceStats } from '../types/fanguard';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export interface TelemetryHistoryResponse {
  device_id: string;
  total: number;
  baseline_rms_ms2: number;
  records: any[];
}

export interface DeviceHealthResponse {
  device_id: string;
  status: FanGuardHealthStatus;
  current_vibration_rms_ms2: number | null;
  baseline_rms_ms2: number | null;
  deviation_pct: number | null;
  classification: FanGuardHealthStatus;
  last_updated: string | null;
  data_age_seconds: number;
  is_offline: boolean;
  consecutive_abnormal_windows?: number;
  active_alerts_count: number;
  active_alerts: FanGuardAlert[];
  recommendation: string;
}

const numOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * Converts a backend telemetry record (flat DB columns, optionally with the nested
 * `sensors` view built by /latest) into the dashboard model. Missing readings stay
 * null; nothing is substituted with a default value.
 */
function normalizeRecord(raw: any, baseline?: any): FanGuardTelemetry {
  const adcMax = numOrNull(raw.mq2_adc_max) ?? 1023;
  const mqRaw = numOrNull(raw.mq2_raw_adc);
  const gasDetected = typeof raw.mq2_gas_detected === 'boolean' ? raw.mq2_gas_detected : null;
  const status = (raw.status as FanGuardHealthStatus) || 'INSUFFICIENT DATA';

  const sensors: FanGuardTelemetry['sensors'] = raw.sensors || {
    mpu6050: {
      ok: raw.vibration_rms_ms2 !== null && raw.vibration_rms_ms2 !== undefined,
      accel_x_ms2: numOrNull(raw.accel_x_ms2),
      accel_y_ms2: numOrNull(raw.accel_y_ms2),
      accel_z_ms2: numOrNull(raw.accel_z_ms2),
      gyro_x_dps: numOrNull(raw.gyro_x_dps),
      gyro_y_dps: numOrNull(raw.gyro_y_dps),
      gyro_z_dps: numOrNull(raw.gyro_z_dps),
      die_temperature_c: numOrNull(raw.mpu_temperature_c),
      vibration_rms_ms2: numOrNull(raw.vibration_rms_ms2),
      vibration_peak_ms2: numOrNull(raw.vibration_peak_ms2),
      healthy_baseline_ms2: numOrNull(raw.baseline_rms_ms2),
      deviation_pct: numOrNull(raw.deviation_pct)
    },
    dht11: {
      ok: numOrNull(raw.ambient_temperature_c) !== null,
      ambient_temperature_c: numOrNull(raw.ambient_temperature_c),
      humidity_pct: numOrNull(raw.humidity_pct),
      sensor_type: 'DHT11 at the motor (motor heat)'
    },
    mq2: {
      ok: mqRaw !== null,
      raw_adc: mqRaw,
      adc_max: adcMax,
      level_pct: mqRaw !== null ? Math.round((mqRaw / adcMax) * 1000) / 10 : null,
      digital_out: numOrNull(raw.mq2_digital_out),
      gas_detected: gasDetected,
      status: gasDetected === true ? 'GAS_DETECTED' : (gasDetected === false ? 'NORMAL' : 'UNKNOWN')
    },
    future_integrations: {
      rpm: { status: 'Pending Integration', value: null },
      motor_current_a: { status: 'Pending Integration', value: null },
      motor_temperature_c: { status: 'Pending Integration', value: null }
    }
  };

  return {
    id: raw.id,
    device_id: raw.device_id,
    timestamp: raw.timestamp,
    sequence: raw.sequence ?? 0,
    sensors,
    meta: raw.meta || {
      firmware: raw.firmware_version ?? null,
      wifi_rssi_dbm: numOrNull(raw.wifi_rssi_dbm),
      uptime_s: numOrNull(raw.uptime_s)
    },
    fan: raw.fan || {
      rpm: numOrNull(raw.rpm),
      current_a: numOrNull(raw.current_a),
      bus_voltage_v: numOrNull(raw.bus_voltage_v),
      power_w: numOrNull(raw.power_w),
      motor_temperature_c: numOrNull(raw.motor_temperature_c)
    },
    safety: raw.safety !== undefined ? raw.safety : (raw.safety_state ? {
      state: raw.safety_state,
      tripped: raw.safety_state === 'TRIPPED',
      reason: raw.safety_reason ?? null,
      motor_on: typeof raw.motor_on === 'boolean' ? raw.motor_on : null,
      trip_count: numOrNull(raw.safety_trip_count)
    } : null),
    pending_command: raw.pending_command ?? null,
    analysis: {
      baseline_rms_ms2: numOrNull(raw.baseline_rms_ms2),
      deviation_pct: numOrNull(raw.deviation_pct),
      status,
      baseline_status: baseline?.status,
      baseline_learning: baseline && baseline.status !== 'CALIBRATED'
        ? { collected: baseline.learning_collected ?? 0, required: baseline.learning_required ?? 0 }
        : null
    },
    connection_status: raw.connection_status || 'online',
    operational_status: (raw.operational_status || status) as FanGuardHealthStatus,
    data_age_ms: raw.data_age_ms ?? 0,
    is_stale: Boolean(raw.is_stale),
    is_demo: false,
    recommendation: raw.recommendation || ''
  };
}

export class FanGuardApiService {
  private baseUrl: string;
  private timeoutMs: number;

  constructor(baseUrl: string = API_BASE_URL, timeoutMs: number = 6000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  public setBaseUrl(url: string) {
    this.baseUrl = url.replace(/\/+$/, '');
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = `${this.baseUrl}${cleanEndpoint}`;

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          ...(options.headers || {})
        }
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        let errMessage = `HTTP ${response.status}: ${response.statusText}`;
        try {
          const errData = await response.json();
          if (errData && errData.error) errMessage = errData.error;
        } catch (_) {}
        throw new Error(errMessage);
      }

      return await response.json();
    } catch (error: any) {
      clearTimeout(timeoutId);
      if (error.name === 'AbortError') {
        throw new Error(`Live API request timed out after ${this.timeoutMs}ms`);
      }
      throw error;
    }
  }

  /**
   * Fetches the latest telemetry for a device in Live Mode.
   */
  async getLatestTelemetry(deviceId: string = 'fanguard-001'): Promise<FanGuardTelemetry> {
    const res = await this.request<{ success: boolean; data: any }>(`/api/v1/devices/${encodeURIComponent(deviceId)}/latest`);
    return normalizeRecord(res.data, res.data.baseline);
  }

  /**
   * Fetches historical telemetry records for graphing (chronological order)
   */
  async getTelemetryHistory(deviceId: string = 'fanguard-001', limit: number = 100): Promise<FanGuardTelemetry[]> {
    const res = await this.request<{ success: boolean; data: TelemetryHistoryResponse }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/history?limit=${limit}`
    );
    return (res.data.records || []).map(raw => normalizeRecord(raw));
  }

  /**
   * Fetches device health diagnostic summary
   */
  async getDeviceHealth(deviceId: string = 'fanguard-001'): Promise<DeviceHealthResponse> {
    const res = await this.request<{ success: boolean; data: DeviceHealthResponse }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/health`
    );
    return res.data;
  }

  /**
   * Fetches alerts for a device
   */
  async getAlerts(deviceId: string = 'fanguard-001'): Promise<FanGuardAlert[]> {
    const res = await this.request<{ success: boolean; data: FanGuardAlert[] }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/alerts`
    );
    return res.data || [];
  }

  /**
   * Acknowledges an active alert
   */
  async acknowledgeAlert(deviceId: string, alertId: string): Promise<boolean> {
    const res = await this.request<{ success: boolean }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/alerts/${encodeURIComponent(alertId)}/acknowledge`,
      { method: 'POST' }
    );
    return res.success;
  }

  /**
   * Updates/calibrates baseline on backend
   */
  async setBaseline(deviceId: string, baselineRms: number, notes?: string): Promise<FanGuardBaseline> {
    const res = await this.request<{ success: boolean; data: FanGuardBaseline }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/baseline`,
      {
        method: 'POST',
        body: JSON.stringify({
          baseline_rms_ms2: baselineRms,
          notes: notes || 'Calibrated from Web Dashboard'
        })
      }
    );
    return res.data;
  }

  /**
   * Discards the current baseline; the backend re-learns it from the next live vibration windows
   */
  async relearnBaseline(deviceId: string): Promise<FanGuardBaseline> {
    const res = await this.request<{ success: boolean; data: FanGuardBaseline }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/baseline`,
      { method: 'POST', body: JSON.stringify({ mode: 'auto' }) }
    );
    return res.data;
  }

  /**
   * Queues a fail-safe self-test; the ESP32 runs it on its next packet
   */
  async requestSelfTest(deviceId: string): Promise<string> {
    const res = await this.request<{ success: boolean; message: string }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/commands`,
      { method: 'POST', body: JSON.stringify({ command: 'self_test' }) }
    );
    return res.message;
  }

  /**
   * Packet delivery, status counts and RMS percentiles for the last N minutes (for test reports)
   */
  async getStats(deviceId: string, minutes: number): Promise<DeviceStats> {
    const res = await this.request<{ success: boolean; data: DeviceStats }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/stats?minutes=${minutes}`
    );
    return res.data;
  }

  /**
   * Posts telemetry packet to live backend (used by hardware or interactive simulator)
   */
  async postTelemetry(payload: any, apiKey: string = 'fanguard-device-key-2026'): Promise<any> {
    return await this.request<{ success: boolean; data: any }>(
      '/api/v1/telemetry',
      {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey
        },
        body: JSON.stringify(payload)
      }
    );
  }
}

export const fanguardApi = new FanGuardApiService();
