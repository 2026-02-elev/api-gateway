// MLOps가 학습 완료한 AI 모델 파일을 저장
// 최신 등록 모델 조회

const db = require('./postgres');

async function saveModel(model) {
  const result = await db.query(`
    INSERT INTO cellguard.models (
      model_version,
      filename,
      storage_uri,
      sha256_hex,
      size_bytes,
      metadata
    )
    VALUES ($1, $2, $3, $4, $5, $6::jsonb)
    ON CONFLICT (model_version) DO NOTHING
    RETURNING *
  `, [
    model.model_version,
    model.filename,
    model.storage_uri,
    model.sha256_hex,
    model.size_bytes,
    JSON.stringify(model.metadata),
  ]);

  return result.rows[0] ?? null;
}

// 최신 등록 모델 조회
async function getLatestModel() {
  const result = await db.query(`
    SELECT
      model_version,
      filename,
      storage_uri,
      sha256_hex,
      size_bytes,
      metadata,
      registered_at
    FROM cellguard.models
    ORDER BY registered_at DESC, model_version DESC
    LIMIT 1
  `);

  return result.rows[0] ?? null;
}

// 모델 버전으로 파일 정보 조회
async function getModelByVersion(modelVersion) {
  const result = await db.query(`
    SELECT
      model_version,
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

module.exports = { 
  saveModel,
  getLatestModel,
  getModelByVersion,
};