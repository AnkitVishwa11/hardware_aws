-- ==========================================================
-- SubSentry Rover SCADA Monitoring System - Database Schema
-- Database: PostgreSQL 15+
-- ==========================================================

-- 1. Create Telemetry Table
CREATE TABLE IF NOT EXISTS sensor_telemetry (
    id SERIAL PRIMARY KEY,
    device_id VARCHAR(50) NOT NULL DEFAULT 'ROVER_01',
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    distance_1 REAL,
    distance_2 REAL,
    distance_3 REAL,
    accel_x REAL DEFAULT 0.0,
    accel_y REAL DEFAULT 0.0,
    accel_z REAL DEFAULT 9.81,
    gyro_x REAL DEFAULT 0.0,
    gyro_y REAL DEFAULT 0.0,
    gyro_z REAL DEFAULT 0.0,
    tilt_x REAL DEFAULT 0.0,
    tilt_y REAL DEFAULT 0.0,
    vibration_rms REAL DEFAULT 0.05,
    gas INTEGER DEFAULT 350,
    temperature REAL DEFAULT 26.0,
    humidity REAL DEFAULT 65.0,
    battery_voltage REAL DEFAULT 12.6,
    connection_status VARCHAR(20) DEFAULT 'online'
);

-- Index for ultrafast real-time polling and historical range queries
CREATE INDEX IF NOT EXISTS idx_telemetry_device_time ON sensor_telemetry(device_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_time ON sensor_telemetry(timestamp DESC);

-- 2. Create Alerts Table
CREATE TABLE IF NOT EXISTS sensor_alerts (
    id VARCHAR(50) PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    device_id VARCHAR(50) NOT NULL,
    sensor VARCHAR(100) NOT NULL,
    value VARCHAR(50) NOT NULL,
    threshold VARCHAR(50) NOT NULL,
    severity VARCHAR(20) NOT NULL, -- 'INFO', 'WARNING', 'CRITICAL'
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- 'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED'
    message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alerts_device_time ON sensor_alerts(device_id, timestamp DESC);

-- 3. Seed Initial Baseline Records
INSERT INTO sensor_telemetry (
    device_id, timestamp, distance_1, distance_2, distance_3,
    accel_x, accel_y, accel_z, gyro_x, gyro_y, gyro_z,
    tilt_x, tilt_y, vibration_rms, gas, temperature, humidity, battery_voltage, connection_status
) VALUES 
('ROVER_01', NOW() - INTERVAL '2 minutes', 22.0, 22.1, 22.0, 0.02, -0.01, 9.81, 0.0, 0.0, 0.0, 0.4, 0.3, 0.08, 395, 26.8, 68.2, 12.5, 'online'),
('ROVER_01', NOW() - INTERVAL '1 minute',  21.9, 21.8, 22.0, 0.03, -0.02, 9.80, 0.01, -0.01, 0.0, 0.6, 0.4, 0.10, 410, 27.1, 69.0, 12.4, 'online'),
('ROVER_01', NOW(),                        21.8, 21.6, 21.9, 0.04, -0.01, 9.81, 0.01, 0.0, 0.0, 0.8, 0.5, 0.11, 415, 27.4, 70.1, 12.4, 'online')
ON CONFLICT DO NOTHING;

INSERT INTO sensor_alerts (id, timestamp, device_id, sensor, value, threshold, severity, status, message)
VALUES 
('ALT-INIT-001', NOW(), 'ROVER_01', 'System Status', 'Nominal', 'N/A', 'INFO', 'ACTIVE', 'SubSentry EC2 Telemetry Cloud Database initialized successfully.')
ON CONFLICT (id) DO NOTHING;

-- ==========================================================
-- 4. FanGuard IoT Ceiling Fan Health Monitoring Schema
-- ==========================================================

-- FanGuard Baselines Table (stores healthy reference RMS per device)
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

-- FanGuard Telemetry Table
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
    rpm REAL, -- Pending Integration (null)
    current_a REAL, -- Pending Integration (null)
    motor_temperature_c REAL, -- Pending Integration (null)
    baseline_rms_ms2 REAL,
    deviation_pct REAL,
    status VARCHAR(25) NOT NULL DEFAULT 'NORMAL', -- 'NORMAL', 'WATCH', 'ABNORMAL', 'INSUFFICIENT DATA'
    raw_payload JSONB
);

CREATE INDEX IF NOT EXISTS idx_fanguard_device_time ON fanguard_telemetry(device_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_fanguard_time ON fanguard_telemetry(timestamp DESC);

-- FanGuard Alerts Table
CREATE TABLE IF NOT EXISTS fanguard_alerts (
    id VARCHAR(50) PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    device_id VARCHAR(50) NOT NULL,
    severity VARCHAR(20) NOT NULL, -- 'INFO', 'WATCH', 'WARNING', 'CRITICAL'
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- 'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED'
    observed_deviation_pct REAL,
    vibration_rms_ms2 REAL,
    baseline_rms_ms2 REAL,
    duration_abnormal_seconds INTEGER DEFAULT 0,
    message TEXT NOT NULL,
    recommendation TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fanguard_alerts_device_time ON fanguard_alerts(device_id, timestamp DESC);

-- 5. Seed Initial Healthy Baseline and Telemetry for fanguard-001
INSERT INTO fanguard_baselines (
    device_id, baseline_rms_ms2, noise_floor_ms2, warning_threshold_pct, critical_threshold_pct, persistence_windows, hysteresis_pct, status, notes
) VALUES (
    'fanguard-001', 0.030, 0.010, 20.0, 50.0, 3, 5.0, 'CALIBRATED', 'Factory calibrated 60-second healthy ceiling fan baseline at stable operating speed'
) ON CONFLICT (device_id) DO NOTHING;

INSERT INTO fanguard_telemetry (
    device_id, timestamp, sequence,
    accel_x_ms2, accel_y_ms2, accel_z_ms2,
    vibration_rms_ms2, vibration_peak_ms2,
    ambient_temperature_c, humidity_pct, mq2_raw_adc,
    rpm, current_a, motor_temperature_c,
    baseline_rms_ms2, deviation_pct, status
) VALUES 
('fanguard-001', NOW() - INTERVAL '30 seconds', 101, 0.015, 0.012, 9.805, 0.031, 0.075, 28.5, 58.0, 115, NULL, NULL, NULL, 0.030, 3.33, 'NORMAL'),
('fanguard-001', NOW() - INTERVAL '20 seconds', 102, 0.018, 0.014, 9.810, 0.032, 0.078, 28.6, 58.2, 118, NULL, NULL, NULL, 0.030, 6.67, 'NORMAL'),
('fanguard-001', NOW() - INTERVAL '10 seconds', 103, 0.016, 0.013, 9.808, 0.030, 0.072, 28.6, 58.1, 117, NULL, NULL, NULL, 0.030, 0.00, 'NORMAL'),
('fanguard-001', NOW(),                         104, 0.017, 0.015, 9.809, 0.031, 0.074, 28.7, 58.0, 119, NULL, NULL, NULL, 0.030, 3.33, 'NORMAL')
ON CONFLICT DO NOTHING;

INSERT INTO fanguard_alerts (
    id, timestamp, device_id, severity, status, observed_deviation_pct, vibration_rms_ms2, baseline_rms_ms2, duration_abnormal_seconds, message, recommendation
) VALUES (
    'FG-ALT-INIT-001', NOW(), 'fanguard-001', 'INFO', 'ACTIVE', 3.33, 0.031, 0.030, 0,
    'FanGuard Baseline established. System is actively monitoring vibration RMS.',
    'Fan behaviour is currently within its recorded healthy operating range. Continue monitoring.'
) ON CONFLICT (id) DO NOTHING;
