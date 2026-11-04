const express = require('express');

/**
 * FanGuard IoT Ceiling Fan Health Monitoring API Router
 * Implements:
 * - Telemetry Ingestion with Device Key Authentication
 * - Healthy Baseline & Relative Deviation Calculation
 * - Vibration RMS Dynamic Anomaly Engine with Window Persistence & Hysteresis
 * - Dual Storage: PostgreSQL with automatic In-Memory Fallback
 */
function createFanGuardRouter(pool) {
  const router = express.Router();

  // Configurable Device API Secret
  const DEVICE_API_KEY = process.env.DEVICE_API_KEY || 'fanguard-device-key-2026';
  const OFFLINE_THRESHOLD_MS = parseInt(process.env.DEVICE_OFFLINE_THRESHOLD_MS, 10) || 15000;

  // In-memory state tracking for anomaly persistence & local dev fallback
  const deviceState = new Map();

  // Helper to get or init device in-memory tracker
  function getDeviceTracker(deviceId) {
    if (!deviceState.has(deviceId)) {
      deviceState.set(deviceId, {
        consecutiveAbnormalWindows: 0,
        abnormalStartTime: null,
        currentStatus: 'NORMAL',
        recentHistory: [],
        alerts: [],
        baseline: {
          baseline_rms_ms2: 0.030,
          noise_floor_ms2: 0.010,
          warning_threshold_pct: 20.0,
          critical_threshold_pct: 50.0,
          persistence_windows: 3,
          hysteresis_pct: 5.0,
          status: 'CALIBRATED',
          calibrated_at: new Date().toISOString()
        }
      });
    }
    return deviceState.get(deviceId);
  }

  // Pre-seed fanguard-001 in memory
  const defaultTracker = getDeviceTracker('fanguard-001');
  const now = Date.now();
  for (let i = 4; i >= 0; i--) {
    const t = new Date(now - i * 5000).toISOString();
    defaultTracker.recentHistory.push({
      id: 100 + (4 - i),
      device_id: 'fanguard-001',
      timestamp: t,
      sequence: 100 + (4 - i),
      accel_x_ms2: 0.016,
      accel_y_ms2: 0.014,
      accel_z_ms2: 9.808,
      vibration_rms_ms2: 0.031,
      vibration_peak_ms2: 0.076,
      ambient_temperature_c: 28.6,
      humidity_pct: 58.0,
      mq2_raw_adc: 118,
      rpm: null,
      current_a: null,
      motor_temperature_c: null,
      baseline_rms_ms2: 0.030,
      deviation_pct: 3.33,
      status: 'NORMAL'
    });
  }

  // Ensure tables exist on startup if DB is connected
  async function ensureTables() {
    if (!pool) return;
    try {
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
            vibration_rms_ms2 REAL NOT NULL,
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
      `);
      console.log('✅ FanGuard PostgreSQL tables verified.');
    } catch (err) {
      console.warn('⚠️ FanGuard DB init notice: PostgreSQL not yet available, in-memory store ready.', err.message);
    }
  }
  ensureTables();

  // Authentication Middleware for Telemetry Ingestion
  function authenticateDevice(req, res, next) {
    const headerKey = req.headers['x-api-key'] || req.headers['x-device-api-key'];
    const authHeader = req.headers['authorization'];
    let token = headerKey;

    if (!token && authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    }
    if (!token && req.query.apiKey) {
      token = req.query.apiKey;
    }

    // Allow development bypass if process.env.DISABLE_API_AUTH === 'true'
    if (process.env.DISABLE_API_AUTH === 'true') {
      return next();
    }

    if (!token || token !== DEVICE_API_KEY) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Invalid or missing Device API Key',
        hint: 'Provide X-API-Key header matching configured DEVICE_API_KEY'
      });
    }

    next();
  }

  // Recommendation Generator (Cautious & Evidence-based)
  function getRecommendation(status, deviationPct, persistenceSec) {
    if (status === 'NORMAL') {
      return 'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.';
    }
    if (status === 'WATCH') {
      return 'Vibration has increased compared with the recorded baseline. Observe the fan and inspect its mounting after switching off the power.';
    }
    if (status === 'ABNORMAL') {
      return 'Persistent vibration deviation has been detected. Switch off the fan, wait until it stops completely, and arrange a qualified inspection if the condition continues.';
    }
    return 'Insufficient baseline data collected. Keep fan operating under stable conditions to establish healthy baseline.';
  }

  // ========================================================
  // 1. POST /api/v1/telemetry/ - Ingest ESP32 Telemetry
  // ========================================================
  router.post('/telemetry', authenticateDevice, async (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ success: false, error: 'Malformed JSON payload' });
      }

      if (body.device_id !== undefined && String(body.device_id).trim() === '') {
        return res.status(400).json({ success: false, error: 'device_id cannot be empty' });
      }

      const deviceId = (body.device_id || body.deviceId || 'fanguard-001').trim();
      if (!deviceId) {
        return res.status(400).json({ success: false, error: 'device_id is required' });
      }

      const tracker = getDeviceTracker(deviceId);

      // Support either nested contract or flat format
      const sensors = body.sensors || {};
      const mpu = sensors.mpu6050 || {};
      const dht = sensors.dht11 || {};
      const mq = sensors.mq2 || {};
      const fan = body.fan || {};
      const analysis = body.analysis || {};

      const accelX = body.accel_x_ms2 !== undefined ? parseFloat(body.accel_x_ms2) : (mpu.accel_x_ms2 !== undefined ? parseFloat(mpu.accel_x_ms2) : 0.0);
      const accelY = body.accel_y_ms2 !== undefined ? parseFloat(body.accel_y_ms2) : (mpu.accel_y_ms2 !== undefined ? parseFloat(mpu.accel_y_ms2) : 0.0);
      const accelZ = body.accel_z_ms2 !== undefined ? parseFloat(body.accel_z_ms2) : (mpu.accel_z_ms2 !== undefined ? parseFloat(mpu.accel_z_ms2) : 9.81);

      let vibrationRms = body.vibration_rms_ms2 !== undefined 
        ? parseFloat(body.vibration_rms_ms2) 
        : (mpu.vibration_rms_ms2 !== undefined ? parseFloat(mpu.vibration_rms_ms2) : null);

      // If RMS not supplied, estimate dynamic RMS from X and Y components
      if (vibrationRms === null || isNaN(vibrationRms)) {
        vibrationRms = Math.sqrt((accelX * accelX + accelY * accelY) / 2);
      }
      vibrationRms = parseFloat(vibrationRms.toFixed(4));

      let vibrationPeak = body.vibration_peak_ms2 !== undefined
        ? parseFloat(body.vibration_peak_ms2)
        : (mpu.vibration_peak_ms2 !== undefined ? parseFloat(mpu.vibration_peak_ms2) : parseFloat((vibrationRms * 2.2).toFixed(4)));

      const ambientTemp = body.ambient_temperature_c !== undefined
        ? parseFloat(body.ambient_temperature_c)
        : (dht.ambient_temperature_c !== undefined ? parseFloat(dht.ambient_temperature_c) : (body.temperature !== undefined ? parseFloat(body.temperature) : 28.5));

      const humidity = body.humidity_pct !== undefined
        ? parseFloat(body.humidity_pct)
        : (dht.humidity_pct !== undefined ? parseFloat(dht.humidity_pct) : (body.humidity !== undefined ? parseFloat(body.humidity) : 58.0));

      const mq2Raw = body.mq2_raw_adc !== undefined
        ? parseInt(body.mq2_raw_adc, 10)
        : (mq.raw_adc !== undefined ? parseInt(mq.raw_adc, 10) : (body.mq2_raw !== undefined ? parseInt(body.mq2_raw, 10) : 120));

      const sequence = body.sequence !== undefined ? parseInt(body.sequence, 10) : (tracker.recentHistory.length + 1);
      const timestamp = body.timestamp ? new Date(body.timestamp).toISOString() : new Date().toISOString();

      // Future integration sensors: RPM, motor current, motor temperature (Explicitly null if unavailable)
      const rpm = (fan.rpm !== undefined && fan.rpm !== null) ? parseFloat(fan.rpm) : null;
      const currentA = (fan.current_a !== undefined && fan.current_a !== null) ? parseFloat(fan.current_a) : null;
      const motorTemp = (fan.motor_temperature_c !== undefined && fan.motor_temperature_c !== null) ? parseFloat(fan.motor_temperature_c) : null;

      // Anomaly & Baseline Evaluation Engine
      let baselineRms = tracker.baseline.baseline_rms_ms2;
      if (analysis.baseline_rms_ms2 !== undefined && !isNaN(analysis.baseline_rms_ms2) && analysis.baseline_rms_ms2 > 0) {
        baselineRms = parseFloat(analysis.baseline_rms_ms2);
      }

      // Safeguard against near-zero baseline division
      const effectiveBaseline = Math.max(baselineRms, tracker.baseline.noise_floor_ms2);
      let deviationPct = ((vibrationRms - effectiveBaseline) / effectiveBaseline) * 100;
      deviationPct = parseFloat(deviationPct.toFixed(2));

      // Thresholds
      const warningThreshold = tracker.baseline.warning_threshold_pct || 20.0;
      const criticalThreshold = tracker.baseline.critical_threshold_pct || 50.0;
      const persistenceRequired = tracker.baseline.persistence_windows || 3;
      const hysteresisPct = tracker.baseline.hysteresis_pct || 5.0;

      let calculatedStatus = 'NORMAL';

      if (deviationPct >= warningThreshold) {
        tracker.consecutiveAbnormalWindows += 1;
        if (!tracker.abnormalStartTime) {
          tracker.abnormalStartTime = Date.now();
        }

        if (tracker.consecutiveAbnormalWindows >= persistenceRequired) {
          calculatedStatus = 'ABNORMAL';
        } else {
          calculatedStatus = 'WATCH';
        }
      } else {
        // Hysteresis clearing condition: must drop below (warningThreshold - hysteresisPct)
        if (tracker.currentStatus === 'ABNORMAL' || tracker.currentStatus === 'WATCH') {
          if (deviationPct <= (warningThreshold - hysteresisPct)) {
            tracker.consecutiveAbnormalWindows = 0;
            tracker.abnormalStartTime = null;
            calculatedStatus = 'NORMAL';
          } else {
            // Keep current status until hysteresis clears
            calculatedStatus = tracker.currentStatus;
          }
        } else {
          tracker.consecutiveAbnormalWindows = 0;
          tracker.abnormalStartTime = null;
          calculatedStatus = 'NORMAL';
        }
      }

      tracker.currentStatus = calculatedStatus;
      const persistenceSeconds = tracker.abnormalStartTime ? Math.round((Date.now() - tracker.abnormalStartTime) / 1000) : 0;
      const recommendation = getRecommendation(calculatedStatus, deviationPct, persistenceSeconds);

      // Check if an alert record should be created
      if (calculatedStatus === 'ABNORMAL' || calculatedStatus === 'WATCH') {
        const severity = calculatedStatus === 'ABNORMAL' ? (deviationPct >= criticalThreshold ? 'CRITICAL' : 'WARNING') : 'WATCH';
        const alertId = `FG-ALT-${Date.now()}`;
        const alertMessage = `${calculatedStatus === 'ABNORMAL' ? 'Persistent' : 'Provisional'} vibration deviation of ${deviationPct > 0 ? '+' : ''}${deviationPct}% detected (RMS: ${vibrationRms} m/s², Baseline: ${baselineRms} m/s²).`;

        const alertItem = {
          id: alertId,
          timestamp,
          device_id: deviceId,
          severity,
          status: 'ACTIVE',
          observed_deviation_pct: deviationPct,
          vibration_rms_ms2: vibrationRms,
          baseline_rms_ms2: baselineRms,
          duration_abnormal_seconds: persistenceSeconds,
          message: alertMessage,
          recommendation
        };

        tracker.alerts.unshift(alertItem);
        if (tracker.alerts.length > 50) tracker.alerts.pop();

        // Persist to DB if pool available
        if (pool) {
          pool.query(`
            INSERT INTO fanguard_alerts (
              id, timestamp, device_id, severity, status,
              observed_deviation_pct, vibration_rms_ms2, baseline_rms_ms2,
              duration_abnormal_seconds, message, recommendation
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
            ON CONFLICT (id) DO NOTHING;
          `, [
            alertItem.id, alertItem.timestamp, alertItem.device_id, alertItem.severity,
            alertItem.status, alertItem.observed_deviation_pct, alertItem.vibration_rms_ms2,
            alertItem.baseline_rms_ms2, alertItem.duration_abnormal_seconds,
            alertItem.message, alertItem.recommendation
          ]).catch(err => console.warn('Could not persist fanguard alert to PG:', err.message));
        }
      }

      // Record to store
      const record = {
        id: Date.now(),
        device_id: deviceId,
        timestamp,
        sequence,
        accel_x_ms2: accelX,
        accel_y_ms2: accelY,
        accel_z_ms2: accelZ,
        vibration_rms_ms2: vibrationRms,
        vibration_peak_ms2: vibrationPeak,
        ambient_temperature_c: ambientTemp,
        humidity_pct: humidity,
        mq2_raw_adc: mq2Raw,
        rpm,
        current_a: currentA,
        motor_temperature_c: motorTemp,
        baseline_rms_ms2: baselineRms,
        deviation_pct: deviationPct,
        status: calculatedStatus,
        recommendation
      };

      // Store in memory
      tracker.recentHistory.push(record);
      if (tracker.recentHistory.length > 500) tracker.recentHistory.shift();

      // Persist to PostgreSQL if connected
      if (pool) {
        try {
          const insertRes = await pool.query(`
            INSERT INTO fanguard_telemetry (
              device_id, timestamp, sequence,
              accel_x_ms2, accel_y_ms2, accel_z_ms2,
              vibration_rms_ms2, vibration_peak_ms2,
              ambient_temperature_c, humidity_pct, mq2_raw_adc,
              rpm, current_a, motor_temperature_c,
              baseline_rms_ms2, deviation_pct, status, raw_payload
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
            RETURNING id;
          `, [
            deviceId, timestamp, sequence,
            accelX, accelY, accelZ,
            vibrationRms, vibrationPeak,
            ambientTemp, humidity, mq2Raw,
            rpm, currentA, motorTemp,
            baselineRms, deviationPct, calculatedStatus, JSON.stringify(body)
          ]);
          if (insertRes.rows.length > 0) {
            record.id = insertRes.rows[0].id;
          }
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
            status: calculatedStatus,
            consecutive_abnormal_windows: tracker.consecutiveAbnormalWindows,
            persistence_seconds: persistenceSeconds
          },
          recommendation
        }
      });
    } catch (err) {
      console.error('Error processing FanGuard telemetry:', err);
      res.status(500).json({ success: false, error: 'Internal server error processing telemetry' });
    }
  });

  // ========================================================
  // 2. GET /api/v1/devices/:device_id/latest/
  // ========================================================
  router.get('/devices/:device_id/latest', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const tracker = getDeviceTracker(deviceId);

      let record = null;

      if (pool) {
        try {
          const result = await pool.query(
            'SELECT * FROM fanguard_telemetry WHERE device_id = $1 ORDER BY timestamp DESC LIMIT 1',
            [deviceId]
          );
          if (result.rows.length > 0) {
            record = result.rows[0];
          }
        } catch (dbErr) {
          // fallback to memory
        }
      }

      if (!record && tracker.recentHistory.length > 0) {
        record = tracker.recentHistory[tracker.recentHistory.length - 1];
      }

      if (!record) {
        return res.status(404).json({
          success: false,
          error: `No telemetry found for device ${deviceId}`
        });
      }

      // Derive connection status & data freshness
      const packetTime = new Date(record.timestamp).getTime();
      const ageMs = Date.now() - packetTime;
      const isOffline = ageMs > OFFLINE_THRESHOLD_MS;
      const connectionStatus = isOffline ? 'offline' : (ageMs > 8000 ? 'stale' : 'online');
      const operationalStatus = isOffline ? 'DEVICE OFFLINE' : record.status;

      res.json({
        success: true,
        data: {
          ...record,
          connection_status: connectionStatus,
          operational_status: operationalStatus,
          data_age_ms: ageMs,
          is_stale: isOffline,
          sensors: {
            mpu6050: {
              accel_x_ms2: record.accel_x_ms2,
              accel_y_ms2: record.accel_y_ms2,
              accel_z_ms2: record.accel_z_ms2,
              vibration_rms_ms2: record.vibration_rms_ms2,
              vibration_peak_ms2: record.vibration_peak_ms2,
              healthy_baseline_ms2: record.baseline_rms_ms2,
              deviation_pct: record.deviation_pct
            },
            dht11: {
              ambient_temperature_c: record.ambient_temperature_c,
              humidity_pct: record.humidity_pct,
              sensor_type: 'DHT11 Ambient Air (Not Motor Core)'
            },
            mq2: {
              raw_adc: record.mq2_raw_adc,
              status: record.mq2_raw_adc > 400 ? 'ELEVATED_VOC' : 'NORMAL'
            },
            future_integrations: {
              rpm: { status: 'Pending Integration', value: record.rpm },
              motor_current_a: { status: 'Pending Integration', value: record.current_a },
              motor_temperature_c: { status: 'Pending Integration', value: record.motor_temperature_c }
            }
          },
          recommendation: getRecommendation(operationalStatus, record.deviation_pct || 0, 0)
        },
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 3. GET /api/v1/devices/:device_id/history/
  // ========================================================
  router.get('/devices/:device_id/history', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
      const tracker = getDeviceTracker(deviceId);

      let records = [];

      if (pool) {
        try {
          const result = await pool.query(
            'SELECT * FROM fanguard_telemetry WHERE device_id = $1 ORDER BY timestamp DESC LIMIT $2',
            [deviceId, limit]
          );
          if (result.rows.length > 0) {
            records = result.rows.reverse(); // chronological order
          }
        } catch (dbErr) {
          // fallback to memory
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
          records
        }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 4. GET /api/v1/devices/:device_id/health/
  // ========================================================
  router.get('/devices/:device_id/health', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const tracker = getDeviceTracker(deviceId);

      let latest = tracker.recentHistory.length > 0 ? tracker.recentHistory[tracker.recentHistory.length - 1] : null;

      if (pool) {
        try {
          const result = await pool.query(
            'SELECT * FROM fanguard_telemetry WHERE device_id = $1 ORDER BY timestamp DESC LIMIT 1',
            [deviceId]
          );
          if (result.rows.length > 0) {
            latest = result.rows[0];
          }
        } catch (dbErr) {
          // fallback
        }
      }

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
            active_alerts: [],
            recommendation: 'No telemetry received yet. Switch on fan and ensure ESP32 is powered.'
          }
        });
      }

      const packetTime = new Date(latest.timestamp).getTime();
      const ageMs = Date.now() - packetTime;
      const isOffline = ageMs > OFFLINE_THRESHOLD_MS;
      const status = isOffline ? 'DEVICE OFFLINE' : latest.status;

      const activeAlerts = tracker.alerts.filter(a => a.status === 'ACTIVE');

      res.json({
        success: true,
        data: {
          device_id: deviceId,
          status,
          current_vibration_rms_ms2: latest.vibration_rms_ms2,
          baseline_rms_ms2: latest.baseline_rms_ms2 || tracker.baseline.baseline_rms_ms2,
          deviation_pct: latest.deviation_pct,
          classification: status,
          last_updated: latest.timestamp,
          data_age_seconds: Math.round(ageMs / 1000),
          is_offline: isOffline,
          consecutive_abnormal_windows: tracker.consecutiveAbnormalWindows,
          active_alerts_count: activeAlerts.length,
          active_alerts: activeAlerts.slice(0, 5),
          recommendation: getRecommendation(status, latest.deviation_pct || 0, 0),
          experimental_scoring_formula: 'deviation_pct = ((vibration_rms - baseline_rms) / baseline_rms) * 100'
        }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 5. GET & ACKNOWLEDGE Alerts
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
          if (result.rows.length > 0) {
            alerts = result.rows;
          }
        } catch (dbErr) {
          // fallback
        }
      }

      if (alerts.length === 0) {
        alerts = tracker.alerts;
      }

      res.json({
        success: true,
        data: alerts
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/devices/:device_id/alerts/:id/acknowledge', async (req, res) => {
    try {
      const { device_id, id } = req.params;
      const tracker = getDeviceTracker(device_id);

      const memAlert = tracker.alerts.find(a => a.id === id);
      if (memAlert) {
        memAlert.status = 'ACKNOWLEDGED';
      }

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

      res.json({
        success: true,
        message: `Alert ${id} acknowledged successfully.`
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 6. POST /api/v1/devices/:device_id/baseline/ - Calibrate Baseline
  // ========================================================
  router.post('/devices/:device_id/baseline', async (req, res) => {
    try {
      const deviceId = req.params.device_id;
      const { baseline_rms_ms2, warning_threshold_pct, critical_threshold_pct, persistence_windows, hysteresis_pct, notes } = req.body || {};

      if (baseline_rms_ms2 === undefined || isNaN(parseFloat(baseline_rms_ms2)) || parseFloat(baseline_rms_ms2) <= 0) {
        return res.status(400).json({ success: false, error: 'Valid positive baseline_rms_ms2 is required' });
      }

      const tracker = getDeviceTracker(deviceId);
      tracker.baseline.baseline_rms_ms2 = parseFloat(parseFloat(baseline_rms_ms2).toFixed(4));
      if (warning_threshold_pct !== undefined) tracker.baseline.warning_threshold_pct = parseFloat(warning_threshold_pct);
      if (critical_threshold_pct !== undefined) tracker.baseline.critical_threshold_pct = parseFloat(critical_threshold_pct);
      if (persistence_windows !== undefined) tracker.baseline.persistence_windows = parseInt(persistence_windows, 10);
      if (hysteresis_pct !== undefined) tracker.baseline.hysteresis_pct = parseFloat(hysteresis_pct);
      tracker.baseline.calibrated_at = new Date().toISOString();
      tracker.baseline.status = 'CALIBRATED';

      if (pool) {
        try {
          await pool.query(`
            INSERT INTO fanguard_baselines (
              device_id, baseline_rms_ms2, warning_threshold_pct, critical_threshold_pct,
              persistence_windows, hysteresis_pct, calibrated_at, status, notes
            ) VALUES ($1,$2,$3,$4,$5,$6,NOW(),'CALIBRATED',$7)
            ON CONFLICT (device_id) DO UPDATE SET
              baseline_rms_ms2 = EXCLUDED.baseline_rms_ms2,
              warning_threshold_pct = EXCLUDED.warning_threshold_pct,
              critical_threshold_pct = EXCLUDED.critical_threshold_pct,
              persistence_windows = EXCLUDED.persistence_windows,
              hysteresis_pct = EXCLUDED.hysteresis_pct,
              calibrated_at = NOW(),
              status = 'CALIBRATED',
              notes = EXCLUDED.notes;
          `, [
            deviceId,
            tracker.baseline.baseline_rms_ms2,
            tracker.baseline.warning_threshold_pct,
            tracker.baseline.critical_threshold_pct,
            tracker.baseline.persistence_windows,
            tracker.baseline.hysteresis_pct,
            notes || 'Updated via FanGuard Management API'
          ]);
        } catch (dbErr) {
          console.warn('DB baseline update notice:', dbErr.message);
        }
      }

      res.json({
        success: true,
        message: `Healthy baseline for ${deviceId} updated successfully to ${tracker.baseline.baseline_rms_ms2} m/s²`,
        data: tracker.baseline
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ========================================================
  // 7. GET /api/v1/devices/ - List FanGuard Devices
  // ========================================================
  router.get('/devices', async (req, res) => {
    try {
      const devices = [
        {
          device_id: 'fanguard-001',
          name: 'Living Room Ceiling Fan (FG-01)',
          model: 'Orient / Havells Aero Series',
          location: 'Main Living Room - Ceiling Mount',
          status: getDeviceTracker('fanguard-001').currentStatus,
          baseline_rms_ms2: getDeviceTracker('fanguard-001').baseline.baseline_rms_ms2,
          last_seen: getDeviceTracker('fanguard-001').recentHistory.length > 0 
            ? getDeviceTracker('fanguard-001').recentHistory[getDeviceTracker('fanguard-001').recentHistory.length - 1].timestamp 
            : null
        }
      ];

      res.json({
        success: true,
        data: devices
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  return router;
}

module.exports = createFanGuardRouter;
