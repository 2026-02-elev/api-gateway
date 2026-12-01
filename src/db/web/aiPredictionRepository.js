// 웹 대시보드용 엣지 AI 판정 이력 조회 Repository (cellguard.ai_predictions, 명세 5.4)

const db = require('../postgres');

// 공통 엣지 AI 판정 이력 조회
async function getAiPredictions({
  deviceId,
  runId,
  modelName,
  modelVersion,
  isAnomaly,
  predictedFaultType,
  from,
  to,
  includePayload = false,
  offset = 0,
  limit = 100
} = {}) {
  const conditions = [];
  const params = [];

  function addCondition(column, operator, value) {
    if (value !== undefined) {
      params.push(value);
      conditions.push(
        `${column} ${operator} $${params.length}`
      );
    }
  }

  addCondition('device_id', '=', deviceId);
  addCondition('run_id', '=', runId);
  addCondition('model_name', '=', modelName);
  addCondition('model_version', '=', modelVersion);
  addCondition('is_anomaly', '=', isAnomaly);

  addCondition(
    'predicted_fault_type', '=', predictedFaultType
  );

  addCondition('predicted_at', '>=', from);
  addCondition('predicted_at', '<=', to);

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.ai_predictions
    ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT
      prediction_id,
      device_id,
      run_id,
      predicted_at,
      model_name,
      model_version,
      is_anomaly,
      anomaly_score,
      predicted_fault_type,
      pack_id,
      cell_id,
      stage,
      probability,
      protection_requested,
      event,
      received_at
      ${includePayload ? ', payload' : ''}
    FROM cellguard.ai_predictions
    ${where}
    ORDER BY predicted_at DESC, prediction_id
    OFFSET $${params.length - 1}
    LIMIT $${params.length}
  `, params);

  const total = countResult.rows[0].total;

  return {
    total,
    has_more: offset + result.rows.length < total,
    items: result.rows
  };
}

// 1. 장비별 엣지 AI 판정 이력 조회
async function getDeviceAiPredictions(
  deviceId, options = {}
) {
  const deviceResult = await db.query(`
    SELECT device_id
    FROM cellguard.devices
    WHERE device_id = $1
  `, [deviceId]);

  if (!deviceResult.rows.length) {
    return null;
  }

  return getAiPredictions({
    ...options,
    deviceId
  });
}

// 2. 실험별 엣지 AI 판정 이력 조회
async function getRunAiPredictions(
  runId, options = {}
) {
  const runResult = await db.query(`
    SELECT run_id
    FROM cellguard.runs
    WHERE run_id = $1
  `, [runId]);

  if (!runResult.rows.length) {
    return null;
  }

  return getAiPredictions({
    ...options,
    runId
  });
}

module.exports = {
  getDeviceAiPredictions,
  getRunAiPredictions
};
