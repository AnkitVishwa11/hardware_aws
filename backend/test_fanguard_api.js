/**
 * Automated Test Suite for the FanGuard API (in-memory mode, no PostgreSQL needed)
 *
 *  1. Health check
 *  2. Ingestion auth (401 without key)
 *  3. Payload validation (empty / invalid device_id, payload with no readings)
 *  4. Contract v2 packet ingested; baseline auto-learning (INSUFFICIENT DATA until N windows)
 *  5. Baseline learned from the median of the learning windows
 *  6. GET latest: nested sensors incl. gyro, MPU die temp, MQ digital out, meta
 *  7. Failed sensors ("ok": false) are stored as null, never defaulted
 *  8. GET history (chronological)
 *  9. Manual baseline calibration
 * 10. Anomaly persistence: WATCH, WATCH, ABNORMAL
 * 11. Alerts only on severity escalation (no alert spam)
 * 12. Alert acknowledgement + health endpoint
 * 13. Re-learn baseline with {"mode":"auto"}
 */

const http = require('http');

const PORT = 5099;
const API_KEY = 'test-fanguard-secret-key';
process.env.DEVICE_API_KEY = API_KEY;
process.env.DISABLE_API_AUTH = 'false';
process.env.BASELINE_LEARNING_WINDOWS = '3';

const express = require('express');
const app = express();
app.use(express.json());
app.get('/health', (req, res) => res.json({ status: 'healthy' }));
const createFanGuardRouter = require('./fanguardRoutes');
app.use('/api/v1', createFanGuardRouter(null)); // in-memory mode

function request(method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: PORT, path, method,
      headers: { 'Content-Type': 'application/json', ...headers }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(data) }); }
        catch (e) { resolve({ status: res.statusCode, raw: data }); }
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

const ingest = (payload) => request('POST', '/api/v1/telemetry', payload, { 'X-API-Key': API_KEY });

// A packet exactly as the v2 ESP32 firmware sends it
function espPacket(seq, rms, overrides = {}) {
  return {
    device_id: 'fanguard-001',
    sequence: seq,
    meta: { firmware: 'fanguard-esp32-2.0.0', uptime_s: 100 + seq, wifi_rssi_dbm: -58 },
    sensors: {
      mpu6050: {
        ok: true,
        accel_x_ms2: 0.118, accel_y_ms2: -0.196, accel_z_ms2: 9.807,
        gyro_x_dps: -1.37, gyro_y_dps: 0.84, gyro_z_dps: 0.12,
        die_temperature_c: 31.4,
        vibration_rms_ms2: rms, vibration_peak_ms2: rms * 2.4
      },
      dht11: { ok: true, ambient_temperature_c: 28.0, humidity_pct: 61.0 },
      mq2: { ok: true, raw_adc: 1184, adc_max: 4095, digital_out: 1, gas_detected: false },
      ...overrides
    }
  };
}

