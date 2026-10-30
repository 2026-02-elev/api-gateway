
const mqtt = require('mqtt');

const brokerUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';
const packId = process.env.PACK_ID || 'pack001';

const TOPICS = {
  telemetry: `cellguard/${packId}/telemetry`,
  event: `cellguard/${packId}/event`,
  status: `cellguard/${packId}/status`,
};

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
  return {
    ts: Math.floor(Date.now() / 1000),
    pack_id: packId,
    cell_v: Array.from({ length: 4 }, () => randomValue(3.6, 4.1)),
    current: randomValue(-2, 2),
    temp: Array.from({ length: 4 }, () => randomValue(25, 35, 1)),
    pwm_duty: randomValue(0, 1),
    bal: [0, 0, 0, 0],
    mode: 'NORMAL',
    model_ver: 'mock-v1',
  };
}

function createEvent() {
  return {
    ts: Math.floor(Date.now() / 1000),
    pack_id: packId,
    event_type: 'OVERVOLTAGE',
    severity: 'WARNING',
    cell_id: 2,
    message: 'Cell voltage exceeded threshold',
  };
}

function createStatus() {
  return {
    ts: Math.floor(Date.now() / 1000),
    pack_id: packId,
    state: 'ONLINE',
    mode: 'NORMAL',
    model_ver: 'mock-v1',
  };
}

function publish(kind, payload) {
  client.publish(
    TOPICS[kind],
    JSON.stringify(payload),
    { qos: 1 },
    (error) => {
      if (error) {
        console.error(`[MOCK] ${kind} publish error:`, error.message);
      } else {
        console.log(`[MOCK] ${kind} sent:`, payload);
      }
    }
  );
}

let telemetryTimer = null;

client.on('connect', () => {
  console.log(`[MOCK] connected: ${brokerUrl}`);

  // 연결 시 Event / Status 테스트
  publish('status', createStatus());
  publish('event', createEvent());

  // Telemetry 1초 주기 발행
  if (telemetryTimer) clearInterval(telemetryTimer);

  telemetryTimer = setInterval(() => {
    publish('telemetry', createTelemetry());
  }, 1000);
});

client.on('offline', () => {
  if (telemetryTimer) clearInterval(telemetryTimer);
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
  if (telemetryTimer) clearInterval(telemetryTimer);

  client.end(false, () => {
    process.exit(0);
  });
});
