const express = require('express');

/**
 * FanGuard IoT Ceiling Fan Health Monitoring API Router
 *
 * - Telemetry ingestion with device API-key authentication (contract v2, see FANGUARD_DOCUMENTATION.md)
 * - Server-authoritative timestamps (device clocks are not trusted)
 * - Per-device healthy baseline: auto-learned from the first N vibration windows,
 *   or set manually, and persisted in PostgreSQL across restarts
 * - Vibration RMS anomaly engine with window persistence & hysteresis
 * - Alerts raised only when severity escalates (not on every packet)
 * - PostgreSQL storage with in-memory fallback (pool may be null for tests)
 */
function createFanGuardRouter(pool) {
  const router = express.Router();

  const DEVICE_API_KEY = process.env.DEVICE_API_KEY || 'fanguard-device-key-2026';
  const OFFLINE_THRESHOLD_MS = parseInt(process.env.DEVICE_OFFLINE_THRESHOLD_MS, 10) || 15000;
  const STALE_THRESHOLD_MS = 8000;
  const LEARNING_WINDOWS = parseInt(process.env.BASELINE_LEARNING_WINDOWS, 10) || 15;
  const DEVICE_ID_PATTERN = /^[A-Za-z0-9_.-]{1,50}$/;

  // Phone push notifications via ntfy (https://ntfy.sh): install the ntfy app and subscribe to NTFY_TOPIC
  const NTFY_TOPIC = process.env.NTFY_TOPIC || '';
  const NTFY_SERVER = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
  const DASHBOARD_URL = process.env.DASHBOARD_URL || '';
  const PUSH_MIN_SEVERITY = process.env.PUSH_MIN_SEVERITY || 'WARNING';
  const COMMAND_TTL_MS = 60000;
  const SAFETY_STATES = ['DISABLED', 'LEARNING', 'ARMED', 'TRIPPED'];
  const SAFETY_REASON_TEXT = {
    SEVERE_VIBRATION: 'severe vibration above the trip multiple of the healthy baseline',
    ABS_VIBRATION: 'vibration above the absolute trip limit',
    SELF_TEST: 'self-test',
    OVERHEAT: 'motor over-temperature',
    OVERCURRENT: 'motor over-current'
  };

  const DEFAULT_THRESHOLDS = {
    noise_floor_ms2: 0.010,
    warning_threshold_pct: 20.0,
    critical_threshold_pct: 50.0,
    persistence_windows: 3,
    hysteresis_pct: 5.0
  };

  const SEVERITY_RANK = { INFO: 0, WATCH: 1, WARNING: 2, CRITICAL: 3 };

  // Columns returned to clients (raw_payload is kept in the DB for debugging only)
  const TELEMETRY_COLUMNS = `
    id, device_id, timestamp, sequence,
    accel_x_ms2, accel_y_ms2, accel_z_ms2,
    gyro_x_dps, gyro_y_dps, gyro_z_dps, mpu_temperature_c,
    vibration_rms_ms2, vibration_peak_ms2,
    ambient_temperature_c, humidity_pct,
    mq2_raw_adc, mq2_adc_max, mq2_digital_out, mq2_gas_detected,
    rpm, current_a, motor_temperature_c,
    baseline_rms_ms2, deviation_pct, status,
    firmware_version, wifi_rssi_dbm, uptime_s,
    bus_voltage_v, power_w, safety_state, safety_reason, motor_on, safety_trip_count`;

  // ------------------------------------------------------------------
  // Value helpers: never invent readings - missing/invalid becomes null
  // ------------------------------------------------------------------
  const toNum = (v) => {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const pick = (...vals) => {
    for (const v of vals) {
      const n = toNum(v);
      if (n !== null) return n;
    }
    return null;
  };
  const toInt = (v) => (v === null ? null : Math.round(v));
  const round = (v, digits) => (v === null ? null : Number(v.toFixed(digits)));
  const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };

  // ------------------------------------------------------------------
  // In-memory device state (anomaly persistence, baseline, fallback store)
  // ------------------------------------------------------------------
  const deviceState = new Map();

  function getDeviceTracker(deviceId) {
    if (!deviceState.has(deviceId)) {
      deviceState.set(deviceId, {
        consecutiveAbnormalWindows: 0,
        abnormalStartTime: null,
        currentStatus: 'INSUFFICIENT DATA',
        lastAlertSeverityRank: 0,
        lastSafetyState: null,
        pendingCommand: null,
        learningSamples: [],
        recentHistory: [],
        alerts: [],
        baseline: {
          baseline_rms_ms2: null,
          ...DEFAULT_THRESHOLDS,
          status: 'LEARNING',
          calibrated_at: null,
          sample_count: 0,
          notes: null
        }
      });
    }
    return deviceState.get(deviceId);
  }

  function baselineInfo(tracker) {
    const b = tracker.baseline;
    return {
      status: b.status,
      baseline_rms_ms2: b.baseline_rms_ms2,
      calibrated_at: b.calibrated_at,
      learning_collected: b.status === 'CALIBRATED' ? LEARNING_WINDOWS : tracker.learningSamples.length,
      learning_required: LEARNING_WINDOWS,
      notes: b.notes
    };
  }

  // ------------------------------------------------------------------
  // Schema migration + baseline restore (runs once, before first request)
  // ------------------------------------------------------------------
  async function ensureTables() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS fanguard_baselines (
          device_id VARCHAR(50) PRIMARY KEY,
          baseline_rms_ms2 REAL NOT NULL DEFAULT 0.030,
          noise_floor_ms2 REAL NOT NULL DEFAULT 0.010,
          warning_threshold_pct REAL NOT NULL DEFAULT 20.0,
          critical_threshold_pct REAL NOT NULL DEFAULT 50.0,
          persistence_windows INTEGER NOT NULL DEFAULT 3,
          hysteresis_pct REAL NOT NULL DEFAULT 5.0,
          calibrated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          sample_count INTEGER DEFAULT 3000,
          status VARCHAR(20) DEFAULT 'CALIBRATED',
          notes TEXT
      );

      CREATE TABLE IF NOT EXISTS fanguard_telemetry (
          id SERIAL PRIMARY KEY,
          device_id VARCHAR(50) NOT NULL,
          timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          sequence INTEGER,
          accel_x_ms2 REAL,
          accel_y_ms2 REAL,
          accel_z_ms2 REAL,
          vibration_rms_ms2 REAL,
          vibration_peak_ms2 REAL,
          ambient_temperature_c REAL,
          humidity_pct REAL,
          mq2_raw_adc INTEGER,
          rpm REAL,
          current_a REAL,
          motor_temperature_c REAL,
          baseline_rms_ms2 REAL,
          deviation_pct REAL,
          status VARCHAR(25) NOT NULL DEFAULT 'NORMAL',
          raw_payload JSONB
      );

      -- Contract v2 columns (additive, safe on existing data)
      ALTER TABLE fanguard_telemetry ALTER COLUMN vibration_rms_ms2 DROP NOT NULL;
      ALTER TABLE fanguard_telemetry
          ADD COLUMN IF NOT EXISTS gyro_x_dps REAL,
          ADD COLUMN IF NOT EXISTS gyro_y_dps REAL,
          ADD COLUMN IF NOT EXISTS gyro_z_dps REAL,
          ADD COLUMN IF NOT EXISTS mpu_temperature_c REAL,
          ADD COLUMN IF NOT EXISTS mq2_adc_max INTEGER,
          ADD COLUMN IF NOT EXISTS mq2_digital_out SMALLINT,
          ADD COLUMN IF NOT EXISTS mq2_gas_detected BOOLEAN,
          ADD COLUMN IF NOT EXISTS firmware_version VARCHAR(40),
          ADD COLUMN IF NOT EXISTS wifi_rssi_dbm INTEGER,
          ADD COLUMN IF NOT EXISTS uptime_s INTEGER,
          ADD COLUMN IF NOT EXISTS bus_voltage_v REAL,
          ADD COLUMN IF NOT EXISTS power_w REAL,
          ADD COLUMN IF NOT EXISTS safety_state VARCHAR(20),
          ADD COLUMN IF NOT EXISTS safety_reason VARCHAR(40),
          ADD COLUMN IF NOT EXISTS motor_on BOOLEAN,
          ADD COLUMN IF NOT EXISTS safety_trip_count INTEGER;

      CREATE INDEX IF NOT EXISTS idx_fanguard_device_time ON fanguard_telemetry(device_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS fanguard_alerts (
          id VARCHAR(50) PRIMARY KEY,
          timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          device_id VARCHAR(50) NOT NULL,
          severity VARCHAR(20) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
          observed_deviation_pct REAL,
          vibration_rms_ms2 REAL,
          baseline_rms_ms2 REAL,
          duration_abnormal_seconds INTEGER DEFAULT 0,
          message TEXT NOT NULL,
          recommendation TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_fanguard_alerts_device_time ON fanguard_alerts(device_id, timestamp DESC);
    `);
  }

  async function loadBaselines() {
    const result = await pool.query('SELECT * FROM fanguard_baselines');
    for (const row of result.rows) {
      const tracker = getDeviceTracker(row.device_id);
      Object.assign(tracker.baseline, {
        baseline_rms_ms2: row.baseline_rms_ms2,
        noise_floor_ms2: row.noise_floor_ms2,
        warning_threshold_pct: row.warning_threshold_pct,
        critical_threshold_pct: row.critical_threshold_pct,
        persistence_windows: row.persistence_windows,
        hysteresis_pct: row.hysteresis_pct,
        status: 'CALIBRATED',
        calibrated_at: row.calibrated_at,
        sample_count: row.sample_count,
        notes: row.notes
      });
      tracker.currentStatus = 'NORMAL';
    }
    return result.rows.length;
  }

  const ready = (async () => {
    if (!pool) return;
    try {
      await ensureTables();
      const n = await loadBaselines();
      console.log(`✅ FanGuard PostgreSQL tables verified, ${n} baseline(s) restored.`);
    } catch (err) {
      console.warn('⚠️ FanGuard DB init notice: PostgreSQL unavailable, using in-memory store.', err.message);
    }
  })();

  router.use(async (req, res, next) => {
    await ready;
    next();
  });

  async function persistBaseline(deviceId, b) {
    if (!pool) return;
    try {
      await pool.query(`
        INSERT INTO fanguard_baselines (
          device_id, baseline_rms_ms2, noise_floor_ms2, warning_threshold_pct, critical_threshold_pct,
          persistence_windows, hysteresis_pct, calibrated_at, sample_count, status, notes
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),$8,'CALIBRATED',$9)
        ON CONFLICT (device_id) DO UPDATE SET
          baseline_rms_ms2 = EXCLUDED.baseline_rms_ms2,
          noise_floor_ms2 = EXCLUDED.noise_floor_ms2,
          warning_threshold_pct = EXCLUDED.warning_threshold_pct,
          critical_threshold_pct = EXCLUDED.critical_threshold_pct,
          persistence_windows = EXCLUDED.persistence_windows,
          hysteresis_pct = EXCLUDED.hysteresis_pct,
          calibrated_at = NOW(),
          sample_count = EXCLUDED.sample_count,
          status = 'CALIBRATED',
          notes = EXCLUDED.notes;
      `, [
        deviceId, b.baseline_rms_ms2, b.noise_floor_ms2, b.warning_threshold_pct, b.critical_threshold_pct,
        b.persistence_windows, b.hysteresis_pct, b.sample_count, b.notes
      ]);
    } catch (err) {
      console.warn('⚠️ Could not persist FanGuard baseline:', err.message);
    }
  }

  // ------------------------------------------------------------------
  // Phone push (ntfy) + alert storage
  // ------------------------------------------------------------------
  function pushNotify(title, message, priority = 'default', tags = []) {
    if (!NTFY_TOPIC || typeof fetch !== 'function') return;
    // HTTP header values must be plain ASCII
    const headers = { Title: title.replace(/[^\x20-\x7E]/g, ''), Priority: priority, Tags: tags.join(',') };
    if (DASHBOARD_URL) headers.Click = DASHBOARD_URL;
    fetch(`${NTFY_SERVER}/${encodeURIComponent(NTFY_TOPIC)}`, {
      method: 'POST',
      body: message,
      headers,
      signal: AbortSignal.timeout(5000)
    }).catch(err => console.warn('⚠️ Push notification failed:', err.message));
  }

  function saveAlert(tracker, alert) {
    tracker.alerts.unshift(alert);
    if (tracker.alerts.length > 50) tracker.alerts.pop();
    if (!pool) return;
    pool.query(`
      INSERT INTO fanguard_alerts (
        id, timestamp, device_id, severity, status,
        observed_deviation_pct, vibration_rms_ms2, baseline_rms_ms2,
        duration_abnormal_seconds, message, recommendation
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (id) DO NOTHING;
    `, [
      alert.id, alert.timestamp, alert.device_id, alert.severity, alert.status,
      alert.observed_deviation_pct, alert.vibration_rms_ms2, alert.baseline_rms_ms2,
      alert.duration_abnormal_seconds, alert.message, alert.recommendation
    ]).catch(err => console.warn('Could not persist fanguard alert to PG:', err.message));
  }

  const newAlertId = () => `FG-ALT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // ------------------------------------------------------------------
  // Auth: X-API-Key header (or Bearer token / ?apiKey=)
  // ------------------------------------------------------------------
  function authenticateDevice(req, res, next) {
    if (process.env.DISABLE_API_AUTH === 'true') return next();

    let token = req.headers['x-api-key'] || req.headers['x-device-api-key'];
    const authHeader = req.headers['authorization'];
    if (!token && authHeader && authHeader.startsWith('Bearer ')) token = authHeader.substring(7).trim();
    if (!token && req.query.apiKey) token = req.query.apiKey;

    if (!token || token !== DEVICE_API_KEY) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Invalid or missing Device API Key',
        hint: 'Provide X-API-Key header matching configured DEVICE_API_KEY'
      });
    }
    next();
  }

  // ------------------------------------------------------------------
  // Recommendations (cautious & evidence-based)
  // ------------------------------------------------------------------
  function getRecommendation(status, tracker) {
    if (status === 'NORMAL') {
      return 'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.';
    }
    if (status === 'WATCH') {
      return 'Vibration has increased compared with the recorded baseline. Observe the fan and inspect its mounting after switching off the power.';
    }
    if (status === 'ABNORMAL') {
      return 'Persistent vibration deviation has been detected. Switch off the fan, wait until it stops completely, and arrange a qualified inspection if the condition continues.';
    }
    if (status === 'DEVICE OFFLINE') {
      return 'No recent telemetry. Check that the ESP32 is powered, connected to Wi-Fi, and can reach the server.';
    }
    if (tracker && tracker.baseline.status !== 'CALIBRATED') {
      return `Learning this fan's healthy vibration baseline (${tracker.learningSamples.length}/${LEARNING_WINDOWS} windows). Keep the fan running steadily at its normal speed.`;
    }
    return 'Vibration data unavailable (MPU6050 not reporting). Check the sensor wiring.';
  }

  function tripRecommendation(reason) {
    return reason === 'SELF_TEST'
      ? 'Fail-safe self-test: motor power is cut. Press the reset button on the device to restart the fan.'
      : 'STOP USE. The device cut motor power. Keep the fan switched off at the wall, inspect the blades and mounting, then press the reset button.';
  }

  // ------------------------------------------------------------------
  // Anomaly engine: relative deviation + persistence + hysteresis
  // ------------------------------------------------------------------
  function evaluateVibration(tracker, rms) {
    const b = tracker.baseline;
    const effectiveBaseline = Math.max(b.baseline_rms_ms2, b.noise_floor_ms2);
    const deviationPct = round(((rms - effectiveBaseline) / effectiveBaseline) * 100, 2);
    let status;

    if (deviationPct >= b.warning_threshold_pct) {
      tracker.consecutiveAbnormalWindows += 1;
      if (!tracker.abnormalStartTime) tracker.abnormalStartTime = Date.now();
      status = tracker.consecutiveAbnormalWindows >= b.persistence_windows ? 'ABNORMAL' : 'WATCH';
    } else if (
      (tracker.currentStatus === 'WATCH' || tracker.currentStatus === 'ABNORMAL') &&
      deviationPct > b.warning_threshold_pct - b.hysteresis_pct
    ) {
      status = tracker.currentStatus; // inside hysteresis band: hold state
    } else {
      tracker.consecutiveAbnormalWindows = 0;
      tracker.abnormalStartTime = null;
      status = 'NORMAL';
    }
    return { status, deviationPct };
  }

  function mqStatus(gasDetected, raw, adcMax) {
    if (gasDetected === true) return 'GAS_DETECTED';
    if (gasDetected === false) return 'NORMAL';
    // Legacy clients without a digital output: fall back to ~39% of full scale (400/1023)
    if (raw !== null && adcMax) return raw / adcMax > 0.39 ? 'ELEVATED_VOC' : 'NORMAL';
    return 'UNKNOWN';
  }

  // Build the nested API view of a stored (flat) telemetry record
  function toApiRecord(record, tracker) {
    const ageMs = Date.now() - new Date(record.timestamp).getTime();
    const isOffline = ageMs > OFFLINE_THRESHOLD_MS;
    const connectionStatus = isOffline ? 'offline' : (ageMs > STALE_THRESHOLD_MS ? 'stale' : 'online');
    const operationalStatus = isOffline ? 'DEVICE OFFLINE' : record.status;
    const adcMax = record.mq2_adc_max || 1023;

    return {
      ...record,
      connection_status: connectionStatus,
      operational_status: operationalStatus,
      data_age_ms: ageMs,
      is_stale: isOffline,
      sensors: {
        mpu6050: {
          ok: record.vibration_rms_ms2 !== null,
          accel_x_ms2: record.accel_x_ms2,
          accel_y_ms2: record.accel_y_ms2,
          accel_z_ms2: record.accel_z_ms2,
          gyro_x_dps: record.gyro_x_dps ?? null,
          gyro_y_dps: record.gyro_y_dps ?? null,
          gyro_z_dps: record.gyro_z_dps ?? null,
          die_temperature_c: record.mpu_temperature_c ?? null,
          vibration_rms_ms2: record.vibration_rms_ms2,
          vibration_peak_ms2: record.vibration_peak_ms2,
          healthy_baseline_ms2: record.baseline_rms_ms2,
          deviation_pct: record.deviation_pct
        },
        dht11: {
          ok: record.ambient_temperature_c !== null,
          ambient_temperature_c: record.ambient_temperature_c,
          humidity_pct: record.humidity_pct,
          sensor_type: 'DHT11 Ambient Air (Not Motor Core)'
        },
        mq2: {
          ok: record.mq2_raw_adc !== null,
          raw_adc: record.mq2_raw_adc,
          adc_max: adcMax,
          level_pct: record.mq2_raw_adc !== null ? round((record.mq2_raw_adc / adcMax) * 100, 1) : null,
          digital_out: record.mq2_digital_out ?? null,
          gas_detected: record.mq2_gas_detected ?? null,
          status: mqStatus(record.mq2_gas_detected ?? null, record.mq2_raw_adc, adcMax)
        },
        future_integrations: {
          rpm: { status: 'Pending Integration', value: record.rpm },
          motor_current_a: { status: 'Pending Integration', value: record.current_a },
          motor_temperature_c: { status: 'Pending Integration', value: record.motor_temperature_c }
        }
      },
      meta: {
        firmware: record.firmware_version ?? null,
        wifi_rssi_dbm: record.wifi_rssi_dbm ?? null,
        uptime_s: record.uptime_s ?? null
      },
      fan: {
        rpm: record.rpm,
        current_a: record.current_a,
        bus_voltage_v: record.bus_voltage_v ?? null,
        power_w: record.power_w ?? null,
        motor_temperature_c: record.motor_temperature_c
      },
      // Last state reported by the device's own fail-safe (null for firmware without one)
      safety: record.safety_state ? {
        state: record.safety_state,
        tripped: record.safety_state === 'TRIPPED',
        reason: record.safety_reason ?? null,
        reason_text: record.safety_reason ? (SAFETY_REASON_TEXT[record.safety_reason] || record.safety_reason) : null,
        motor_on: record.motor_on ?? null,
        trip_count: record.safety_trip_count ?? null,
        is_current: !isOffline
      } : null,
      pending_command: tracker.pendingCommand ? tracker.pendingCommand.command : null,
      baseline: baselineInfo(tracker),
      recommendation: (!isOffline && record.safety_state === 'TRIPPED')
        ? tripRecommendation(record.safety_reason)
        : getRecommendation(operationalStatus, tracker)
    };
  }

  async function fetchLatestRecord(deviceId, tracker) {
    if (pool) {
      try {
        const result = await pool.query(
          `SELECT ${TELEMETRY_COLUMNS} FROM fanguard_telemetry WHERE device_id = $1 ORDER BY timestamp DESC LIMIT 1`,
          [deviceId]
        );
        if (result.rows.length > 0) return result.rows[0];
      } catch (dbErr) {
        // fall back to memory
      }
    }
    return tracker.recentHistory.length > 0 ? tracker.recentHistory[tracker.recentHistory.length - 1] : null;
  }

  // ========================================================
  // 1. POST /telemetry - Ingest ESP32 telemetry (contract v2)
  // ========================================================
  router.post('/telemetry', authenticateDevice, async (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ success: false, error: 'Malformed JSON payload' });
      }

      const rawId = body.device_id ?? body.deviceId ?? 'fanguard-001';
      const deviceId = String(rawId).trim();
      if (!DEVICE_ID_PATTERN.test(deviceId)) {
        return res.status(400).json({
          success: false,
          error: 'device_id must be 1-50 characters of letters, digits, "-", "_" or "."'
        });
      }

      const sensors = (body.sensors && typeof body.sensors === 'object') ? body.sensors : {};
      const mpu = sensors.mpu6050 || {};
      const dht = sensors.dht11 || {};
      const mq = sensors.mq2 || sensors.mq || {};
      const fan = body.fan || {};
      const meta = body.meta || {};

      // A sensor block with "ok": false means the firmware could not read it -> store nulls
      const mpuOk = mpu.ok !== false;
      const dhtOk = dht.ok !== false;
      const mqOk = mq.ok !== false;

      const accelX = mpuOk ? pick(body.accel_x_ms2, mpu.accel_x_ms2) : null;
      const accelY = mpuOk ? pick(body.accel_y_ms2, mpu.accel_y_ms2) : null;
      const accelZ = mpuOk ? pick(body.accel_z_ms2, mpu.accel_z_ms2) : null;
      const gyroX = mpuOk ? pick(body.gyro_x_dps, mpu.gyro_x_dps) : null;
      const gyroY = mpuOk ? pick(body.gyro_y_dps, mpu.gyro_y_dps) : null;
      const gyroZ = mpuOk ? pick(body.gyro_z_dps, mpu.gyro_z_dps) : null;
      const mpuTemp = mpuOk ? pick(body.mpu_temperature_c, mpu.die_temperature_c) : null;
      const vibrationRms = round(mpuOk ? pick(body.vibration_rms_ms2, mpu.vibration_rms_ms2) : null, 4);
      const vibrationPeak = round(mpuOk ? pick(body.vibration_peak_ms2, mpu.vibration_peak_ms2) : null, 4);

      const ambientTemp = dhtOk ? pick(body.ambient_temperature_c, dht.ambient_temperature_c, body.temperature) : null;
      const humidity = dhtOk ? pick(body.humidity_pct, dht.humidity_pct, body.humidity) : null;

      const mqRaw = toInt(mqOk ? pick(body.mq2_raw_adc, mq.raw_adc, body.mq2_raw) : null);
      const mqAdcMax = toInt(pick(mq.adc_max, body.mq2_adc_max)) || 1023; // legacy clients sent 10-bit values
      const mqDigital = toInt(mqOk ? pick(mq.digital_out, body.mq2_digital_out) : null);
      let mqGasDetected = null;
      if (mqOk && typeof mq.gas_detected === 'boolean') mqGasDetected = mq.gas_detected;
      else if (mqDigital !== null) mqGasDetected = mqDigital === 0; // Flying-Fish style modules pull DO LOW on detection

      const hasAnyReading = [vibrationRms, accelX, ambientTemp, humidity, mqRaw].some(v => v !== null);
      if (!hasAnyReading && !body.sensors) {
        return res.status(400).json({
          success: false,
          error: 'Payload contains no sensor readings',
          hint: 'Send a "sensors" object with mpu6050 / dht11 / mq2 blocks'
        });
      }

      const tracker = getDeviceTracker(deviceId);
      const timestamp = new Date().toISOString(); // server receive time is authoritative
      const sequence = toInt(pick(body.sequence)) ?? (tracker.recentHistory.length + 1);
      const firmware = typeof meta.firmware === 'string' ? meta.firmware.slice(0, 40) : null;
      const wifiRssi = toInt(pick(meta.wifi_rssi_dbm));
      const uptimeS = toInt(pick(meta.uptime_s));

      const rpm = toNum(fan.rpm);
      const currentA = toNum(fan.current_a);
      const motorTemp = toNum(fan.motor_temperature_c);
      const busVoltage = toNum(fan.bus_voltage_v);
      const powerW = toNum(fan.power_w);

      // On-device fail-safe report (firmware v2.1+); absent for older clients
      const safety = (body.safety && typeof body.safety === 'object') ? body.safety : null;
      const safetyState = safety && SAFETY_STATES.includes(safety.state) ? safety.state : null;
      const safetyReason = safety && typeof safety.reason === 'string' ? safety.reason.slice(0, 40) : null;
      const motorOn = safety && typeof safety.motor_on === 'boolean' ? safety.motor_on : null;
      const safetyTripCount = safety ? toInt(toNum(safety.trip_count)) : null;
      const motorStopped = motorOn === false;

      // ---- Baseline learning / anomaly evaluation ----
      const b = tracker.baseline;
      let status = 'INSUFFICIENT DATA';
      let deviationPct = null;
      let baselineJustLearned = false;

      if (motorStopped) {
        // Fan stopped by the fail-safe: neither learn from nor classify a stationary rotor; keep the last status
        status = tracker.currentStatus;
      } else if (vibrationRms !== null) {
        if (b.status !== 'CALIBRATED') {
          tracker.learningSamples.push(vibrationRms);
          if (tracker.learningSamples.length >= LEARNING_WINDOWS) {
            b.baseline_rms_ms2 = round(Math.max(median(tracker.learningSamples), b.noise_floor_ms2), 4);
            b.status = 'CALIBRATED';
            b.calibrated_at = timestamp;
            b.sample_count = tracker.learningSamples.length;
            b.notes = `Auto-learned: median RMS of first ${tracker.learningSamples.length} windows`;
            tracker.learningSamples = [];
            tracker.consecutiveAbnormalWindows = 0;
            tracker.abnormalStartTime = null;
            tracker.currentStatus = 'NORMAL';
            baselineJustLearned = true;
            await persistBaseline(deviceId, b);
            console.log(`📐 [${deviceId}] Baseline learned: ${b.baseline_rms_ms2} m/s²`);
          }
        }
        if (b.status === 'CALIBRATED') {
          ({ status, deviationPct } = evaluateVibration(tracker, vibrationRms));
        }
      }

      if (vibrationRms !== null && !motorStopped) tracker.currentStatus = status;
      const baselineRms = b.status === 'CALIBRATED' ? b.baseline_rms_ms2 : null;
      const persistenceSeconds = tracker.abnormalStartTime ? Math.round((Date.now() - tracker.abnormalStartTime) / 1000) : 0;
      const recommendation = safetyState === 'TRIPPED'
        ? tripRecommendation(safetyReason)
        : getRecommendation(status, tracker);

      // ---- Alerts: only when severity escalates within an episode ----
      let alertCreated = null;
      if (!motorStopped && (status === 'WATCH' || status === 'ABNORMAL')) {
        const severity = status === 'ABNORMAL'
          ? (deviationPct >= b.critical_threshold_pct ? 'CRITICAL' : 'WARNING')
          : 'WATCH';
        if (SEVERITY_RANK[severity] > tracker.lastAlertSeverityRank) {
          tracker.lastAlertSeverityRank = SEVERITY_RANK[severity];
          alertCreated = {
            id: newAlertId(),
            timestamp,
            device_id: deviceId,
            severity,
            status: 'ACTIVE',
            observed_deviation_pct: deviationPct,
            vibration_rms_ms2: vibrationRms,
            baseline_rms_ms2: baselineRms,
            duration_abnormal_seconds: persistenceSeconds,
            message: `${status === 'ABNORMAL' ? 'Persistent' : 'Provisional'} vibration deviation of ${deviationPct > 0 ? '+' : ''}${deviationPct}% detected (RMS: ${vibrationRms} m/s², Baseline: ${baselineRms} m/s²).`,
            recommendation
          };
          saveAlert(tracker, alertCreated);
          if (SEVERITY_RANK[severity] >= (SEVERITY_RANK[PUSH_MIN_SEVERITY] ?? 2)) {
            pushNotify(
              `FanGuard ${severity}: vibration ${deviationPct > 0 ? '+' : ''}${deviationPct}% vs baseline`,
              `${deviceId}: ${alertCreated.message} ${recommendation}`,
              severity === 'CRITICAL' ? 'high' : 'default',
              ['warning']
            );
          }
        }
      } else if (status === 'NORMAL') {
        tracker.lastAlertSeverityRank = 0;
      }

      // ---- Fail-safe transitions reported by the device ----
      let safetyAlertCreated = null;
      if (safetyState) {
        const wasTripped = tracker.lastSafetyState === 'TRIPPED';
        if (safetyState === 'TRIPPED' && !wasTripped) {
          const selfTest = safetyReason === 'SELF_TEST';
          safetyAlertCreated = {
            id: newAlertId(),
            timestamp,
            device_id: deviceId,
            severity: selfTest ? 'INFO' : 'CRITICAL',
            status: 'ACTIVE',
            observed_deviation_pct: deviationPct,
            vibration_rms_ms2: vibrationRms,
            baseline_rms_ms2: baselineRms,
            duration_abnormal_seconds: 0,
            message: selfTest
              ? 'Fail-safe SELF-TEST: the device cut motor power as designed (no fault was present).'
              : `Fail-safe tripped on the device: ${SAFETY_REASON_TEXT[safetyReason] || safetyReason || 'unknown reason'}. Motor power was cut.`,
            recommendation: selfTest
              ? 'Self-test passed if the fan stopped and the buzzer sounded. Press the reset button on the device to restart the fan.'
              : 'STOP USE. Keep the fan switched off at the wall, wait until it stops completely, and inspect the blades and mounting. Press the reset button only after the fault is fixed.'
          };
          saveAlert(tracker, safetyAlertCreated);
          pushNotify(
            selfTest ? 'FanGuard self-test: fan stopped as designed' : 'FanGuard STOP USE: fail-safe tripped',
            `${deviceId}: ${safetyAlertCreated.message} ${safetyAlertCreated.recommendation}`,
            selfTest ? 'default' : 'urgent',
            selfTest ? ['white_check_mark'] : ['rotating_light']
          );
        } else if (safetyState !== 'TRIPPED' && wasTripped) {
          pushNotify('FanGuard: fan restarted', `${deviceId}: the fail-safe was reset on the device and motor power is back on.`, 'low', ['arrows_counterclockwise']);
        }
        tracker.lastSafetyState = safetyState;
      }

      // ---- Pending dashboard command (delivered once, in this response) ----
      let command = null;
      if (tracker.pendingCommand && Date.now() - tracker.pendingCommand.at < COMMAND_TTL_MS) {
        command = tracker.pendingCommand.command;
      }
      tracker.pendingCommand = null;

      // ---- Store ----
      const record = {
        id: Date.now(),
        device_id: deviceId,
        timestamp,
        sequence,
        accel_x_ms2: accelX,
        accel_y_ms2: accelY,
        accel_z_ms2: accelZ,
        gyro_x_dps: gyroX,
        gyro_y_dps: gyroY,
        gyro_z_dps: gyroZ,
        mpu_temperature_c: mpuTemp,
        vibration_rms_ms2: vibrationRms,
        vibration_peak_ms2: vibrationPeak,
        ambient_temperature_c: ambientTemp,
        humidity_pct: humidity,
        mq2_raw_adc: mqRaw,
        mq2_adc_max: mqAdcMax,
        mq2_digital_out: mqDigital,
        mq2_gas_detected: mqGasDetected,
        rpm,
        current_a: currentA,
        motor_temperature_c: motorTemp,
        baseline_rms_ms2: baselineRms,
        deviation_pct: deviationPct,
        status,
        firmware_version: firmware,
        wifi_rssi_dbm: wifiRssi,
        uptime_s: uptimeS,
        bus_voltage_v: busVoltage,
        power_w: powerW,
        safety_state: safetyState,
        safety_reason: safetyReason,
        motor_on: motorOn,
        safety_trip_count: safetyTripCount
      };

      tracker.recentHistory.push(record);
      if (tracker.recentHistory.length > 500) tracker.recentHistory.shift();

      if (pool) {
        try {
          const insertRes = await pool.query(`
            INSERT INTO fanguard_telemetry (
              device_id, timestamp, sequence,
              accel_x_ms2, accel_y_ms2, accel_z_ms2,
              gyro_x_dps, gyro_y_dps, gyro_z_dps, mpu_temperature_c,
              vibration_rms_ms2, vibration_peak_ms2,
              ambient_temperature_c, humidity_pct,
              mq2_raw_adc, mq2_adc_max, mq2_digital_out, mq2_gas_detected,
              rpm, current_a, motor_temperature_c,
              baseline_rms_ms2, deviation_pct, status,
              firmware_version, wifi_rssi_dbm, uptime_s, raw_payload,
              bus_voltage_v, power_w, safety_state, safety_reason, motor_on, safety_trip_count
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34)
            RETURNING id;
          `, [
            deviceId, timestamp, sequence,
            accelX, accelY, accelZ,
            gyroX, gyroY, gyroZ, mpuTemp,
            vibrationRms, vibrationPeak,
            ambientTemp, humidity,
            mqRaw, mqAdcMax, mqDigital, mqGasDetected,
            rpm, currentA, motorTemp,
            baselineRms, deviationPct, status,
            firmware, wifiRssi, uptimeS, JSON.stringify(body),
            busVoltage, powerW, safetyState, safetyReason, motorOn, safetyTripCount
          ]);
          if (insertRes.rows.length > 0) record.id = insertRes.rows[0].id;
        } catch (dbErr) {
          console.warn('⚠️ Telemetry stored in-memory (PostgreSQL write failed):', dbErr.message);
        }
      }

      res.status(201).json({
        success: true,
        data: {
          received: true,
          id: record.id,
          device_id: deviceId,
          timestamp,
          sequence,
          analysis: {
            vibration_rms_ms2: vibrationRms,
            baseline_rms_ms2: baselineRms,
            deviation_pct: deviationPct,
            status,
            consecutive_abnormal_windows: tracker.consecutiveAbnormalWindows,
            persistence_seconds: persistenceSeconds
          },
          baseline: { ...baselineInfo(tracker), just_learned: baselineJustLearned },
          alert_created: alertCreated ? alertCreated.id : (safetyAlertCreated ? safetyAlertCreated.id : null),
          command,
          recommendation
        }
      });
    } catch (err) {
      console.error('Error processing FanGuard telemetry:', err);
      res.status(500).json({ success: false, error: 'Internal server error processing telemetry' });
    }
  });

  // ========================================================
  // 2. GET /devices/:device_id/latest
  // ========================================================
  router.get('/devices/:device_id/latest', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const tracker = getDeviceTracker(deviceId);
      const record = await fetchLatestRecord(deviceId, tracker);

      if (!record) {
        return res.status(404).json({ success: false, error: `No telemetry found for device ${deviceId}` });
      }

      res.json({ success: true, data: toApiRecord(record, tracker), timestamp: new Date().toISOString() });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 3. GET /devices/:device_id/history?limit=100
  // ========================================================
  router.get('/devices/:device_id/history', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
      const tracker = getDeviceTracker(deviceId);

      let records = [];
      if (pool) {
        try {
          const result = await pool.query(
            `SELECT ${TELEMETRY_COLUMNS} FROM fanguard_telemetry WHERE device_id = $1 ORDER BY timestamp DESC LIMIT $2`,
            [deviceId, limit]
          );
          records = result.rows.reverse(); // chronological order
        } catch (dbErr) {
          // fall back to memory
        }
      }
      if (records.length === 0 && tracker.recentHistory.length > 0) {
        records = tracker.recentHistory.slice(-limit);
      }

      res.json({
        success: true,
        data: {
          device_id: deviceId,
          total: records.length,
          baseline_rms_ms2: tracker.baseline.baseline_rms_ms2,
          baseline: baselineInfo(tracker),
          records
        }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 4. GET /devices/:device_id/health
  // ========================================================
  router.get('/devices/:device_id/health', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const tracker = getDeviceTracker(deviceId);
      const latest = await fetchLatestRecord(deviceId, tracker);

      if (!latest) {
        return res.json({
          success: true,
          data: {
            device_id: deviceId,
            status: 'INSUFFICIENT DATA',
            current_vibration_rms_ms2: null,
            baseline_rms_ms2: tracker.baseline.baseline_rms_ms2,
            deviation_pct: null,
            classification: 'INSUFFICIENT DATA',
            last_updated: null,
            is_offline: true,
            active_alerts_count: 0,
            active_alerts: [],
            baseline: baselineInfo(tracker),
            recommendation: 'No telemetry received yet. Switch on the fan and make sure the ESP32 is powered.'
          }
        });
      }

      const ageMs = Date.now() - new Date(latest.timestamp).getTime();
      const isOffline = ageMs > OFFLINE_THRESHOLD_MS;
      const status = isOffline ? 'DEVICE OFFLINE' : latest.status;
      const activeAlerts = tracker.alerts.filter(a => a.status === 'ACTIVE');

      res.json({
        success: true,
        data: {
          device_id: deviceId,
          status,
          current_vibration_rms_ms2: latest.vibration_rms_ms2,
          baseline_rms_ms2: tracker.baseline.baseline_rms_ms2,
          deviation_pct: latest.deviation_pct,
          classification: status,
          last_updated: latest.timestamp,
          data_age_seconds: Math.round(ageMs / 1000),
          is_offline: isOffline,
          consecutive_abnormal_windows: tracker.consecutiveAbnormalWindows,
          active_alerts_count: activeAlerts.length,
          active_alerts: activeAlerts.slice(0, 5),
          baseline: baselineInfo(tracker),
          recommendation: getRecommendation(status, tracker),
          experimental_scoring_formula: 'deviation_pct = ((vibration_rms - baseline_rms) / max(baseline_rms, noise_floor)) * 100'
        }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 5. GET & ACKNOWLEDGE alerts
  // ========================================================
  router.get('/devices/:device_id/alerts', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const tracker = getDeviceTracker(deviceId);
      let alerts = [];

      if (pool) {
        try {
          const result = await pool.query(
            'SELECT * FROM fanguard_alerts WHERE device_id = $1 ORDER BY timestamp DESC LIMIT 50',
            [deviceId]
          );
          alerts = result.rows;
        } catch (dbErr) {
          // fall back to memory
        }
      }
      if (alerts.length === 0) alerts = tracker.alerts;

      res.json({ success: true, data: alerts });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/devices/:device_id/alerts/:id/acknowledge', async (req, res) => {
    try {
      const { device_id, id } = req.params;
      const tracker = getDeviceTracker(device_id);
      const memAlert = tracker.alerts.find(a => a.id === id);
      if (memAlert) memAlert.status = 'ACKNOWLEDGED';

      if (pool) {
        try {
          await pool.query(
            "UPDATE fanguard_alerts SET status = 'ACKNOWLEDGED' WHERE id = $1 AND device_id = $2",
            [id, device_id]
          );
        } catch (dbErr) {
          // silent
        }
      }
      res.json({ success: true, message: `Alert ${id} acknowledged successfully.` });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 6. Baseline: GET current, POST manual value or {"mode":"auto"} to re-learn
  // ========================================================
  router.get('/devices/:device_id/baseline', (req, res) => {
    const tracker = getDeviceTracker(req.params.device_id);
    res.json({ success: true, data: { device_id: req.params.device_id, ...tracker.baseline, ...baselineInfo(tracker) } });
  });

  router.post('/devices/:device_id/baseline', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const body = req.body || {};
      const tracker = getDeviceTracker(deviceId);
      const b = tracker.baseline;

      if (body.mode === 'auto') {
        b.baseline_rms_ms2 = null;
        b.status = 'LEARNING';
        b.calibrated_at = null;
        b.notes = null;
        tracker.learningSamples = [];
        tracker.consecutiveAbnormalWindows = 0;
        tracker.abnormalStartTime = null;
        tracker.currentStatus = 'INSUFFICIENT DATA';
        tracker.lastAlertSeverityRank = 0;
        if (pool) {
          try {
            await pool.query('DELETE FROM fanguard_baselines WHERE device_id = $1', [deviceId]);
          } catch (dbErr) {
            console.warn('DB baseline reset notice:', dbErr.message);
          }
        }
        return res.json({
          success: true,
          message: `Baseline for ${deviceId} reset. Learning from the next ${LEARNING_WINDOWS} vibration windows.`,
          data: { device_id: deviceId, ...b, ...baselineInfo(tracker) }
        });
      }

      const value = toNum(body.baseline_rms_ms2);
      if (value === null || value <= 0) {
        return res.status(400).json({
          success: false,
          error: 'Provide a positive baseline_rms_ms2, or {"mode":"auto"} to re-learn from live data'
        });
      }

      b.baseline_rms_ms2 = round(value, 4);
      if (toNum(body.warning_threshold_pct) !== null) b.warning_threshold_pct = toNum(body.warning_threshold_pct);
      if (toNum(body.critical_threshold_pct) !== null) b.critical_threshold_pct = toNum(body.critical_threshold_pct);
      if (toNum(body.persistence_windows) !== null) b.persistence_windows = toInt(toNum(body.persistence_windows));
      if (toNum(body.hysteresis_pct) !== null) b.hysteresis_pct = toNum(body.hysteresis_pct);
      b.status = 'CALIBRATED';
      b.calibrated_at = new Date().toISOString();
      b.sample_count = 0;
      b.notes = typeof body.notes === 'string' ? body.notes : 'Set manually via FanGuard API';
      tracker.learningSamples = [];
      if (tracker.currentStatus === 'INSUFFICIENT DATA') tracker.currentStatus = 'NORMAL';
      await persistBaseline(deviceId, b);

      res.json({
        success: true,
        message: `Healthy baseline for ${deviceId} updated successfully to ${b.baseline_rms_ms2} m/s²`,
        data: { device_id: deviceId, ...b }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 8. POST /devices/:device_id/commands {"command":"self_test"}
  //    Queued here, delivered in the response to the device's next packet (~2 s)
  // ========================================================
  router.post('/devices/:device_id/commands', (req, res) => {
    const deviceId = req.params.device_id;
    const command = (req.body || {}).command;
    if (!DEVICE_ID_PATTERN.test(deviceId)) {
      return res.status(400).json({ success: false, error: 'Invalid device_id' });
    }
    if (command !== 'self_test') {
      return res.status(400).json({ success: false, error: 'Supported commands: "self_test"' });
    }
    const tracker = getDeviceTracker(deviceId);
    tracker.pendingCommand = { command, at: Date.now() };
    res.status(202).json({
      success: true,
      message: 'Self-test queued. The device runs it when it sends its next packet (within about 2 s).',
      data: { device_id: deviceId, command, expires_in_s: COMMAND_TTL_MS / 1000 }
    });
  });

  // ========================================================
  // 9. GET /devices/:device_id/stats?minutes=30 - numbers for test reports
  // ========================================================
  router.get('/devices/:device_id/stats', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const minutes = Math.min(Math.max(parseInt(req.query.minutes, 10) || 30, 1), 1440);
      const sinceMs = Date.now() - minutes * 60000;
      const tracker = getDeviceTracker(deviceId);

      let rows = null;
      if (pool) {
        try {
          const result = await pool.query(
            `SELECT timestamp, sequence, status, vibration_rms_ms2, safety_state, safety_reason
             FROM fanguard_telemetry WHERE device_id = $1 AND timestamp >= $2 ORDER BY timestamp ASC`,
            [deviceId, new Date(sinceMs).toISOString()]
          );
          rows = result.rows;
        } catch (dbErr) {
          // fall back to memory
        }
      }
      if (!rows || rows.length === 0) {
        rows = tracker.recentHistory.filter(r => new Date(r.timestamp).getTime() >= sinceMs);
      }

      // Packet delivery: the sequence counter restarts at 1 when the ESP32 reboots, so count per run
      let expected = 0;
      let runStart = null;
      let prev = null;
      for (const r of rows) {
        if (r.sequence === null || r.sequence === undefined) continue;
        if (prev === null || r.sequence <= prev) {
          if (runStart !== null) expected += prev - runStart + 1;
          runStart = r.sequence;
        }
        prev = r.sequence;
      }
      if (runStart !== null) expected += prev - runStart + 1;

      const statusCounts = {};
      let abnormalEpisodes = 0, watchEpisodes = 0, trips = 0, selfTests = 0;
      let prevStatus = null, prevSafety = null;
      for (const r of rows) {
        statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
        if (r.status === 'ABNORMAL' && prevStatus !== 'ABNORMAL') abnormalEpisodes++;
        if (r.status === 'WATCH' && prevStatus !== 'WATCH' && prevStatus !== 'ABNORMAL') watchEpisodes++;
        if (r.safety_state === 'TRIPPED' && prevSafety !== 'TRIPPED') {
          if (r.safety_reason === 'SELF_TEST') selfTests++; else trips++;
        }
        prevStatus = r.status;
        prevSafety = r.safety_state;
      }

      const rms = rows.map(r => r.vibration_rms_ms2).filter(v => v !== null && v !== undefined).sort((a, x) => a - x);
      const pct = p => (rms.length ? rms[Math.round(p * (rms.length - 1))] : null);

      res.json({
        success: true,
        data: {
          device_id: deviceId,
          minutes,
          from: rows.length ? rows[0].timestamp : null,
          to: rows.length ? rows[rows.length - 1].timestamp : null,
          packets_received: rows.length,
          packets_expected: expected,
          delivery_pct: expected ? round((Math.min(rows.length, expected) / expected) * 100, 1) : null,
          status_counts: statusCounts,
          watch_episodes: watchEpisodes,
          abnormal_episodes: abnormalEpisodes,
          failsafe_trips: trips,
          self_tests: selfTests,
          rms_ms2: { median: pct(0.5), p95: pct(0.95), max: rms.length ? rms[rms.length - 1] : null },
          baseline_rms_ms2: tracker.baseline.baseline_rms_ms2
        }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 7. GET /devices - List FanGuard devices
  // ========================================================
  router.get('/devices', (req, res) => {
    try {
      const ids = new Set(['fanguard-001', ...deviceState.keys()]);
      const devices = [...ids].map(id => {
        const tracker = getDeviceTracker(id);
        const last = tracker.recentHistory[tracker.recentHistory.length - 1];
        return {
          device_id: id,
          name: id === 'fanguard-001' ? 'Ceiling Fan Node (FG-01)' : id,
          status: tracker.currentStatus,
          baseline_rms_ms2: tracker.baseline.baseline_rms_ms2,
          baseline_status: tracker.baseline.status,
          last_seen: last ? last.timestamp : null
        };
      });
      res.json({ success: true, data: devices });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  return router;
}

module.exports = createFanGuardRouter;
