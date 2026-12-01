// 여러 테이블 데이터를 조합하여 조회

const db = require('./postgres');

async function getDataset({ start, end, deviceId, runId, limit }) {
  const conditions = [
    't.sample_at >= $1',
    't.sample_at < $2',
  ];

  const params = [start, end];

  if (deviceId) {
    params.push(deviceId);
    conditions.push(`r.device_id = $${params.length}`);
  }

  if (runId) {
    params.push(runId);
    conditions.push(`t.run_id = $${params.length}`);
  }

  params.push(limit);

  const result = await db.query(`
    SELECT
      t.run_id,
      t.sample_at,
      t.record_status,
      t.payload AS telemetry,
      r.device_id,
      r.pack_id,
      r.scenario_id,
      r.source_group,
      r.status AS run_status,
      r.metadata AS run_metadata
    FROM cellguard.telemetry_samples t
    JOIN cellguard.runs r ON r.run_id = t.run_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY t.sample_at ASC, t.run_id ASC
    LIMIT $${params.length}
  `, params);

  const samples = result.rows;

  if (samples.length === 0) {
    return { samples: [], runs: [], fault_events: [], diagnostics: [], ai_predictions: [], ai_results: [] };
  }

  const runIds = [...new Set(samples.map(s => s.run_id))];

  const eventsResult = await db.query(`
    SELECT
      event_id,
      run_id,
      occurred_at,
      event_type,
      fault_type,
      cell_id,
      payload
    FROM cellguard.fault_events
    WHERE run_id = ANY($1::text[])
      AND occurred_at >= $2
      AND occurred_at < $3
    ORDER BY occurred_at ASC, event_id ASC
  `, [runIds, start, end]);

  const diagnosticsResult = await db.query(`
    SELECT
      diagnostic_hash,
      device_id,
      run_id,
      occurred_at,
      kind,
      payload,
      received_at
    FROM cellguard.diagnostic_records
    WHERE run_id = ANY($1::text[])
      AND COALESCE(occurred_at, received_at) >= $2
      AND COALESCE(occurred_at, received_at) < $3
    ORDER BY COALESCE(occurred_at, received_at) ASC,
            diagnostic_hash ASC
  `, [runIds, start, end]);  

  // 엣지 AI 판정 (ai_prediction_v1) — 같은 run·같은 기간
  const aiPredictionsResult = await db.query(`
    SELECT
      prediction_id,
      device_id,
      pack_id,
      run_id,
      predicted_at,
      cell_id,
      stage,
      model_name,
      model_version,
      is_anomaly,
      anomaly_score,
      probability,
      predicted_fault_type,
      protection_requested,
      event,
      payload
    FROM cellguard.ai_predictions
    WHERE run_id = ANY($1::text[])
      AND predicted_at >= $2
      AND predicted_at < $3
    ORDER BY predicted_at ASC, prediction_id ASC
  `, [runIds, start, end]);

  // 서버 AI 결과 (ai_result_v1) — 같은 run·같은 기간
  const aiResultsResult = await db.query(`
    SELECT
      result_id,
      device_id,
      run_id,
      model_version,
      analyzed_at,
      payload
    FROM cellguard.ai_results
    WHERE run_id = ANY($1::text[])
      AND analyzed_at >= $2
      AND analyzed_at < $3
    ORDER BY analyzed_at ASC, result_id ASC
  `, [runIds, start, end]);

  const runs = [...new Map(samples.map(s => [
    s.run_id,
    {
      run_id: s.run_id,
      device_id: s.device_id,
      pack_id: s.pack_id,
      scenario_id: s.scenario_id,
      source_group: s.source_group,
      status: s.run_status,
      metadata: s.run_metadata,
    },
  ])).values()];

  return {
    samples: samples.map(s => ({
      run_id: s.run_id,
      sample_at: s.sample_at,
      record_status: s.record_status,
      payload: s.telemetry,
    })),
    runs,
    fault_events: eventsResult.rows,
    diagnostics: diagnosticsResult.rows,
    ai_predictions: aiPredictionsResult.rows,
    ai_results: aiResultsResult.rows,
  };
}

module.exports = { getDataset };