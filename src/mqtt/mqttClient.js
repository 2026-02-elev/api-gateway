const mqtt = require('mqtt');
const { validateMessage } = require('./schemaValidator');

const brokerUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';

const KINDS = [
  'telemetry',
  'events',
  'selftest',
  'diagnostics',
];

const TOPICS = KINDS.map(
  (kind) => `cellguard/v1/+/${kind}`
);

function handleMessage(topic, buffer) {
  const parts = topic.split('/');

  if (
    parts.length !== 4 ||
    parts[0] !== 'cellguard' ||
    parts[1] !== 'v1'
  ) {
    return;
  }

  const [, , deviceId, kind] = parts;

  if (!deviceId || !KINDS.includes(kind)) {
    return;
  }

  let data;

  try {
    data = JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    console.warn(
      `[MQTT] malformed JSON (${topic}): ${error.message}`
    );
    return;
  }

  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data)
  ) {
    console.warn(
      `[MQTT] invalid payload object (${topic})`
    );
    return;
  }

  // Topic의 device_id와 Payload의 device_id 비교
  if (data.device_id !== deviceId) {
    console.warn(
      `[MQTT] device_id mismatch (${topic}): ${data.device_id}`
    );
    return;
  }

  // JSON Schema 검증
  const { valid, errors } = validateMessage(kind, data);

  if (!valid) {
    console.warn(
      `[MQTT] invalid ${kind} (${topic}):`,
      errors.join('; ')
    );
    return;
  }

  console.log(
    `[MQTT] valid ${kind} (${deviceId})`,
    data
  );

  // TODO: Telemetry -> PostgreSQL + InfluxDB
  // TODO: Events -> PostgreSQL
  // TODO: Selftest -> PostgreSQL
  // TODO: Diagnostics -> PostgreSQL
  // TODO: 검증된 메시지 -> WebSocket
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

    client.subscribe(
      TOPICS,
      { qos: 1 },
      (error) => {
        if (error) {
          console.error(
            '[MQTT] subscribe error:',
            error.message
          );
        } else {
          console.log(
            '[MQTT] subscribed:',
            TOPICS.join(', ')
          );
        }
      }
    );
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