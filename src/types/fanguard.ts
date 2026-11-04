/**
 * FanGuard IoT Ceiling Fan Health Monitoring Platform Data Models
 */

export type FanGuardHealthStatus = 
  | 'NORMAL' 
  | 'WATCH' 
  | 'ABNORMAL' 
  | 'INSUFFICIENT DATA' 
  | 'DEVICE OFFLINE';

export type DataSourceMode = 'DEMO' | 'LIVE';

export type ConnectionHealth = 'online' | 'stale' | 'offline';

export type TimeFilterOption = '1m' | '5m' | '30m' | '24h';

export interface Mpu6050Telemetry {
  accel_x_ms2: number;
  accel_y_ms2: number;
  accel_z_ms2: number;
  vibration_rms_ms2: number;
  vibration_peak_ms2: number;
  healthy_baseline_ms2?: number;
  deviation_pct?: number;
}

export interface Dht11Telemetry {
  ambient_temperature_c: number;
  humidity_pct: number;
  sensor_type?: string; // 'DHT11 Ambient Air (Not Motor Core)'
}

export interface Mq2Telemetry {
  raw_adc: number;
  status: 'NORMAL' | 'ELEVATED_VOC' | string;
}

export interface PendingSensorTelemetry {
  status: 'Pending Integration' | 'Not Connected';
  value: number | null;
}

export interface FanGuardTelemetry {
  id?: string | number;
  device_id: string;
  timestamp: string;
  sequence: number;
  sensors: {
    mpu6050: Mpu6050Telemetry;
    dht11: Dht11Telemetry;
    mq2: Mq2Telemetry;
    future_integrations: {
      rpm: PendingSensorTelemetry;
      motor_current_a: PendingSensorTelemetry;
      motor_temperature_c: PendingSensorTelemetry;
    };
  };
  analysis: {
    baseline_rms_ms2: number;
    deviation_pct: number;
    status: FanGuardHealthStatus;
    consecutive_abnormal_windows?: number;
    persistence_seconds?: number;
  };
  connection_status: ConnectionHealth;
  operational_status: FanGuardHealthStatus;
  data_age_ms?: number;
  is_stale?: boolean;
  is_demo?: boolean;
  recommendation: string;
}

export interface FanGuardAlert {
  id: string;
  timestamp: string;
  device_id: string;
  severity: 'INFO' | 'WATCH' | 'WARNING' | 'CRITICAL';
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
  observed_deviation_pct: number;
  vibration_rms_ms2: number;
  baseline_rms_ms2: number;
  duration_abnormal_seconds: number;
  message: string;
  recommendation: string;
}

export interface FanGuardBaseline {
  device_id: string;
  baseline_rms_ms2: number;
  noise_floor_ms2: number;
  warning_threshold_pct: number;
  critical_threshold_pct: number;
  persistence_windows: number;
  hysteresis_pct: number;
  status: string;
  calibrated_at: string;
  notes?: string;
}

export interface FanGuardSettings {
  baseline_rms_ms2: number;
  warning_threshold_pct: number;
  critical_threshold_pct: number;
  persistence_windows: number;
  hysteresis_pct: number;
  poll_interval_ms: number;
}

