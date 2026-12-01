// 엣지 AI 판정 저장 (ai_prediction_v1 → cellguard.ai_predictions, 계약 B·명세 5.4)
const db = require('./postgres');
const { upsertDevice } = require('./deviceUpsert');

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function textOrNull(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

// 메시지 → 테이블 행 값 (명세 5.4 속성)
function toRow(data) {
  return {
    prediction_id: data.prediction_id,
    device_id: data.device_id,
    pack_id: textOrNull(data.pack_id),
    run_id: data.run_id,
    predicted_at: data.predicted_at,
    cell_id: Number.isInteger(data.cell_id) && data.cell_id >= 1 && data.cell_id <= 4 ? data.cell_id : null,
    stage: textOrNull(data.stage),
    model_name: data.model_name,
    model_version: data.model_version,
    is_anomaly: data.is_anomaly,
    anomaly_score: data.anomaly_score,
    probability: numberOrNull(data.probability),
    predicted_fault_type: textOrNull(data.predicted_fault_type ?? data.fault_type),
    protection_requested: typeof data.protection_requested === 'boolean' ? data.protection_requested : null,
    event: textOrNull(data.event),
  };
}

const COLUMNS = [
  'prediction_id', 'device_id', 'pack_id', 'run_id', 'predicted_at', 'cell_id', 'stage',
  'model_name', 'model_version', 'is_anomaly', 'anomaly_score', 'probability',
  'predicted_fault_type', 'protection_requested', 'event',
];

// 새로 저장된 행, 중복이면 null
async function saveAiPrediction(data) {
  // 판정이 첫 텔레메트리보다 먼저 와도 FK 오류가 나지 않게 장비부터 등록
  await upsertDevice(data.device_id, data);

  const row = toRow(data);
  const values = COLUMNS.map((name) => row[name]);
  values.push(JSON.stringify(data));

  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
  const result = await db.query(`
    INSERT INTO cellguard.ai_predictions (${COLUMNS.join(', ')}, payload)
    VALUES (${placeholders})
    ON CONFLICT (prediction_id) DO NOTHING
    RETURNING ${COLUMNS.join(', ')}, received_at
  `, values);

  return result.rows[0] ?? null;
}

module.exports = { saveAiPrediction, toRow };
