
const db = require('./postgres');

async function saveEdgeAiResult(data) {
  const result = await db.query(`
    INSERT INTO cellguard.edge_ai_results
      (prediction_id, device_id, run_id, predicted_at,
       model_name, model_version, is_anomaly, anomaly_score,
       predicted_fault_type, payload)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (prediction_id) DO NOTHING
    RETURNING prediction_id
  `, [
    data.prediction_id,
    data.device_id,
    data.run_id,
    data.predicted_at,
    data.model_name,
    data.model_version,
    data.is_anomaly,
    data.anomaly_score,
    data.predicted_fault_type ?? null,
    JSON.stringify(data)
  ]);

  return result.rows[0] ?? null;
}

module.exports = { saveEdgeAiResult };
