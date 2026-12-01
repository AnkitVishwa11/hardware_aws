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

// Sensor values are null when the firmware reports the sensor as failed ("ok": false).
export interface Mpu6050Telemetry {
  ok?: boolean;
  accel_x_ms2: number | null;
  accel_y_ms2: number | null;
  accel_z_ms2: number | null;
  gyro_x_dps?: number | null;
  gyro_y_dps?: number | null;
  gyro_z_dps?: number | null;
  die_temperature_c?: number | null;
  vibration_rms_ms2: number | null;
  vibration_peak_ms2: number | null;
  healthy_baseline_ms2?: number | null;
  deviation_pct?: number | null;
}

export interface Dht11Telemetry {
  ok?: boolean;
  ambient_temperature_c: number | null;
  humidity_pct: number | null;
  sensor_type?: string; // 'DHT11 Ambient Air (Not Motor Core)'
}

export interface Mq2Telemetry {
  ok?: boolean;
  raw_adc: number | null;
  adc_max?: number;            // 4095 for the ESP32 12-bit ADC
  level_pct?: number | null;   // raw_adc as % of full scale
  digital_out?: number | null; // raw DO pin level
  gas_detected?: boolean | null;
  status: 'NORMAL' | 'GAS_DETECTED' | 'ELEVATED_VOC' | 'UNKNOWN' | string;
}

export interface DeviceMeta {
  firmware?: string | null;
  wifi_rssi_dbm?: number | null;
  uptime_s?: number | null;
}

export interface BaselineLearning {
  collected: number;
  required: number;
}

/** Last state reported by the ESP32's own fail-safe (firmware v2.1+) */
export interface SafetyInfo {
  state: 'DISABLED' | 'LEARNING' | 'ARMED' | 'TRIPPED' | string;
  tripped: boolean;
  reason: string | null;        // SEVERE_VIBRATION | ABS_VIBRATION | SELF_TEST
  reason_text?: string | null;
  motor_on: boolean | null;
  trip_count: number | null;
  is_current?: boolean;         // false when the device is offline (state may be outdated)
}

/** Optional motor sensors; null when not wired */
export interface FanMotorTelemetry {
  rpm: number | null;
  current_a: number | null;
  bus_voltage_v: number | null;
  power_w: number | null;
  motor_temperature_c: number | null;
}

export interface DeviceStats {
  device_id: string;
  minutes: number;
  from: string | null;
  to: string | null;
  packets_received: number;
  packets_expected: number;
  delivery_pct: number | null;
  status_counts: Record<string, number>;
  watch_episodes: number;
  abnormal_episodes: number;
  failsafe_trips: number;
  self_tests: number;
  rms_ms2: { median: number | null; p95: number | null; max: number | null };
  baseline_rms_ms2: number | null;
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
  meta?: DeviceMeta;
  fan?: FanMotorTelemetry;
  safety?: SafetyInfo | null;
  pending_command?: string | null;
  analysis: {
    baseline_rms_ms2: number | null;   // null while the baseline is being learned
    deviation_pct: number | null;
    status: FanGuardHealthStatus;
    baseline_status?: 'LEARNING' | 'CALIBRATED' | string;
    baseline_learning?: BaselineLearning | null;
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

