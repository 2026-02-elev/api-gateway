
require('dotenv').config();

const mqtt = require('mqtt');
const { randomUUID } = require('crypto');

const brokerUrl =
  process.env.MQTT_URL || 'mqtt://localhost:1883';

const deviceId = process.argv[2] || 'device001';
const runId = process.argv[3];

if (!runId) {
  console.error(
    '사용법: node scripts/mockAiPrediction.js device_id run_id'
  );
  process.exit(1);
}

const topic =
  `cellguard/v1/${deviceId}/events`;

const client = mqtt.connect(brokerUrl, {
  clientId: `mock-ai-${process.pid}`,
  reconnectPeriod: 0,

  ...(process.env.MQTT_USERNAME && {
    username: process.env.MQTT_USERNAME
  }),

  ...(process.env.MQTT_PASSWORD && {
    password: process.env.MQTT_PASSWORD
  })
});

// 엣지 AI 판정 데이터 생성
function createPrediction(
  modelName,
  isAnomaly,
  anomalyScore,
  faultType
) {
  return {
    schema_version: 'ai_prediction_v1',

    prediction_id: randomUUID(),
    device_id: deviceId,
    run_id: runId,

    predicted_at: new Date().toISOString(),

    model_name: modelName,
    model_version: 'v1.0.0',

    is_anomaly: isAnomaly,
    anomaly_score: anomalyScore,
    predicted_fault_type: faultType
  };
}

const predictions = [
  createPrediction(
    'residual', false, 0.08, 'NONE'
  ),

  createPrediction(
    'fault_classifier', true, 0.92, 'ESR'
  ),

  createPrediction(
    'fault_classifier', true, 0.85, 'HEAT'
  ),

  createPrediction(
    'fault_classifier', true, 0.78, 'LEAK'
  ),

  createPrediction(
    'load_classifier', false, 0.12, 'NONE'
  )
];

// MQTT 발행
function publish(data) {
  return new Promise((resolve, reject) => {
    client.publish(
      topic,
      JSON.stringify(data),
      {
        qos: 1,
        retain: false
      },
      (error) => {
        if (error) {
          reject(error);
        } else {
          console.log('[MOCK AI] sent:', data);
          resolve();
        }
      }
    );
  });
}

client.once('connect', async () => {
  console.log('[MOCK AI] connected');

  try {
    for (const prediction of predictions) {
      await publish(prediction);
    }

    console.log('[TEST] AI 판정 5건 발행 완료');

  } catch (error) {
    console.error(
      '[TEST] AI 판정 발행 실패:',
      error.message
    );

    process.exitCode = 1;

  } finally {
    client.end();
  }
});

client.on('error', (error) => {
  console.error('[MOCK AI] error:', error.message);
  process.exitCode = 1;
  client.end(true);
});
