
const mqtt = require('mqtt');

const brokerUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';

const TOPICS = [
  'cellguard/+/telemetry',
  'cellguard/+/event',
  'cellguard/+/status',
];

function isNumberArray(value, length) {
  return (
    Array.isArray(value) &&
    value.length === length &&
    value.every(Number.isFinite)
  );
}

function validateTelemetry(data) {
  return (
    Number.isFinite(data.ts) &&
    isNumberArray(data.cell_v, 4) &&
    Number.isFinite(data.current) &&
    isNumberArray(data.temp, 4) &&
    Number.isFinite(data.pwm_duty) &&
    data.pwm_duty >= 0 &&
    data.pwm_duty <= 1 &&
    Array.isArray(data.bal) &&
    data.bal.length === 4 &&
    data.bal.every((v) => v === 0 || v === 1) &&
    typeof data.mode === 'string' &&
    typeof data.model_ver === 'string'
  );
}

function validateEvent(data) {
  return (
    Number.isFinite(data.ts) &&
    typeof data.event_type === 'string' &&
    data.event_type.length > 0 &&
    ['INFO', 'WARNING', 'CRITICAL'].includes(data.severity) &&
    Number.isInteger(data.cell_id) &&
    data.cell_id >= 1 &&
    data.cell_id <= 4 &&
    typeof data.message === 'string'
  );
}

function validateStatus(data) {
  return (
    Number.isFinite(data.ts) &&
    ['ONLINE', 'OFFLINE', 'ERROR'].includes(data.state) &&
    typeof data.mode === 'string' &&
    typeof data.model_ver === 'string'
  );
}

const validators = {
  telemetry: validateTelemetry,
  event: validateEvent,
  status: validateStatus,
};

function handleMessage(topic, buffer) {
  const parts = topic.split('/');

  if (parts.length !== 3 || parts[0] !== 'cellguard') return;

  const [, packId, kind] = parts;
  const validate = validators[kind];

  if (!validate) return;

  let data;

  try {
    data = JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    console.warn('[MQTT] malformed JSON:', topic, error.message);
    return;
  }

  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    data.pack_id !== packId
  ) {
    console.warn('[MQTT] invalid pack_id/payload:', topic);
    return;
  }

  if (!validate(data)) {
    console.warn(`[MQTT] invalid ${kind}:`, topic);
    return;
  }

  console.log(`[MQTT] ${kind} (${packId})`, data);

  // TODO:
  // telemetry -> InfluxDB
  // event -> PostgreSQL
  // status -> device state
  // validated messages -> WebSocket
}

function startMqtt() {
  const client = mqtt.connect(brokerUrl, {
    clientId: `cellguard-gateway-${process.pid}`,
    reconnectPeriod: 2000,
    ...(process.env.MQTT_USERNAME && {
      username: process.env.MQTT_USERNAME,
    }),
    ...(process.env.MQTT_PASSWORD && {
      password: process.env.MQTT_PASSWORD,
    }),
  });

  client.on('connect', () => {
    console.log(`[MQTT] connected: ${brokerUrl}`);

    client.subscribe(TOPICS, { qos: 1 }, (error) => {
      if (error) {
        console.error('[MQTT] subscribe error:', error.message);
      } else {
        console.log('[MQTT] subscribed:', TOPICS.join(', '));
      }
    });
  });

  client.on('message', handleMessage);

  client.on('reconnect', () => {
    console.log('[MQTT] reconnecting...');
  });

  client.on('offline', () => {
    console.warn('[MQTT] offline');
  });

  client.on('error', (error) => {
    console.error('[MQTT] error:', error.message);
  });

  return client;
}

module.exports = { startMqtt };
