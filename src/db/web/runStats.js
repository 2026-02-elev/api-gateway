// run 단위 통계를 증분으로 유지한다.
//
// 왜: 예전 getRunById / getRunSummary 는 호출할 때마다 run 의 telemetry_samples.payload(JSONB)를 전부 읽어 집계했다.
// 엣지는 1초에 1행씩 쌓으므로 열린 run 은 하루에 8만 행이고, 1GB 서버에서는 한 번에 50초 넘게 걸려
// 대시보드가 10초마다 부르는 동안 쿼리가 쌓여 서버 전체가 멈췄다.
//
// 어떻게: run 별로 "지금까지 집계한 합계·최소·최대" 상태와 "어느 sample_at 까지 읽었는지(through_at)"를
// cellguard.run_summary_state 에 저장한다. 요청이 오면 through_at 이후의 새 행(보통 수 초~수십 행)만 읽어 상태에 더한다.
// 처음 보는 run(또는 통계 테이블이 없던 때)은 BATCH 행씩 끊어 처음부터 따라잡고, 진행 상황을 저장하므로
// 게이트웨이를 다시 띄워도 이어서 한다. 같은 run 의 갱신은 한 번에 하나만 돈다(동시 요청은 같은 결과를 기다린다).
//
// 한계: through_at 보다 이전 sample_at 으로 나중에 들어온 행은 반영되지 않는다 (엣지 샘플은 시간순으로 들어온다).
const db = require('../postgres');

const TABLE = 'cellguard.run_summary_state';
const BATCH = 3000;               // 한 번에 읽는 행 수
const MIN_REFRESH_MS = 3000;      // 같은 run 을 이 간격보다 자주 갱신하지 않는다
const EPOCH = new Date(0);

