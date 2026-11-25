const mqtt = require('mqtt');
const { validateMessage } = require('./schemaValidator');
const { saveTelemetry } = require('../db/telemetryRepository');
const { saveEvent } = require('../db/eventRepository');
const { saveHealthReport } = require('../db/healthRepository');
const { saveDiagnostic } = require('../db/diagnosticRepository');
const { saveInfluxTelemetry } = require('../db/influxTelemetryRepository');
const { saveEdgeAiResult } = require('../db/edgeAiRepository');
const { broadcast } = require('../websocket/wsServer');

const brokerUrl = process.env.MQTT_URL || 'mqtt://localhost:1883';

const KINDS = [
  'telemetry',
  'events',
  'selftest',
  'diagnostics',
  'ai_prediction',
];

const TOPICS = KINDS.map(
  (kind) => `cellguard/v1/+/${kind}`
);

// Mosquitto 중복 수신 여부 확인을 위한 값
const receivedCounts = new Map();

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

  
  // 검증된 Events 메시지를 schema_version에 따라 저장
  if (kind === 'events') {
    if (data.schema_version === 'fault_event_v1') {
      saveEvent(data)
        .then(result => {
          if (result) {
            console.log(`[PostgreSQL] event 저장 성공: ${data.event_id}`);

            // WebSocket - events
            broadcast('events', data);
          } else {
            console.log(`[PostgreSQL] 중복 event 무시: ${data.event_id}`);
          }
        })
        .catch(error => {
          console.error('[PostgreSQL] event 저장 실패:', error.message);
        });

    } else if (data.schema_version === 'ai_prediction_v1') {
      saveEdgeAiResult(data)
        .then(result => {
          if (result) {
            console.log(
              `[PostgreSQL] AI 판정 저장 성공: ${data.prediction_id}`
            );

            // WebSocket - ai_prediction
            broadcast('ai_prediction', data);
          } else {
            console.log(
              `[PostgreSQL] 중복 AI 판정 무시: ${data.prediction_id}`
            );
          }
        })
        .catch(error => {
          console.error(
            '[PostgreSQL] AI 판정 저장 실패:',
            error.message
          );
        });
    }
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
  // PostgreSQL 저장 성공 시 InfluxDB에도 저장
  if (kind === 'telemetry') {
    // 중복 메시지 수신 여부 확인
    const key = `${data.run_id}|${data.timestamp_utc}`;
    const count = (receivedCounts.get(key) || 0) + 1;

    receivedCounts.set(key, count);

    console.log(`[TEST] telemetry 수신 횟수: ${count} (${key})`);

    saveTelemetry(data)
      .then(async (result) => {
        if (result) {
          console.log(`[PostgreSQL] telemetry 저장 성공: ${data.run_id}`);
        
          // WebSocket - telemetry
          broadcast('telemetry', data);

          // 신규 telemetry만 InfluxDB에 저장
          // 중복 메시지는 무시하고, 미동기화 데이터는 별도 복구 작업에서 처리
          try {
            await saveInfluxTelemetry(data);
            console.log(`[InfluxDB] telemetry 저장 성공: ${data.run_id}`);
          } catch (error) {
            console.error('[InfluxDB] telemetry 저장 실패:', error.message);
          }
        } else {
          console.log(`[PostgreSQL] 중복 샘플: ${data.run_id}`);
        }
      })
      .catch((error) => {
        console.error('[PostgreSQL] telemetry 저장 실패:', error.message);
      });
  }
}

// 대시보드 제어 명령을 엣지로 보내는 데 쓴다 (publishCommand)
let commandClient = null;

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

  commandClient = client;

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

// cellguard/v1/{device_id}/command 로 명령을 보낸다. 엣지(cellguard_edge.py)가 이 토픽을 구독한다.
function publishCommand(deviceId, payload) {
  return new Promise((resolve, reject) => {
    if (!commandClient || !commandClient.connected) {
      reject(new Error('MQTT 브로커에 연결되어 있지 않습니다.'));
      return;
    }

    commandClient.publish(
      `cellguard/v1/${deviceId}/command`,
      JSON.stringify(payload),
      { qos: 1 },
      (error) => (error ? reject(error) : resolve())
    );
  });
}

module.exports = { startMqtt, publishCommand };