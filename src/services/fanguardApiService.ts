import { FanGuardTelemetry, FanGuardAlert, FanGuardBaseline, FanGuardHealthStatus } from '../types/fanguard';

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
  baseline_rms_ms2: number;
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
    const raw = res.data;

    // Normalize to standard FanGuardTelemetry structure
    const telemetry: FanGuardTelemetry = {
      id: raw.id,
      device_id: raw.device_id,
      timestamp: raw.timestamp,
      sequence: raw.sequence || 1,
      sensors: raw.sensors || {
        mpu6050: {
          accel_x_ms2: raw.accel_x_ms2 ?? 0,
          accel_y_ms2: raw.accel_y_ms2 ?? 0,
          accel_z_ms2: raw.accel_z_ms2 ?? 9.81,
          vibration_rms_ms2: raw.vibration_rms_ms2 ?? 0,
          vibration_peak_ms2: raw.vibration_peak_ms2 ?? 0,
          healthy_baseline_ms2: raw.baseline_rms_ms2 ?? 0.030,
          deviation_pct: raw.deviation_pct ?? 0
        },
        dht11: {
          ambient_temperature_c: raw.ambient_temperature_c ?? 25.0,
          humidity_pct: raw.humidity_pct ?? 50.0,
          sensor_type: 'DHT11 Ambient Air (Not Motor Core)'
        },
        mq2: {
          raw_adc: raw.mq2_raw_adc ?? 120,
          status: (raw.mq2_raw_adc ?? 120) > 400 ? 'ELEVATED_VOC' : 'NORMAL'
        },
        future_integrations: {
          rpm: { status: 'Pending Integration', value: null },
          motor_current_a: { status: 'Pending Integration', value: null },
          motor_temperature_c: { status: 'Pending Integration', value: null }
        }
      },
      analysis: {
        baseline_rms_ms2: raw.baseline_rms_ms2 ?? 0.030,
        deviation_pct: raw.deviation_pct ?? 0,
        status: raw.status as FanGuardHealthStatus || 'NORMAL'
      },
      connection_status: raw.connection_status || 'online',
      operational_status: (raw.operational_status || raw.status) as FanGuardHealthStatus,
      data_age_ms: raw.data_age_ms ?? 0,
      is_stale: Boolean(raw.is_stale),
      is_demo: false, // LIVE DATA
      recommendation: raw.recommendation || 'Continue normal monitoring.'
    };

    return telemetry;
  }

  /**
   * Fetches historical telemetry records for graphing
   */
  async getTelemetryHistory(deviceId: string = 'fanguard-001', limit: number = 100): Promise<FanGuardTelemetry[]> {
    const res = await this.request<{ success: boolean; data: TelemetryHistoryResponse }>(
      `/api/v1/devices/${encodeURIComponent(deviceId)}/history?limit=${limit}`
    );
    const records = res.data.records || [];

    return records.map(raw => ({
      id: raw.id,
      device_id: raw.device_id,
      timestamp: raw.timestamp,
      sequence: raw.sequence || 1,
      sensors: raw.sensors || {
        mpu6050: {
          accel_x_ms2: raw.accel_x_ms2 ?? 0,
          accel_y_ms2: raw.accel_y_ms2 ?? 0,
          accel_z_ms2: raw.accel_z_ms2 ?? 9.81,
          vibration_rms_ms2: raw.vibration_rms_ms2 ?? 0,
          vibration_peak_ms2: raw.vibration_peak_ms2 ?? 0,
          healthy_baseline_ms2: raw.baseline_rms_ms2 ?? 0.030,
          deviation_pct: raw.deviation_pct ?? 0
        },
        dht11: {
          ambient_temperature_c: raw.ambient_temperature_c ?? 25.0,
          humidity_pct: raw.humidity_pct ?? 50.0
        },
        mq2: {
          raw_adc: raw.mq2_raw_adc ?? 120,
          status: 'NORMAL'
        },
        future_integrations: {
          rpm: { status: 'Pending Integration', value: null },
          motor_current_a: { status: 'Pending Integration', value: null },
          motor_temperature_c: { status: 'Pending Integration', value: null }
        }
      },
      analysis: {
        baseline_rms_ms2: raw.baseline_rms_ms2 ?? 0.030,
        deviation_pct: raw.deviation_pct ?? 0,
        status: (raw.status as FanGuardHealthStatus) || 'NORMAL'
      },
      connection_status: 'online',
      operational_status: (raw.status as FanGuardHealthStatus) || 'NORMAL',
      is_demo: false,
      recommendation: raw.recommendation || ''
    }));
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
}

export const fanguardApi = new FanGuardApiService();
