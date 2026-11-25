// 웹 대시보드용 실험(Run) 조회 Repository

const db = require('../postgres');
const { memoAsync } = require('../../utils/memoAsync');

// 1. 전체 실험 목록 조회
async function getRuns({
  deviceId,
  packId,
  scenarioId,
  status,
  from,
  to,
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
  addCondition('pack_id', '=', packId);
  addCondition('scenario_id', '=', scenarioId);
  addCondition('status', '=', status);
  addCondition('created_at', '>=', from);
  addCondition('created_at', '<=', to);

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.runs
    ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT *
    FROM cellguard.runs
    ${where}
    ORDER BY created_at DESC, run_id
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

// 2. 실험 상세 조회
async function getRunById(runId) {
  const result = await db.query(`
    SELECT
      r.run_id,
      r.device_id,
      r.pack_id,
      r.scenario_id,
      r.source_group,
      r.status,
      r.first_sample_at,
      r.last_sample_at,
      r.metadata,

      (
        SELECT COUNT(*)::integer
        FROM cellguard.telemetry_samples t
        WHERE t.run_id = r.run_id
      ) AS sample_count,

      (
        SELECT COUNT(*)::integer
        FROM cellguard.telemetry_samples t
        WHERE t.run_id = r.run_id
          AND t.record_status = 'MISSING_TELEMETRY'
      ) AS missing_slot_count,

      (
        SELECT COUNT(*)::integer
        FROM cellguard.fault_events e
        WHERE e.run_id = r.run_id
      ) AS event_count

    FROM cellguard.runs r
    WHERE r.run_id = $1
  `, [runId]);

  return result.rows[0] ?? null;
}

// 3. 실험 요약 조회
async function getRunSummary(runId) {
  // 실험 존재 여부 및 진행 시간 확인
  const runResult = await db.query(`
    SELECT
      run_id,
      EXTRACT(
        EPOCH FROM (last_sample_at - first_sample_at)
      )::double precision AS duration_s
    FROM cellguard.runs
    WHERE run_id = $1
  `, [runId]);

  if (!runResult.rows.length) {
    return null;
  }

  // 셀별 전압 및 온도 통계
  const cellResult = await db.query(`
    WITH cell_samples AS (
      SELECT
        c.cell_id,

        CASE
          WHEN t.payload->>'voltage_quality' = 'VALID'
          THEN (
            t.payload->'cell_voltage_v'->>(c.cell_id - 1)
          )::double precision
        END AS voltage,

        CASE
          WHEN t.payload->'temperature_quality'
               ->>(c.cell_id - 1) = 'VALID'
          THEN (
            t.payload->'cell_temperature_c'->>(c.cell_id - 1)
          )::double precision
        END AS temperature

      FROM cellguard.telemetry_samples t
      CROSS JOIN generate_series(1, 4) AS c(cell_id)

      WHERE t.run_id = $1
        AND t.record_status = 'OK'
    )

    SELECT
      c.cell_id,
      MIN(s.voltage) AS voltage_min_v,
      MAX(s.voltage) AS voltage_max_v,
      AVG(s.voltage) AS voltage_avg_v,
      MAX(s.temperature) AS temperature_max_c,
      AVG(s.temperature) AS temperature_avg_c

    FROM generate_series(1, 4) AS c(cell_id)
    LEFT JOIN cell_samples s
      ON s.cell_id = c.cell_id

    GROUP BY c.cell_id
    ORDER BY c.cell_id
  `, [runId]);

  // 팩 전류 통계
  const currentResult = await db.query(`
    SELECT
      MIN(current_a) AS min_a,
      MAX(current_a) AS max_a,
      AVG(current_a) AS avg_a
    FROM (
      SELECT
        (payload->>'pack_current_a')::double precision
          AS current_a
      FROM cellguard.telemetry_samples
      WHERE run_id = $1
        AND record_status = 'OK'
        AND payload->>'current_quality' = 'VALID'
    ) AS valid_current
  `, [runId]);

  // 데이터 품질 통계
  const qualityResult = await db.query(`
    SELECT
      COUNT(*) FILTER (
        WHERE record_status = 'MISSING_TELEMETRY'
      )::integer AS missing_telemetry_slots,

      COUNT(*) FILTER (
        WHERE record_status = 'OK'
          AND payload->>'voltage_quality' <> 'VALID'
      )::integer AS voltage_invalid_samples,

      COUNT(*) FILTER (
        WHERE record_status = 'OK'
          AND payload->>'current_quality'
            = 'INA219_UNAVAILABLE'
      )::integer AS current_unavailable_samples,

      COUNT(*) FILTER (
        WHERE record_status = 'OK'
          AND (payload->'temperature_quality')
            @> '["SATURATED_OR_OPEN"]'::jsonb
      )::integer AS temperature_saturated_samples

    FROM cellguard.telemetry_samples
    WHERE run_id = $1
  `, [runId]);

  return {
    run_id: runId,
    duration_s: runResult.rows[0].duration_s,

    cell_summary: cellResult.rows.map(cell => ({
      ...cell,
      residual_max: null,
      anomaly_score_max: null
    })),

    pack_current: currentResult.rows[0],
    data_quality: qualityResult.rows[0]
  };
}

// run 상세·요약은 telemetry_samples 를 run 단위로 전부 읽는 무거운 쿼리다 (memoAsync.js 참고).
// 대시보드가 10초마다 부르므로 짧게 캐시하고, 동시에 들어온 같은 요청은 한 번만 실행한다.
module.exports = {
  getRuns,
  getRunById: memoAsync(getRunById, { ttlMs: 10_000 }),
  getRunSummary: memoAsync(getRunSummary, { ttlMs: 30_000 })
};
