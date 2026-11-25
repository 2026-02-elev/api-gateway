const mqtt = require('mqtt');
const { randomUUID } = require('crypto');

const brokerUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';
const deviceId = process.env.DEVICE_ID || 'device001';
const packId = process.env.PACK_ID || 'pack001';
const runId = process.env.RUN_ID || `mock-run-${Date.now()}`;
const scenarioId = process.env.SCENARIO_ID || 'normal';
const startedAt = Date.now();

const TOPICS = Object.fromEntries(
  ['telemetry', 'events', 'selftest', 'diagnostics'].map((kind) => [
    kind,
    `cellguard/v1/${deviceId}/${kind}`,
  ])
);

const client = mqtt.connect(brokerUrl, {
  clientId: `cellguard-mock-${process.pid}`,
  reconnectPeriod: 2000,
  ...(process.env.MQTT_USERNAME && {
    username: process.env.MQTT_USERNAME,
  }),
  ...(process.env.MQTT_PASSWORD && {
    password: process.env.MQTT_PASSWORD,
  }),
});

function randomValue(min, max, decimals = 3) {
  return Number((min + Math.random() * (max - min)).toFixed(decimals));
}

function createTelemetry() {
  const cellVoltage = Array.from(
    { length: 4 },
    () => randomValue(3.6, 4.1)
  );

  let sum = 0;

  const cumulativeTapVoltage = cellVoltage.map((voltage) => {
    sum = Number((sum + voltage).toFixed(3));
    return sum;
  });

  return {
    schema_version: 'normalized_sample_v1',
    record_status: 'OK',  // 추가
    source: 'synthetic',

    device_id: deviceId,
    pack_id: packId,
    run_id: runId,
    scenario_id: scenarioId,

    timestamp_utc: new Date().toISOString(),
    t_sim_s: Number(((Date.now() - startedAt) / 1000).toFixed(3)),

    cell_voltage_v: cellVoltage,
    cumulative_tap_voltage_v: cumulativeTapVoltage,

    cell_temperature_c: Array.from(
      { length: 4 },
      () => randomValue(25, 35, 1)
    ),

    temperature_quality: Array(4).fill('VALID'),

    pack_current_a: randomValue(-2, 2),
    current_quality: 'VALID',

    charge_commanded: false,
    discharge_commanded: true,
    pack_relay_commanded: true,

    esr_command_mask: 0,
    leak_command_mask: 0,
    heater_pwm_command: [0, 0, 0, 0],

    trip_reason: 'NONE',
    controller_state: 'NORMAL',
    voltage_quality: 'VALID',

    fault_requested: null,
    fault_modeled_applied: null,

    physical_fault_verified: false,
    physical_harness_verified: false,

    calibration_id: null,

    generator_version: 'mock-v1',
    seed: 1,
    config_hash: 'mock-config-v1',
  };
}

function createEvent() {
  return {
    schema_version: 'fault_event_v1',

    event_id: randomUUID(),
    device_id: deviceId,
    run_id: runId,

    occurred_at: new Date().toISOString(),

    event_type: 'BOOT',
    fault_type: 'NONE',
    cell_id: null,

    details: {
      message: 'Mock hardware connected',
    },
  };
}

function createSelftest() {
  const now = new Date().toISOString();

  return {
    schema_version: 'selftest_report_v1',

    device_id: deviceId,
    run_id: runId,

    started_at: now,
    finished_at: now,

    result: 'PASS',

    checks: {
      mqtt_connection: 'PASS',
    },
  };
}

function createDiagnostics() {
  return {
    schema_version: 'diagnostic_record_v1',

    device_id: deviceId,
    run_id: runId,

    occurred_at: new Date().toISOString(),

    kind: 'MOCK_STARTUP',
    message: 'Mock publisher connected',

    details: {
      broker: brokerUrl,
    },
  };
}

function publish(kind, payload) {
  client.publish(
    TOPICS[kind],
    JSON.stringify(payload),
    {
      qos: 1,
      retain: false,
    },
    (error) => {
      if (error) {
        console.error(
          `[MOCK] ${kind} publish error:`,
          error.message
        );
      } else {
        console.log(`[MOCK] ${kind} sent:`, payload);
      }
    }
  );
}

let telemetryTimer = null;

client.on('connect', () => {
  console.log(`[MOCK] connected: ${brokerUrl}`);

  // 연결 시 Event / Selftest / Diagnostics 테스트
  publish('events', createEvent());
  publish('selftest', createSelftest());
  publish('diagnostics', createDiagnostics());

  // Telemetry 1초 주기 발행
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
  }

  publish('telemetry', createTelemetry());

  telemetryTimer = setInterval(() => {
    publish('telemetry', createTelemetry());

    // 비정상 데이터 테스트
    // const invalidData = createTelemetry(); // 변수 선언
    // delete invalidData.pack_current_a;     // 필수 필드 제거

    // publish('telemetry', invalidData);
  }, 1000);

  // 중복 메시지 테스트
  // const telemetry = createTelemetry();

  // publish('telemetry', telemetry);
  // publish('telemetry', telemetry);

  console.log('[TEST] 동일 telemetry 2회 발행 완료');
});

client.on('offline', () => {
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
  }

  telemetryTimer = null;

  console.warn('[MOCK] offline');
});

client.on('reconnect', () => {
  console.log('[MOCK] reconnecting...');
});

client.on('error', (error) => {
  console.error('[MOCK] error:', error.message);
});

process.on('SIGINT', () => {
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
  }

  client.end(false, () => {
    process.exit(0);
  });
});