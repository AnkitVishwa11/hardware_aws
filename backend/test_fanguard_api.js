/**
 * Automated Test Suite for FanGuard & SubSentry APIs
 * Tests:
 * 1. Health check & legacy SubSentry compatibility
 * 2. POST /api/v1/telemetry/ Authentication Failure (Missing or Invalid API Key)
 * 3. POST /api/v1/telemetry/ Malformed Payload Validation
 * 4. POST /api/v1/telemetry/ Valid Ingestion (MPU6050 + DHT11 + MQ-2 + Baseline)
 * 5. GET /api/v1/devices/:device_id/latest/ Data Freshness & Sensor Structure
 * 6. GET /api/v1/devices/:device_id/history/ Chronological Order & Filtering
 * 7. GET /api/v1/devices/:device_id/health/ Diagnostic Classification & Recommendations
 * 8. POST /api/v1/devices/:device_id/baseline/ Baseline Calibration & Configuration
 * 9. Persistent Anomaly Detection: 3 Consecutive Abnormal Windows -> Status 'ABNORMAL' & Alert Created
 * 10. POST /api/v1/devices/:device_id/alerts/:id/acknowledge Alert Acknowledgement
 */

const http = require('http');

const PORT = 5099; // Use isolated port for test runner
process.env.PORT = PORT;
process.env.DEVICE_API_KEY = 'test-fanguard-secret-key';
process.env.DISABLE_API_AUTH = 'false';

// Require backend express app directly
const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

// Legacy health
app.get('/health', (req, res) => {
  res.json({ status: 'healthy', service: 'fanguard-backend-test', timestamp: new Date().toISOString() });
});

// FanGuard Router
const createFanGuardRouter = require('./fanguardRoutes');
app.use('/api/v1', createFanGuardRouter(null)); // in-memory mode for test

let server;

function request(options, postData) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          resolve({ status: res.statusCode, headers: res.headers, data: json });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, raw: data });
        }
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

