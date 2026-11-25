// 웹 대시보드용 실험(Run) 조회 Repository

const db = require('../postgres');
const { memoAsync } = require('../../utils/memoAsync');
const { getRunStats, toSummary } = require('./runStats');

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
// sample_count·missing_slot_count 는 runStats(증분 통계)에서 가져온다 — 예전처럼 telemetry_samples 를 매번 COUNT 하지 않는다.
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
        FROM cellguard.fault_events e
        WHERE e.run_id = r.run_id
      ) AS event_count

    FROM cellguard.runs r
    WHERE r.run_id = $1
  `, [runId]);

  const run = result.rows[0];
  if (!run) {
    return null;
  }

  const stats = await getRunStats(runId);
  const { event_count, ...fields } = run;

  return {
    ...fields,
    sample_count: stats.sample_count,
    missing_slot_count: stats.missing,
    event_count
  };
}

// 3. 실험 요약 조회 (셀·전류·품질 통계는 runStats 의 증분 통계)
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

  const summary = toSummary(await getRunStats(runId));

  return {
    run_id: runId,
    duration_s: runResult.rows[0].duration_s,
    ...summary
  };
}

// run 상세·요약은 telemetry_samples 를 run 단위로 전부 읽는 무거운 쿼리다 (memoAsync.js 참고).
// 대시보드가 10초마다 부르므로 짧게 캐시하고, 동시에 들어온 같은 요청은 한 번만 실행한다.
module.exports = {
  getRuns,
  getRunById: memoAsync(getRunById, { ttlMs: 5_000 }),
  getRunSummary: memoAsync(getRunSummary, { ttlMs: 10_000 })
};
