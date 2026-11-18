// 새 모델 버전 적용 결과 저장

const db = require('./postgres');

async function saveOtaDeployment(data) {
  const result = await db.query(`
    INSERT INTO cellguard.ota_deployments (
      deployment_id,
      device_id,
      model_version,
      previous_version,
      status,
      deployed_at,
      error_message,
      payload
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
    ON CONFLICT (deployment_id) DO NOTHING
    RETURNING deployment_id
  `, [
    data.deployment_id,
    data.device_id,
    data.model_version,
    data.previous_version ?? null,
    data.status,
    data.deployed_at,
    data.error_message ?? null,
    JSON.stringify(data),
  ]);

  return result.rows[0] ?? null;
}

module.exports = { saveOtaDeployment };