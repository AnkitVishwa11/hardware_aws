import { FanGuardTelemetry, FanGuardAlert, FanGuardHealthStatus } from '../types/fanguard';

export type DemoScenario = 
  | 'HEALTHY_BASELINE'
  | 'PROVISIONAL_WATCH'
  | 'PERSISTENT_ABNORMAL'
  | 'HIGH_HEAT_HUMIDITY'
  | 'MQ2_SPIKE';

export const DEMO_SCENARIOS: { id: DemoScenario; name: string; description: string }[] = [
  {
    id: 'HEALTHY_BASELINE',
    name: 'Normal Operation (Stable)',
    description: 'Vibration RMS at ~0.031 m/s² (+3.3% from baseline). System operating nominally.'
  },
  {
    id: 'PROVISIONAL_WATCH',
    name: 'Provisional Vibration Increase',
    description: 'Vibration rises to ~0.041 m/s² (+36%). Provisional threshold triggered, under observation.'
  },
  {
    id: 'PERSISTENT_ABNORMAL',
    name: 'Persistent Vibration Anomaly',
    description: 'Vibration rises to ~0.058 m/s² (+93%) persisting across multiple windows. Critical alert triggered.'
  },
  {
    id: 'HIGH_HEAT_HUMIDITY',
    name: 'High Summer Ambient Climate',
    description: 'Ambient room air at 36.5°C and 82% humidity. Vibration remains within normal bounds.'
  },
  {
    id: 'MQ2_SPIKE',
    name: 'Elevated Air Quality / Smoke Trace',
    description: 'MQ analog output rises to ~2600 / 4095 and the DO comparator trips. Environmental warning without impacting fan mechanical health.'
  }
];

export class FanGuardDemoSimulator {
  private baselineRms: number = 0.030;
  private currentScenario: DemoScenario = 'HEALTHY_BASELINE';
  private sequence: number = 500;
  private consecutiveAbnormal: number = 0;
  private abnormalStartTimestamp: number | null = null;

  constructor(initialScenario: DemoScenario = 'HEALTHY_BASELINE') {
    this.currentScenario = initialScenario;
  }

  public setScenario(scenario: DemoScenario) {
    this.currentScenario = scenario;
    if (scenario === 'PERSISTENT_ABNORMAL') {
      this.consecutiveAbnormal = 4;
      if (!this.abnormalStartTimestamp) {
        this.abnormalStartTimestamp = Date.now() - 35000;
      }
    } else if (scenario === 'PROVISIONAL_WATCH') {
      this.consecutiveAbnormal = 1;
      this.abnormalStartTimestamp = Date.now() - 3000;
    } else {
      this.consecutiveAbnormal = 0;
      this.abnormalStartTimestamp = null;
    }
  }

  public getScenario(): DemoScenario {
    return this.currentScenario;
  }

  public getBaseline(): number {
    return this.baselineRms;
  }

  public setBaseline(val: number) {
    this.baselineRms = val;
  }