async function runTests() {
  let passed = 0;
  let total = 0;
  const assert = (cond, msg) => {
    total++;
    if (cond) { passed++; console.log(`  ✅ [PASS] ${msg}`); }
    else console.error(`  ❌ [FAIL] ${msg}`);
  };

  console.log('--- 1. Health ---');
  const h = await request('GET', '/health');
  assert(h.status === 200 && h.data.status === 'healthy', 'Health check returns 200');

  console.log('\n--- 2. Auth ---');
  const unauth = await request('POST', '/api/v1/telemetry', espPacket(1, 0.05));
  assert(unauth.status === 401, 'POST /telemetry without API key returns 401');

  console.log('\n--- 3. Validation ---');
  assert((await ingest({ device_id: '' })).status === 400, 'Empty device_id returns 400');
  assert((await ingest({ device_id: 'bad id with spaces' })).status === 400, 'Invalid device_id characters return 400');
  assert((await ingest({ device_id: 'fanguard-001' })).status === 400, 'Payload with no sensor readings returns 400');

  console.log('\n--- 4. Contract v2 ingestion + baseline learning ---');
  const l1 = await ingest(espPacket(1, 0.050));
  assert(l1.status === 201 && l1.data.success === true, 'v2 packet ingested with 201');
  assert(l1.data.data.analysis.status === 'INSUFFICIENT DATA', 'Window 1 is INSUFFICIENT DATA while learning');
  assert(l1.data.data.baseline.status === 'LEARNING' && l1.data.data.baseline.learning_collected === 1, 'Learning progress 1/3 reported');
  assert(Math.abs(new Date(l1.data.data.timestamp).getTime() - Date.now()) < 5000, 'Timestamp is stamped by the server');
  await ingest(espPacket(2, 0.040));
  const l3 = await ingest(espPacket(3, 0.045));

  console.log('\n--- 5. Baseline learned ---');
  assert(l3.data.data.baseline.status === 'CALIBRATED', 'Baseline CALIBRATED after 3 windows');
  assert(l3.data.data.baseline.just_learned === true, 'Response flags just_learned');
  assert(l3.data.data.analysis.baseline_rms_ms2 === 0.045, 'Baseline = median of learning windows (0.045)');
  assert(l3.data.data.analysis.status === 'NORMAL', 'Learning window itself evaluates NORMAL');

  console.log('\n--- 6. GET latest ---');
  const latest = await request('GET', '/api/v1/devices/fanguard-001/latest');
  const s = latest.data.data.sensors;
  assert(latest.status === 200, 'GET latest returns 200');
  assert(s.mpu6050.gyro_x_dps === -1.37 && s.mpu6050.die_temperature_c === 31.4, 'Gyro and MPU die temperature exposed');
  assert(s.mq2.digital_out === 1 && s.mq2.gas_detected === false && s.mq2.adc_max === 4095, 'MQ digital out / adc_max exposed');
  assert(s.mq2.status === 'NORMAL' && s.mq2.level_pct === 28.9, 'MQ status from DO, level % of 12-bit scale');
  assert(latest.data.data.meta.firmware === 'fanguard-esp32-2.0.0' && latest.data.data.meta.wifi_rssi_dbm === -58, 'Device meta exposed');
  assert(latest.data.data.connection_status === 'online', 'Fresh packet reported online');
  assert(s.dht11.sensor_type.includes('Ambient Air'), 'DHT11 marked as ambient air');

  console.log('\n--- 7. Failed sensors stored as null ---');
  const failed = await ingest(espPacket(4, 0.046, {
    dht11: { ok: false, ambient_temperature_c: null, humidity_pct: null },
    mq2: { ok: true, raw_adc: 3900, adc_max: 4095, digital_out: 0, gas_detected: true }
  }));
  assert(failed.status === 201, 'Packet with failed DHT11 accepted');
  const latest2 = (await request('GET', '/api/v1/devices/fanguard-001/latest')).data.data;
  assert(latest2.ambient_temperature_c === null && latest2.sensors.dht11.ok === false, 'Failed DHT11 stored as null (no fake default)');
  assert(latest2.sensors.mq2.status === 'GAS_DETECTED', 'MQ DO LOW reported as GAS_DETECTED');

  console.log('\n--- 8. History ---');
  const hist = await request('GET', '/api/v1/devices/fanguard-001/history?limit=10');
  const recs = hist.data.data.records;
  assert(hist.status === 200 && recs.length === 4, 'History returns the 4 stored records');
  assert(recs[0].sequence === 1 && recs[3].sequence === 4, 'History is chronological');

  console.log('\n--- 9. Manual baseline ---');
  const base = await request('POST', '/api/v1/devices/fanguard-001/baseline', {
    baseline_rms_ms2: 0.035, warning_threshold_pct: 20, critical_threshold_pct: 50, persistence_windows: 3, hysteresis_pct: 5
  });
  assert(base.status === 200 && base.data.data.baseline_rms_ms2 === 0.035, 'Baseline set to 0.035');
  assert((await request('POST', '/api/v1/devices/fanguard-001/baseline', {})).status === 400, 'Baseline POST without value returns 400');

  console.log('\n--- 10. Anomaly persistence ---');
  const w1 = await ingest(espPacket(10, 0.045)); // +28.6% -> WATCH
  const w2 = await ingest(espPacket(11, 0.046));
  const w3 = await ingest(espPacket(12, 0.047)); // 3rd window, < +50% -> ABNORMAL / WARNING
  assert(w1.data.data.analysis.status === 'WATCH', 'Single spike is WATCH');
  assert(w2.data.data.analysis.status === 'WATCH', 'Second window stays WATCH');
  assert(w3.data.data.analysis.status === 'ABNORMAL', 'Third consecutive window is ABNORMAL');

  console.log('\n--- 11. Alert de-duplication ---');
  const w4 = await ingest(espPacket(13, 0.047)); // same severity -> no new alert
  const w5 = await ingest(espPacket(14, 0.060)); // +71% -> escalates to CRITICAL
  assert(w1.data.data.alert_created && w3.data.data.alert_created, 'Alerts raised on WATCH and on ABNORMAL escalation');
  assert(w2.data.data.alert_created === null && w4.data.data.alert_created === null, 'No duplicate alerts at the same severity');
  assert(w5.data.data.alert_created !== null, 'New alert when severity escalates to CRITICAL');
  const alerts = (await request('GET', '/api/v1/devices/fanguard-001/alerts')).data.data;
  assert(alerts.length === 3, `Exactly 3 alerts (WATCH, WARNING, CRITICAL), got ${alerts.length}`);
  assert(alerts[0].severity === 'CRITICAL' && alerts[0].recommendation.includes('Switch off the fan'), 'Newest alert is CRITICAL with cautious advice');

  console.log('\n--- 12. Acknowledge + health ---');
  const ack = await request('POST', `/api/v1/devices/fanguard-001/alerts/${alerts[0].id}/acknowledge`);
  assert(ack.status === 200 && ack.data.success, 'Alert acknowledged');
  const health = (await request('GET', '/api/v1/devices/fanguard-001/health')).data.data;
  assert(health.status === 'ABNORMAL' && health.consecutive_abnormal_windows >= 3, 'Health reports ABNORMAL with window count');
  assert(health.active_alerts_count === 2, 'Acknowledged alert no longer counted as active');

  console.log('\n--- 13. Re-learn baseline ---');
  const relearn = await request('POST', '/api/v1/devices/fanguard-001/baseline', { mode: 'auto' });
  assert(relearn.status === 200 && relearn.data.data.status === 'LEARNING', 'mode:auto resets baseline to LEARNING');
  const r1 = await ingest(espPacket(20, 0.2));
  assert(r1.data.data.analysis.status === 'INSUFFICIENT DATA' && r1.data.data.alert_created === null, 'No alerts while re-learning');
  await ingest(espPacket(21, 0.21));
  const r3 = await ingest(espPacket(22, 0.22));
  assert(r3.data.data.baseline.status === 'CALIBRATED' && r3.data.data.analysis.baseline_rms_ms2 === 0.21, 'Re-learned baseline = 0.21');

  console.log('\n--- 14. On-device fail-safe reports ---');
  const withSafety = (pkt, safety, fan) => ({ ...pkt, safety, ...(fan ? { fan } : {}) });
  const armed = { enabled: true, state: 'ARMED', reason: null, motor_on: true, baseline_rms_ms2: 0.21, trip_count: 0 };
  const a1 = await ingest(withSafety(espPacket(30, 0.21), armed, { rpm: 312, current_a: 0.184, bus_voltage_v: 11.9, power_w: 2.19, motor_temperature_c: null }));
  assert(a1.status === 201 && a1.data.data.alert_created === null, 'ARMED report accepted, no alert');
  const fanView = (await request('GET', '/api/v1/devices/fanguard-001/latest')).data.data;
  assert(fanView.fan.rpm === 312 && fanView.fan.current_a === 0.184 && fanView.fan.power_w === 2.19, 'Fan RPM / current / power exposed');
  assert(fanView.safety.state === 'ARMED' && fanView.safety.motor_on === true, 'Safety state exposed');
  const alertsBefore = (await request('GET', '/api/v1/devices/fanguard-001/alerts')).data.data.length;
  const tripped = { ...armed, state: 'TRIPPED', reason: 'SEVERE_VIBRATION', motor_on: false, trip_count: 1 };
  const t1 = await ingest(withSafety(espPacket(31, 0.02), tripped));
  assert(t1.data.data.alert_created !== null, 'Trip transition creates an alert');
  assert(t1.data.data.recommendation.startsWith('STOP USE'), 'Trip response recommends STOP USE');
  assert(t1.data.data.analysis.status === 'NORMAL', 'Stopped rotor is not re-classified (status held)');
  const t2 = await ingest(withSafety(espPacket(32, 0.02), tripped));
  assert(t2.data.data.alert_created === null, 'Still tripped: no duplicate alert');
  const alertsAfter = (await request('GET', '/api/v1/devices/fanguard-001/alerts')).data.data;
  assert(alertsAfter.length === alertsBefore + 1 && alertsAfter[0].severity === 'CRITICAL', 'Exactly one CRITICAL fail-safe alert');
  const tripView = (await request('GET', '/api/v1/devices/fanguard-001/latest')).data.data;
  assert(tripView.safety.tripped === true && tripView.safety.reason === 'SEVERE_VIBRATION' && tripView.recommendation.startsWith('STOP USE'), 'Latest shows the trip and STOP USE');
  await ingest(withSafety(espPacket(33, 0.21), armed));

  console.log('\n--- 15. Dashboard self-test command ---');
  assert((await request('POST', '/api/v1/devices/fanguard-001/commands', { command: 'reboot' })).status === 400, 'Unknown command rejected');
  const q = await request('POST', '/api/v1/devices/fanguard-001/commands', { command: 'self_test' });
  assert(q.status === 202, 'self_test command queued (202)');
  const c1 = await ingest(withSafety(espPacket(34, 0.21), armed));
  assert(c1.data.data.command === 'self_test', 'Command delivered in the next telemetry response');
  const c2 = await ingest(withSafety(espPacket(35, 0.21), { ...armed, state: 'TRIPPED', reason: 'SELF_TEST', motor_on: false, trip_count: 1 }));
  assert(c2.data.data.command === null, 'Command delivered only once');
  const selfAlert = (await request('GET', '/api/v1/devices/fanguard-001/alerts')).data.data[0];
  assert(selfAlert.severity === 'INFO' && selfAlert.message.includes('SELF-TEST'), 'Self-test trip logged as INFO, labelled SELF-TEST');
  await ingest(withSafety(espPacket(36, 0.21), armed));

  console.log('\n--- 16. Test stats ---');
  const st = (await request('GET', '/api/v1/devices/fanguard-001/stats?minutes=60')).data.data;
  assert(st.packets_received > 0 && st.delivery_pct !== null, `Stats: ${st.packets_received} packets, delivery ${st.delivery_pct}%`);
  assert(st.failsafe_trips === 1 && st.self_tests === 1, 'Stats count 1 real trip and 1 self-test');
  assert(st.abnormal_episodes >= 1 && st.rms_ms2.max !== null, 'Stats count ABNORMAL episodes and RMS percentiles');

  console.log(`\n📊 ${passed} of ${total} tests passed`);
  return passed === total;
}

const server = app.listen(PORT, async () => {
  let ok = false;
  try {
    ok = await runTests();
  } catch (err) {
    console.error('💥 Test suite crashed:', err);
  }
  server.close();
  process.exit(ok ? 0 : 1);
});
