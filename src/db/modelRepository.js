
const db = require('./postgres');

// MLOps가 학습 완료한 AI 모델 파일을 저장
async function saveModel(model) {
  const result = await db.query(`
    INSERT INTO cellguard.models (
      model_version,
      model_name,
      filename,
      storage_uri,
      sha256_hex,
      size_bytes,
      metadata
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    ON CONFLICT (model_version) DO NOTHING
    RETURNING *
  `, [
    model.model_version,
    model.model_name,
    model.filename,
    model.storage_uri,
    model.sha256_hex,
    model.size_bytes,
    JSON.stringify(model.metadata),
  ]);

  return result.rows[0] ?? null;
}

// 모델 버전으로 파일 정보 조회
async function getModelByVersion(modelVersion) {
  const result = await db.query(`
    SELECT
      model_version,
      model_name,
      filename,
      storage_uri,
      sha256_hex,
      size_bytes,
      metadata,
      registered_at
    FROM cellguard.models
    WHERE model_version = $1
  `, [modelVersion]);

  return result.rows[0] ?? null;
}

// MLOps가 모델 종류별 배포 대상 버전 지정 또는 롤백
async function setDeploymentTarget(modelName, modelVersion) {
  const result = await db.query(`
    INSERT INTO cellguard.model_deployment_targets (
      model_name,
      model_version
    )
    SELECT model_name, model_version
    FROM cellguard.models
    WHERE model_name = $1
      AND model_version = $2
    ON CONFLICT (model_name)
    DO UPDATE SET
      model_version = EXCLUDED.model_version,
      updated_at = NOW()
    RETURNING *
  `, [modelName, modelVersion]);

  return result.rows[0] ?? null;
}

// 모델 종류별 현재 배포 대상 조회
async function getDeploymentTarget(modelName) {
  const result = await db.query(`
    SELECT
      m.model_name,
      m.model_version,
      m.sha256_hex,
      m.size_bytes,
      m.metadata
    FROM cellguard.model_deployment_targets t
    JOIN cellguard.models m
      ON m.model_name = t.model_name
     AND m.model_version = t.model_version
    WHERE t.model_name = $1
  `, [modelName]);

  return result.rows[0] ?? null;
}

module.exports = { 
  saveModel,
  getModelByVersion,
  setDeploymentTarget,
  getDeploymentTarget,
};