// 서버 AI 분석 결과를 PostgreSQL ai_results 테이블에 저장

const db = require('./postgres');

async function saveAiResult(data) {
  const result = await db.query(`
    INSERT INTO cellguard.ai_results (
      result_id,
      run_id,
      device_id,
      model_version,
      analyzed_at,
      payload
    )
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (result_id) DO NOTHING
    RETURNING result_id
  `, [
    data.result_id,
    data.run_id ?? null,
    data.device_id,
    data.model_version,
    data.analyzed_at,
    JSON.stringify(data)
  ]);

  return result.rows[0] ?? null;
}

module.exports = { saveAiResult };