let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = db.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        run_id      TEXT PRIMARY KEY,
        through_at  TIMESTAMPTZ NOT NULL,
        state       JSONB NOT NULL,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `).catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  return tableReady;
}

function emptyState() {
  return {
    sample_count: 0,
    missing: 0,
    voltage_invalid: 0,
    current_unavailable: 0,
    temperature_saturated: 0,
    cells: [1, 2, 3, 4].map(() => ({
      v_min: null, v_max: null, v_sum: 0, v_n: 0,
      t_max: null, t_sum: 0, t_n: 0
    })),
    current: { min: null, max: null, sum: 0, n: 0 }
  };
}

const lo = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));
const hi = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));

// 새 구간의 집계(delta)를 상태에 더한다
function mergeInto(state, delta) {
  state.sample_count += delta.quality.total;
  state.missing += delta.quality.missing;
  state.voltage_invalid += delta.quality.voltage_invalid;
  state.current_unavailable += delta.quality.current_unavailable;
  state.temperature_saturated += delta.quality.temperature_saturated;

  for (const row of delta.cells) {
    const cell = state.cells[row.cell_id - 1];
    cell.v_min = lo(cell.v_min, row.v_min);
    cell.v_max = hi(cell.v_max, row.v_max);
    cell.v_sum += row.v_sum;
    cell.v_n += row.v_n;
    cell.t_max = hi(cell.t_max, row.t_max);
    cell.t_sum += row.t_sum;
    cell.t_n += row.t_n;
  }

  const cur = state.current;
  cur.min = lo(cur.min, delta.current.min_a);
  cur.max = hi(cur.max, delta.current.max_a);
  cur.sum += delta.current.sum_a;
  cur.n += delta.current.n;
}

// (from, to] 구간 한 번 읽기. PK(run_id, sample_at) 범위라서 그 구간의 행만 읽는다
async function readDelta(runId, from, to) {
  const cellSql = `
    WITH cell_samples AS (
      SELECT
        c.cell_id,
        CASE WHEN t.payload->>'voltage_quality' = 'VALID'
          THEN (t.payload->'cell_voltage_v'->>(c.cell_id - 1))::double precision END AS voltage,
        CASE WHEN t.payload->'temperature_quality'->>(c.cell_id - 1) = 'VALID'
          THEN (t.payload->'cell_temperature_c'->>(c.cell_id - 1))::double precision END AS temperature
      FROM cellguard.telemetry_samples t
      CROSS JOIN generate_series(1, 4) AS c(cell_id)
      WHERE t.run_id = $1 AND t.record_status = 'OK' AND t.sample_at > $2 AND t.sample_at <= $3
    )
    SELECT
      c.cell_id,
      MIN(s.voltage) AS v_min,
      MAX(s.voltage) AS v_max,
      COALESCE(SUM(s.voltage), 0) AS v_sum,
      COUNT(s.voltage)::integer AS v_n,
      MAX(s.temperature) AS t_max,
      COALESCE(SUM(s.temperature), 0) AS t_sum,
      COUNT(s.temperature)::integer AS t_n
    FROM generate_series(1, 4) AS c(cell_id)
    LEFT JOIN cell_samples s ON s.cell_id = c.cell_id
    GROUP BY c.cell_id
    ORDER BY c.cell_id
  `;

  const currentSql = `
    SELECT
      MIN(current_a) AS min_a,
      MAX(current_a) AS max_a,
      COALESCE(SUM(current_a), 0) AS sum_a,
      COUNT(current_a)::integer AS n
    FROM (
      SELECT (payload->>'pack_current_a')::double precision AS current_a
      FROM cellguard.telemetry_samples
      WHERE run_id = $1 AND record_status = 'OK' AND payload->>'current_quality' = 'VALID'
        AND sample_at > $2 AND sample_at <= $3
    ) AS valid_current
  `;

  const qualitySql = `
    SELECT
      COUNT(*)::integer AS total,
      COUNT(*) FILTER (WHERE record_status = 'MISSING_TELEMETRY')::integer AS missing,
      COUNT(*) FILTER (
        WHERE record_status = 'OK' AND payload->>'voltage_quality' <> 'VALID'
      )::integer AS voltage_invalid,
      COUNT(*) FILTER (
        WHERE record_status = 'OK' AND payload->>'current_quality' = 'INA219_UNAVAILABLE'
      )::integer AS current_unavailable,
      COUNT(*) FILTER (
        WHERE record_status = 'OK' AND (payload->'temperature_quality') @> '["SATURATED_OR_OPEN"]'::jsonb
      )::integer AS temperature_saturated
    FROM cellguard.telemetry_samples
    WHERE run_id = $1 AND sample_at > $2 AND sample_at <= $3
  `;

  const params = [runId, from, to];
  const [cells, current, quality] = await Promise.all([
    db.query(cellSql, params),
    db.query(currentSql, params),
    db.query(qualitySql, params)
  ]);

  return { cells: cells.rows, current: current.rows[0], quality: quality.rows[0] };
}

// 다음 배치의 끝 시각. 새 행이 없으면 null
async function nextBoundary(runId, from) {
  const edge = await db.query(`
    SELECT sample_at FROM cellguard.telemetry_samples
    WHERE run_id = $1 AND sample_at > $2
    ORDER BY sample_at
    OFFSET $3 LIMIT 1
  `, [runId, from, BATCH - 1]);
  if (edge.rows.length) return edge.rows[0].sample_at;

  const last = await db.query(`
    SELECT MAX(sample_at) AS sample_at FROM cellguard.telemetry_samples
    WHERE run_id = $1 AND sample_at > $2
  `, [runId, from]);
  return last.rows[0].sample_at;   // 새 행이 없으면 null
}

async function loadSaved(runId) {
  const result = await db.query(
    `SELECT through_at, state FROM ${TABLE} WHERE run_id = $1`, [runId]);
  if (result.rows.length) {
    return { through: result.rows[0].through_at, state: result.rows[0].state };
  }
  return { through: EPOCH, state: emptyState() };
}

async function save(runId, through, state) {
  await db.query(`
    INSERT INTO ${TABLE} (run_id, through_at, state, updated_at)
    VALUES ($1, $2, $3::jsonb, now())
    ON CONFLICT (run_id) DO UPDATE
      SET through_at = EXCLUDED.through_at, state = EXCLUDED.state, updated_at = now()
  `, [runId, through, JSON.stringify(state)]);
}

const cache = new Map();      // runId -> { through, state, refreshedAt }
const inflight = new Map();   // runId -> Promise

async function refresh(runId) {
  await ensureTable();

  let entry = cache.get(runId);
  if (!entry) {
    entry = { ...(await loadSaved(runId)), refreshedAt: 0 };
    cache.set(runId, entry);
  }

  for (;;) {
    const to = await nextBoundary(runId, entry.through);
    if (!to) break;

    const delta = await readDelta(runId, entry.through, to);
    mergeInto(entry.state, delta);
    entry.through = to;
    await save(runId, entry.through, entry.state);   // 따라잡는 도중 재시작돼도 여기서 이어간다
  }

  entry.refreshedAt = Date.now();
  return entry;
}

// 항상 최신(through_at 까지)인 통계를 돌려준다. 같은 run 의 갱신은 동시에 하나만 돈다.
async function getRunStats(runId) {
  const cached = cache.get(runId);
  if (cached && Date.now() - cached.refreshedAt < MIN_REFRESH_MS) return cached.state;

  if (!inflight.has(runId)) {
    const promise = refresh(runId).finally(() => inflight.delete(runId));
    inflight.set(runId, promise);
  }
  return (await inflight.get(runId)).state;
}

// 상태 → 요약 응답 (평균 = 합계 / 개수. 값이 하나도 없으면 null)
function toSummary(state) {
  const avg = (sum, n) => (n > 0 ? sum / n : null);

  return {
    cell_summary: state.cells.map((cell, index) => ({
      cell_id: index + 1,
      voltage_min_v: cell.v_min,
      voltage_max_v: cell.v_max,
      voltage_avg_v: avg(cell.v_sum, cell.v_n),
      temperature_max_c: cell.t_max,
      temperature_avg_c: avg(cell.t_sum, cell.t_n),
      residual_max: null,
      anomaly_score_max: null
    })),
    pack_current: {
      min_a: state.current.min,
      max_a: state.current.max,
      avg_a: avg(state.current.sum, state.current.n)
    },
    data_quality: {
      missing_telemetry_slots: state.missing,
      voltage_invalid_samples: state.voltage_invalid,
      current_unavailable_samples: state.current_unavailable,
      temperature_saturated_samples: state.temperature_saturated
    }
  };
}

module.exports = { getRunStats, toSummary, _test: { emptyState, mergeInto, toSummary } };