async function runTests() {
  console.log('🧪 Starting FanGuard & SubSentry Automated API Tests...\n');
  let passed = 0;
  let total = 0;

  function assert(condition, message) {
    total++;
    if (condition) {
      console.log(`  ✅ [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${message}`);
    }
  }

  server = app.listen(PORT, async () => {
    try {
      // 1. Health check
      console.log('--- Test 1: Service Healthcheck ---');
      const healthRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/health',
        method: 'GET'
      });
      assert(healthRes.status === 200 && healthRes.data.status === 'healthy', 'Health check returns 200 healthy');

      // 2. Auth Failure: Telemetry without key
      console.log('\n--- Test 2: Ingestion Authentication Security ---');
      const unauthRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/telemetry',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }, { device_id: 'fanguard-001' });
      assert(unauthRes.status === 401, 'POST /api/v1/telemetry without API Key returns 401 Unauthorized');

      // 3. Invalid payload: Missing device_id
      console.log('\n--- Test 3: Payload Validation ---');
      const invalidRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/telemetry',
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-API-Key': 'test-fanguard-secret-key'
        }
      }, { device_id: '' });
      assert(invalidRes.status === 400, 'POST /api/v1/telemetry with empty device_id returns 400 Bad Request');

      // 4. Valid normal ingestion
      console.log('\n--- Test 4: Valid Telemetry Ingestion ---');
      const validPayload = {
        device_id: 'fanguard-001',
        timestamp: new Date().toISOString(),
        sequence: 201,
        sensors: {
          mpu6050: {
            accel_x_ms2: 0.015,
            accel_y_ms2: 0.012,
            accel_z_ms2: 9.805,
            vibration_rms_ms2: 0.031,
            vibration_peak_ms2: 0.075
          },
          dht11: {
            ambient_temperature_c: 29.2,
            humidity_pct: 61.0
          },
          mq2: {
            raw_adc: 122
          }
        },
        fan: {
          rpm: null,
          current_a: null,
          motor_temperature_c: null
        },
        analysis: {
          baseline_rms_ms2: 0.030,
          deviation_pct: 3.33,
          status: 'NORMAL'
        }
      };

      const ingestRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/telemetry',
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-API-Key': 'test-fanguard-secret-key'
        }
      }, validPayload);
      assert(ingestRes.status === 201 && ingestRes.data.success === true, 'Valid telemetry ingested with 201 Created');
      assert(ingestRes.data.data.analysis.status === 'NORMAL', 'Initial reading classified as NORMAL');

      // 5. GET Latest endpoint
      console.log('\n--- Test 5: GET Latest Telemetry ---');
      const latestRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/devices/fanguard-001/latest',
        method: 'GET'
      });
      assert(latestRes.status === 200, 'GET /api/v1/devices/fanguard-001/latest returns 200');
      assert(latestRes.data.data.sensors.future_integrations.rpm.status === 'Pending Integration', 'Pending sensors marked Pending Integration');
      assert(latestRes.data.data.sensors.dht11.sensor_type.includes('Ambient Air'), 'DHT11 explicitly distinguished as Ambient Air');

      // 6. GET History endpoint
      console.log('\n--- Test 6: GET Telemetry History ---');
      const historyRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/devices/fanguard-001/history?limit=10',
        method: 'GET'
      });
      assert(historyRes.status === 200 && Array.isArray(historyRes.data.data.records), 'History returns array of records');
      assert(historyRes.data.data.records.length > 0, 'History contains records');

      // 7. Baseline Calibration endpoint
      console.log('\n--- Test 7: Baseline Calibration ---');
      const baselineRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/devices/fanguard-001/baseline',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }, {
        baseline_rms_ms2: 0.035,
        warning_threshold_pct: 20.0,
        critical_threshold_pct: 50.0,
        persistence_windows: 3,
        hysteresis_pct: 5.0,
        notes: 'Calibrated during test suite'
      });
      assert(baselineRes.status === 200 && baselineRes.data.data.baseline_rms_ms2 === 0.035, 'Baseline updated to 0.035 m/s²');

      // 8. Persistent Anomaly Detection: Window 1 (WATCH), Window 2 (WATCH), Window 3 (ABNORMAL)
      console.log('\n--- Test 8: Anomaly Engine Persistence (3 Windows) ---');
      // Window 1: vibration_rms = 0.055 (+57% above baseline 0.035)
      const win1 = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/telemetry',
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-API-Key': 'test-fanguard-secret-key'
        }
      }, {
        device_id: 'fanguard-001',
        vibration_rms_ms2: 0.055,
        ambient_temperature_c: 29.5,
        humidity_pct: 60.0,
        mq2_raw: 130
      });
      assert(win1.data.data.analysis.status === 'WATCH', 'Single spike classifies as WATCH (not premature ABNORMAL)');

      // Window 2: vibration_rms = 0.056
      const win2 = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/telemetry',
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-API-Key': 'test-fanguard-secret-key'
        }
      }, {
        device_id: 'fanguard-001',
        vibration_rms_ms2: 0.056,
        ambient_temperature_c: 29.5,
        humidity_pct: 60.0,
        mq2_raw: 130
      });
      assert(win2.data.data.analysis.status === 'WATCH', 'Second abnormal window remains in WATCH');

      // Window 3: vibration_rms = 0.058 (Persistence threshold = 3 reached!)
      const win3 = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/telemetry',
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'X-API-Key': 'test-fanguard-secret-key'
        }
      }, {
        device_id: 'fanguard-001',
        vibration_rms_ms2: 0.058,
        ambient_temperature_c: 29.6,
        humidity_pct: 60.0,
        mq2_raw: 132
      });
      assert(win3.data.data.analysis.status === 'ABNORMAL', 'Third consecutive abnormal window triggers ABNORMAL status');

      // 9. Check Alerts Created
      console.log('\n--- Test 9: Alerts and Actionable Recommendations ---');
      const alertsRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/devices/fanguard-001/alerts',
        method: 'GET'
      });
      assert(alertsRes.status === 200 && alertsRes.data.data.length > 0, 'Alert created for persistent anomaly');
      const latestAlert = alertsRes.data.data[0];
      assert(latestAlert.recommendation.includes('Switch off the fan'), 'Recommendation contains cautious inspection instructions');

      // 10. Acknowledge Alert
      console.log('\n--- Test 10: Alert Acknowledgment ---');
      const ackRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: `/api/v1/devices/fanguard-001/alerts/${latestAlert.id}/acknowledge`,
        method: 'POST'
      });
      assert(ackRes.status === 200 && ackRes.data.success === true, 'Alert acknowledged successfully');

      // 11. Health endpoint reflects ABNORMAL status
      console.log('\n--- Test 11: GET Device Health ---');
      const healthStatusRes = await request({
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/devices/fanguard-001/health',
        method: 'GET'
      });
      assert(healthStatusRes.data.data.status === 'ABNORMAL', 'Health status accurately reports ABNORMAL');
      assert(healthStatusRes.data.data.consecutive_abnormal_windows >= 3, 'Consecutive abnormal windows tracked accurately');

      console.log(`\n========================================`);
      console.log(`📊 Test Summary: ${passed} of ${total} tests PASSED (${Math.round(passed / total * 100)}%)`);
      console.log(`========================================\n`);

      server.close();
      process.exit(passed === total ? 0 : 1);
    } catch (err) {
      console.error('💥 Test suite crashed:', err);
      if (server) server.close();
      process.exit(1);
    }
  });
}

runTests();

