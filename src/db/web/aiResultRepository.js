// 웹 대시보드용 서버 AI 분석 결과 조회 Repository

const db = require('../postgres');

// 공통 AI 분석 결과 목록 조회
async function getAiResults({
  deviceId,
  runId,
  modelVersion,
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
  addCondition('model_version', '=', modelVersion);
  addCondition('analyzed_at', '>=', from);
  addCondition('analyzed_at', '<=', to);

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.ai_results
    ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT
      result_id,
      device_id,
      run_id,
      model_version,
      analyzed_at,
      received_at
      ${includePayload ? ', payload' : ''}
    FROM cellguard.ai_results
    ${where}
    ORDER BY analyzed_at DESC, result_id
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

// 1. 장비별 AI 분석 이력 조회
async function getDeviceAiResults(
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

  return getAiResults({
    ...options,
    deviceId
  });
}

// 2. 실험별 AI 분석 이력 조회
async function getRunAiResults(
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

  return getAiResults({
    ...options,
    runId
  });
}

// 3. AI 분석 결과 상세 조회
async function getAiResultById(resultId) {
  const result = await db.query(`
    SELECT
      result_id,
      device_id,
      run_id,
      model_version,
      analyzed_at,
      payload,
      received_at
    FROM cellguard.ai_results
    WHERE result_id = $1
  `, [resultId]);

  return result.rows[0] ?? null;
}

module.exports = {
  getDeviceAiResults,
  getRunAiResults,
  getAiResultById
};