  /**
   * Generates a single timestamped simulated telemetry packet
   */
  public generateTelemetry(timestampIso?: string): FanGuardTelemetry {
    this.sequence++;
    const nowIso = timestampIso || new Date().toISOString();
    const jitter = (Math.random() - 0.5) * 0.003;

    let rms = this.baselineRms + jitter;
    let peak = rms * (2.1 + (Math.random() * 0.3));
    let ax = 0.015 + (Math.random() - 0.5) * 0.005;
    let ay = 0.012 + (Math.random() - 0.5) * 0.005;
    let az = 9.808 + (Math.random() - 0.5) * 0.010;
    let temp = 28.5 + (Math.random() - 0.5) * 0.4;
    let hum = 58.0 + (Math.random() - 0.5) * 1.5;
    let mq2 = 480 + Math.floor(Math.random() * 30); // 12-bit ESP32 ADC counts (0-4095)
    const gx = (Math.random() - 0.5) * 0.6;
    const gy = (Math.random() - 0.5) * 0.6;
    const gz = (Math.random() - 0.5) * 0.6;
    const dieTemp = 31.0 + (Math.random() - 0.5) * 0.3;
    let status: FanGuardHealthStatus = 'NORMAL';
    let recommendation = 'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.';

    switch (this.currentScenario) {
      case 'PROVISIONAL_WATCH':
        rms = 0.041 + jitter;
        peak = rms * 2.3;
        ax = 0.028; ay = 0.024;
        status = 'WATCH';
        recommendation = 'Vibration has increased compared with the recorded baseline. Observe the fan and inspect its mounting after switching off the power.';
        break;

      case 'PERSISTENT_ABNORMAL':
        rms = 0.058 + jitter;
        peak = rms * 2.5;
        ax = 0.048; ay = 0.042;
        status = 'ABNORMAL';
        recommendation = 'Persistent vibration deviation has been detected. Switch off the fan, wait until it stops completely, and arrange a qualified inspection if the condition continues.';
        break;

      case 'HIGH_HEAT_HUMIDITY':
        temp = 36.5 + (Math.random() - 0.5) * 0.5;
        hum = 82.0 + (Math.random() - 0.5) * 2.0;
        status = 'NORMAL';
        recommendation = 'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.';
        break;

      case 'MQ2_SPIKE':
        mq2 = 2600 + Math.floor(Math.random() * 120);
        status = 'NORMAL';
        recommendation = 'Elevated MQ-2 gas/air quality reading detected. Ensure room ventilation. Fan vibration remains within healthy baseline.';
        break;

      case 'HEALTHY_BASELINE':
      default:
        rms = 0.031 + jitter;
        status = 'NORMAL';
        recommendation = 'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.';
        break;
    }

    const devPct = parseFloat((((rms - this.baselineRms) / this.baselineRms) * 100).toFixed(2));
    const persistenceSec = this.abnormalStartTimestamp ? Math.round((Date.now() - this.abnormalStartTimestamp) / 1000) : 0;

    return {
      id: `DEMO-${this.sequence}`,
      device_id: 'fanguard-001 (DEMO)',
      timestamp: nowIso,
      sequence: this.sequence,
      sensors: {
        mpu6050: {
          ok: true,
          accel_x_ms2: parseFloat(ax.toFixed(4)),
          accel_y_ms2: parseFloat(ay.toFixed(4)),
          accel_z_ms2: parseFloat(az.toFixed(4)),
          gyro_x_dps: parseFloat(gx.toFixed(2)),
          gyro_y_dps: parseFloat(gy.toFixed(2)),
          gyro_z_dps: parseFloat(gz.toFixed(2)),
          die_temperature_c: parseFloat(dieTemp.toFixed(1)),
          vibration_rms_ms2: parseFloat(rms.toFixed(4)),
          vibration_peak_ms2: parseFloat(peak.toFixed(4)),
          healthy_baseline_ms2: this.baselineRms,
          deviation_pct: devPct
        },
        dht11: {
          ok: true,
          ambient_temperature_c: parseFloat(temp.toFixed(1)),
          humidity_pct: parseFloat(hum.toFixed(1)),
          sensor_type: 'DHT11 Ambient Air (Not Motor Core)'
        },
        mq2: {
          ok: true,
          raw_adc: mq2,
          adc_max: 4095,
          level_pct: parseFloat(((mq2 / 4095) * 100).toFixed(1)),
          digital_out: mq2 > 2000 ? 0 : 1, // module DO is active-LOW
          gas_detected: mq2 > 2000,
          status: mq2 > 2000 ? 'GAS_DETECTED' : 'NORMAL'
        },
        future_integrations: {
          rpm: { status: 'Pending Integration', value: null },
          motor_current_a: { status: 'Pending Integration', value: null },
          motor_temperature_c: { status: 'Pending Integration', value: null }
        }
      },
      fan: { rpm: null, current_a: null, bus_voltage_v: null, power_w: null, motor_temperature_c: null },
      safety: { state: 'ARMED', tripped: false, reason: null, motor_on: true, trip_count: 0, is_current: true },
      analysis: {
        baseline_rms_ms2: this.baselineRms,
        deviation_pct: devPct,
        status,
        consecutive_abnormal_windows: this.consecutiveAbnormal,
        persistence_seconds: persistenceSec
      },
      connection_status: 'online',
      operational_status: status,
      data_age_ms: 100,
      is_stale: false,
      is_demo: true,
      recommendation
    };
  }

  /**
   * Generates a series of historical simulated telemetry points for charts
   */
  public generateHistory(count: number = 30): FanGuardTelemetry[] {
    const list: FanGuardTelemetry[] = [];
    const now = Date.now();
    const stepMs = 2000;

    for (let i = count - 1; i >= 0; i--) {
      const t = new Date(now - i * stepMs).toISOString();
      list.push(this.generateTelemetry(t));
    }
    return list;
  }

  /**
   * Generates sample alerts for demo mode
   */
  public generateDemoAlerts(): FanGuardAlert[] {
    const alerts: FanGuardAlert[] = [];
    const now = Date.now();

    if (this.currentScenario === 'PERSISTENT_ABNORMAL') {
      alerts.push({
        id: 'FG-DEMO-ALT-001',
        timestamp: new Date(now - 30000).toISOString(),
        device_id: 'fanguard-001 (DEMO)',
        severity: 'CRITICAL',
        status: 'ACTIVE',
        observed_deviation_pct: 93.3,
        vibration_rms_ms2: 0.058,
        baseline_rms_ms2: 0.030,
        duration_abnormal_seconds: 35,
        message: 'Persistent vibration deviation of +93.3% detected across 4 consecutive windows.',
        recommendation: 'Persistent vibration deviation has been detected. Switch off the fan, wait until it stops completely, and arrange a qualified inspection if the condition continues.'
      });
    }

    if (this.currentScenario === 'PROVISIONAL_WATCH') {
      alerts.push({
        id: 'FG-DEMO-ALT-002',
        timestamp: new Date(now - 12000).toISOString(),
        device_id: 'fanguard-001 (DEMO)',
        severity: 'WATCH',
        status: 'ACTIVE',
        observed_deviation_pct: 36.6,
        vibration_rms_ms2: 0.041,
        baseline_rms_ms2: 0.030,
        duration_abnormal_seconds: 12,
        message: 'Provisional vibration increase of +36.6% observed.',
        recommendation: 'Vibration has increased compared with the recorded baseline. Observe the fan and inspect its mounting after switching off the power.'
      });
    }

    // Baseline alert
    alerts.push({
      id: 'FG-DEMO-ALT-003',
      timestamp: new Date(now - 300000).toISOString(),
      device_id: 'fanguard-001 (DEMO)',
      severity: 'INFO',
      status: 'ACKNOWLEDGED',
      observed_deviation_pct: 0.0,
      vibration_rms_ms2: 0.030,
      baseline_rms_ms2: 0.030,
      duration_abnormal_seconds: 0,
      message: 'FanGuard Healthy Baseline calibrated at 0.0300 m/s² under stable speed.',
      recommendation: 'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.'
    });

    return alerts;
  }
}

