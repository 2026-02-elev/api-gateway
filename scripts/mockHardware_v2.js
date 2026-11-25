
const mqtt = require('mqtt');
const { randomUUID } = require('crypto');

const brokerUrl =
  process.env.MQTT_URL || 'mqtt://localhost:1883';

const deviceId =
  process.env.DEVICE_ID || 'device001';

const packId =
  process.env.PACK_ID || 'pack001';

const runId =
  process.env.RUN_ID || `mock-run-${Date.now()}`;

const scenarioId =
  process.env.SCENARIO_ID || 'normal';

const startedAt = Date.now();

const TOPICS = Object.fromEntries(
  ['telemetry', 'events', 'selftest', 'diagnostics']
    .map((kind) => [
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

// --------------------------------------------------
// 랜덤 측정값 생성
// --------------------------------------------------

function randomValue(min, max, decimals = 3) {
  return Number(
    (min + Math.random() * (max - min))
      .toFixed(decimals)
  );
}

// --------------------------------------------------
// 텔레메트리 생성
// --------------------------------------------------

function createTelemetry() {
  const cellVoltage = Array.from(
    { length: 4 },
    () => randomValue(3.6, 4.1)
  );

  let sum = 0;

  const cumulativeTapVoltage = cellVoltage.map(
    (voltage) => {
      sum = Number((sum + voltage).toFixed(3));
      return sum;
    }
  );

  return {
    schema_version: 'normalized_sample_v1',
    record_status: 'OK',
    source: 'synthetic',

    device_id: deviceId,
    pack_id: packId,
    run_id: runId,
    scenario_id: scenarioId,

    timestamp_utc: new Date().toISOString(),

    t_sim_s: Number(
      ((Date.now() - startedAt) / 1000).toFixed(3)
    ),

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

// --------------------------------------------------
// 고장 및 보호 이벤트 생성
// --------------------------------------------------

function createEvent(
  eventType = 'BOOT',
  faultType = 'NONE',
  cellId = null,
  details = {}
) {
  return {
    schema_version: 'fault_event_v1',

    event_id: randomUUID(),
    device_id: deviceId,
    run_id: runId,

    occurred_at: new Date().toISOString(),

    event_type: eventType,
    fault_type: faultType,
    cell_id: cellId,

    details: {
      simulated: true,
      ...details,
    },
  };
}

// --------------------------------------------------
// 고장 및 보호 동작 테스트 시나리오
// --------------------------------------------------

const faultScenarios = [
  {
    delay: 5000,
    eventType: 'REQUESTED',
    faultType: 'ESR',
    cellId: 1,
    message: 'ESR fault requested',
  },
  {
    delay: 6000,
    eventType: 'COMMANDED',
    faultType: 'ESR',
    cellId: 1,
    message: 'ESR fault commanded',
  },
  {
    delay: 7000,
    eventType: 'APPLIED',
    faultType: 'ESR',
    cellId: 1,
    message: 'ESR fault applied',
  },
  {
    delay: 8000,
    eventType: 'OBSERVABLE',
    faultType: 'ESR',
    cellId: 1,
    message: 'ESR fault observed',
  },
  {
    delay: 10000,
    eventType: 'RELEASED',
    faultType: 'ESR',
    cellId: 1,
    message: 'ESR fault released',
  },
  {
    delay: 15000,
    eventType: 'APPLIED',
    faultType: 'LEAK',
    cellId: 2,
    message: 'Leak fault applied',
  },
  {
    delay: 20000,
    eventType: 'RELEASED',
    faultType: 'LEAK',
    cellId: 2,
    message: 'Leak fault released',
  },
  {
    delay: 25000,
    eventType: 'APPLIED',
    faultType: 'HEAT',
    cellId: 3,
    message: 'Heat fault applied',
  },
  {
    delay: 30000,
    eventType: 'TRIPPED',
    faultType: 'HEAT',
    cellId: null,
    message: 'Pack protection triggered',
  },
  {
    delay: 35000,
    eventType: 'RESET',
    faultType: 'NONE',
    cellId: null,
    message: 'Protection state reset',
  },
  {
    delay: 40000,
    eventType: 'FAULT_REJECTED',
    faultType: 'ESR',
    cellId: 4,
    message: 'Fault request rejected',
  },
];

let eventTimers = [];
let scenarioStarted = false;

// 이벤트 예약 발행
function startFaultScenario() {
  if (scenarioStarted) return;

  scenarioStarted = true;

  console.log('[TEST] Fault scenario started');

  faultScenarios.forEach((scenario) => {
    const timer = setTimeout(() => {
      const event = createEvent(
        scenario.eventType,
        scenario.faultType,
        scenario.cellId,
        {
          message: scenario.message,
        }
      );

      publish('events', event);

      console.log(
        `[TEST] ${scenario.eventType}` +
        ` / ${scenario.faultType}` +
        ` / cell=${scenario.cellId}`
      );

    }, scenario.delay);

    eventTimers.push(timer);
  });
}

// 예약된 이벤트 타이머 정리
function clearEventTimers() {
  eventTimers.forEach((timer) => {
    clearTimeout(timer);
  });

  eventTimers = [];
}

// --------------------------------------------------
// 자가진단 생성
// --------------------------------------------------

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

// --------------------------------------------------
// 진단 로그 생성
// --------------------------------------------------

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

// --------------------------------------------------
// MQTT 메시지 발행
// --------------------------------------------------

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
        console.log(
          `[MOCK] ${kind} sent:`,
          payload
        );
      }
    }
  );
}

// --------------------------------------------------
// MQTT 연결 및 테스트 시작
// --------------------------------------------------

let telemetryTimer = null;

client.on('connect', () => {
  console.log(`[MOCK] connected: ${brokerUrl}`);
  console.log(`[MOCK] device_id: ${deviceId}`);
  console.log(`[MOCK] pack_id: ${packId}`);
  console.log(`[MOCK] run_id: ${runId}`);

  // 연결 시 BOOT 이벤트 발행
  publish(
    'events',
    createEvent(
      'BOOT',
      'NONE',
      null,
      {
        message: 'Mock hardware connected',
      }
    )
  );

  // 자가진단 및 진단 로그 발행
  publish('selftest', createSelftest());
  publish('diagnostics', createDiagnostics());

  // 기존 텔레메트리 타이머 정리
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
  }

  // 최초 텔레메트리 발행
  publish('telemetry', createTelemetry());

  // 텔레메트리 1초 주기 발행
  telemetryTimer = setInterval(() => {
    publish('telemetry', createTelemetry());

    // 비정상 데이터 테스트
    // const invalidData = createTelemetry();
    // delete invalidData.pack_current_a;
    // publish('telemetry', invalidData);

  }, 1000);

  // 고장 및 보호 이벤트 시나리오 시작
  startFaultScenario();

  // 중복 메시지 테스트
  // const telemetry = createTelemetry();
  // publish('telemetry', telemetry);
  // publish('telemetry', telemetry);
});

// --------------------------------------------------
// MQTT 연결 상태 관리
// --------------------------------------------------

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

// --------------------------------------------------
// 프로그램 종료 처리
// --------------------------------------------------

process.on('SIGINT', () => {
  if (telemetryTimer) {
    clearInterval(telemetryTimer);
  }

  clearEventTimers();

  client.end(false, () => {
    process.exit(0);
  });
});
