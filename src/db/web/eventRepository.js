// 웹 대시보드용 고장 및 보호 이벤트 조회 Repository

const db = require('../postgres');

// 1. 고장 및 보호 이벤트 목록 조회
async function getEvents({
  runId,
  deviceId,
  eventTypes,
  faultTypes,
  cellId,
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

  addCondition('e.run_id', '=', runId);

  addCondition(
    "COALESCE(e.payload->>'device_id', r.device_id)",
    '=',
    deviceId
  );

  addCondition('e.cell_id', '=', cellId);
  addCondition('e.occurred_at', '>=', from);
  addCondition('e.occurred_at', '<=', to);

  // 여러 이벤트 종류 필터링
  if (eventTypes) {
    params.push(eventTypes);
    conditions.push(
      `e.event_type = ANY($${params.length}::text[])`
    );
  }

  // 여러 고장 종류 필터링
  if (faultTypes) {
    params.push(faultTypes);
    conditions.push(
      `e.fault_type = ANY($${params.length}::text[])`
    );
  }

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.fault_events e
    LEFT JOIN cellguard.runs r
      ON e.run_id = r.run_id
    ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT
      e.event_id,
      e.run_id,
      e.occurred_at,
      e.event_type,
      e.fault_type,
      e.cell_id
      ${includePayload ? ', e.payload' : ''}

    FROM cellguard.fault_events e
    LEFT JOIN cellguard.runs r
      ON e.run_id = r.run_id

    ${where}

    ORDER BY e.occurred_at DESC, e.event_id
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

// 2. 실험별 이벤트 및 AI 판정 타임라인 조회
async function getRunTimeline(runId) {
  // 실험 존재 여부 확인
  const runResult = await db.query(`
    SELECT run_id
    FROM cellguard.runs
    WHERE run_id = $1
  `, [runId]);

  if (!runResult.rows.length) {
    return null;
  }

  // 고장 이벤트 + 엣지 AI + 서버 AI 통합 조회
  const result = await db.query(`
    SELECT
      'event' AS type,
      event_id AS id,
      occurred_at AS timestamp_utc,
      jsonb_build_object(
        'event_id', event_id,
        'event_type', event_type,
        'fault_type', fault_type,
        'cell_id', cell_id
      ) AS data

    FROM cellguard.fault_events
    WHERE run_id = $1

    UNION ALL

    SELECT
      'ai_prediction' AS type,
      prediction_id AS id,
      predicted_at AS timestamp_utc,
      jsonb_build_object(
        'prediction_id', prediction_id,
        'model_name', model_name,
        'model_version', model_version,
        'is_anomaly', is_anomaly,
        'anomaly_score', anomaly_score,
        'predicted_fault_type', predicted_fault_type,
        'cell_id', cell_id,
        'stage', stage,
        'probability', probability,
        'protection_requested', protection_requested,
        'event', event,
        'payload', payload
      ) AS data

    FROM cellguard.ai_predictions
    WHERE run_id = $1

    UNION ALL

    SELECT
      'ai_result' AS type,
      result_id AS id,
      analyzed_at AS timestamp_utc,
      jsonb_build_object(
        'result_id', result_id,
        'model_version', model_version,
        'payload', payload
      ) AS data

    FROM cellguard.ai_results
    WHERE run_id = $1

    ORDER BY timestamp_utc ASC, type, id
  `, [runId]);

  return {
    run_id: runId,
    total: result.rows.length,
    items: result.rows
  };
}

module.exports = {
  getEvents,
  getRunTimeline
};
