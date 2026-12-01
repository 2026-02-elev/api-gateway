// 새 모델 버전 적용 결과 저장

const db = require('./postgres');
const { upsertDevice } = require('./deviceUpsert');

async function saveOtaDeployment(data) {
  // 처음 보고하는 장비여도 FK 오류가 나지 않게 등록 (HTTP 보고라 last_seen_at 은 건드리지 않는다)
  await upsertDevice(data.device_id, {}, { touchLastSeen: false });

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