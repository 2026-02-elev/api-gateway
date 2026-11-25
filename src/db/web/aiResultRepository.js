// 웹 대시보드용 서버 AI 분석 결과 조회 Repository

const db = require('../postgres');

// 공통 AI 분석 결과 목록 조회
async function getAiResults({
  deviceId,
  runId,
  modelVersion,
  kind,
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
  addCondition("(payload->'results'->>'kind')", '=', kind);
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
      received_at,
      payload->'results'->>'kind' AS kind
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
      payload->'results'->>'kind' AS kind,
      payload,
      received_at
    FROM cellguard.ai_results
    WHERE result_id = $1
  `, [resultId]);

  return result.rows[0] ?? null;
}


// 4. 장비별 열화 추세 조회
async function getDeviceDegradation(deviceId) {
  const deviceResult = await db.query(`
    SELECT device_id
    FROM cellguard.devices
    WHERE device_id = $1
  `, [deviceId]);

  if (!deviceResult.rows.length) {
    return null;
  }

  // 팩·셀별 최신 분석 결과 조회
  const result = await db.query(`
    SELECT DISTINCT ON (
      payload #>> '{results,degradation,pack_id}',
      payload #>> '{results,degradation,cell}'
    )
      result_id,
      device_id,
      run_id,
      model_version,
      analyzed_at,
      payload->'results'->'degradation' AS degradation
    FROM cellguard.ai_results
    WHERE device_id = $1
      AND payload->'results'->>'kind' = 'degradation'
    ORDER BY
      payload #>> '{results,degradation,pack_id}',
      payload #>> '{results,degradation,cell}',
      analyzed_at DESC,
      result_id DESC
  `, [deviceId]);

  const items = result.rows.map(row => {
    const { degradation, ...metadata } = row;

    return {
      ...metadata,
      ...degradation
    };
  });

  return {
    device_id: deviceId,
    count: items.length,
    items
  };
}


// 5. 장비별 잔여 수명 예측 결과 조회
async function getDeviceRul(deviceId) {
  const deviceResult = await db.query(`
    SELECT device_id
    FROM cellguard.devices
    WHERE device_id = $1
  `, [deviceId]);

  if (!deviceResult.rows.length) {
    return null;
  }

  const result = await db.query(`
    SELECT DISTINCT ON (
      payload #>> '{results,rul,pack_id}',
      payload #>> '{results,rul,cell}'
    )
      result_id,
      device_id,
      run_id,
      model_version,
      analyzed_at,
      payload->'results'->'rul' AS rul,
      payload->'results'->'source' AS source
    FROM cellguard.ai_results
    WHERE device_id = $1
      AND payload->'results'->>'kind' = 'rul'
    ORDER BY
      payload #>> '{results,rul,pack_id}',
      payload #>> '{results,rul,cell}',
      analyzed_at DESC,
      result_id DESC
  `, [deviceId]);

  const items = result.rows.map(row => {
    const rul = row.rul;

    return {
      result_id: row.result_id,
      device_id: row.device_id,
      run_id: row.run_id,
      model_version: row.model_version,
      analyzed_at: row.analyzed_at,

      pack_id: rul.pack_id,
      cell_id: rul.cell,

      remaining_cycles: rul.rul_cycles,

      confidence_interval: {
        lower: rul.interval_95[0],
        upper: rul.interval_95[1],
        level: 0.95
      },

      soh_pct: rul.soh_pct,
      esr_ratio: rul.esr_ratio,
      current_cycle: rul.current_cycle,
      unit: rul.unit,
      eol_soh: rul.eol_soh,
      source: row.source,

      note: '모델 기반 잔여 수명 추정값입니다.'
    };
  });

  return {
    device_id: deviceId,
    count: items.length,
    items
  };
}


// 6. 실험별 오토인코더 이상 탐지 결과 조회
async function getRunAnomalies(runId) {
  const runResult = await db.query(`
    SELECT run_id
    FROM cellguard.runs
    WHERE run_id = $1
  `, [runId]);

  if (!runResult.rows.length) {
    return null;
  }

  const result = await db.query(`
    SELECT
      result_id,
      device_id,
      run_id,
      model_version,
      analyzed_at,
      payload->'results'->'anomaly' AS anomaly
    FROM cellguard.ai_results
    WHERE run_id = $1
      AND payload->'results'->>'kind' = 'anomaly'
    ORDER BY analyzed_at DESC, result_id DESC
    LIMIT 1
  `, [runId]);

  // 실험은 존재하지만 아직 분석 결과가 없는 경우
  if (!result.rows.length) {
    return {
      run_id: runId,
      available: false,
      result: null
    };
  }

  const row = result.rows[0];
  const { anomaly, ...metadata } = row;

  return {
    run_id: runId,
    available: true,
    result: {
      ...metadata,
      ...anomaly,
      note: '검토용 의심 구간입니다.'
    }
  };
}


module.exports = {
  getDeviceAiResults,
  getRunAiResults,
  getAiResultById,
  getDeviceDegradation,
  getDeviceRul,
  getRunAnomalies
};
