const mqtt = require('mqtt');
const { validateMessage } = require('./schemaValidator');
const { saveTelemetry } = require('../db/telemetryRepository');
const { saveEvent } = require('../db/eventRepository');
const { saveHealthReport } = require('../db/healthRepository');
const { saveDiagnostic } = require('../db/diagnosticsRepository');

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

  // 검증된 Event를 PostgreSQL에 저장
  if (kind === 'events') {
    saveEvent(data)
      .then(result => {
        if (result) {
          console.log(`[PostgreSQL] event 저장 성공: ${data.event_id}`);
        } else {
          console.log(`[PostgreSQL] 중복 event 무시: ${data.event_id}`);
        }
      })
      .catch(error => {
        console.error('[PostgreSQL] event 저장 실패:', error.message);
      });
  }

  // 검증된 Selftest를 PostgreSQL에 저장
  if (kind === 'selftest') {
    saveHealthReport(data)
      .then(result => {
        if (result) {
          console.log(
            `[PostgreSQL] selftest 저장 성공: ${result.report_hash}`
          );
        } else {
          console.log('[PostgreSQL] 중복 selftest 무시');
        }
      })
      .catch(error => {
        console.error(
          '[PostgreSQL] selftest 저장 실패:',
          error.message
        );
      });
  }

  // 검증된 Diagnostics를 PostgreSQL에 저장
  if (kind === 'diagnostics') {
    saveDiagnostic(data)
      .then(result => {
        if (result) {
          console.log(
            `[PostgreSQL] diagnostics 저장 성공: ${result.diagnostic_hash}`
          );
        } else {
          console.log('[PostgreSQL] 중복 diagnostics 무시');
        }
      })
      .catch(error => {
        console.error(
          '[PostgreSQL] diagnostics 저장 실패:',
          error.message
        );
      });
  }

  // 검증된 Telemetry를 PostgreSQL에 저장
  if (kind === 'telemetry') {
    saveTelemetry(data)
      .then((result) => {
        if (result) {
          console.log(
            `[PostgreSQL] telemetry 저장 성공: ${data.run_id}`
          );
        } else {
          console.log(
            `[PostgreSQL] 중복 샘플 무시: ${data.run_id}`
          );
        }
      })
      .catch((error) => {
        console.error(
          '[PostgreSQL] telemetry 저장 실패:',
          error.message
        );
      });
  }

  // TODO: Telemetry -> InfluxDB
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