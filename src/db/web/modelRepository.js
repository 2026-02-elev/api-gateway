// 웹 대시보드용 AI 모델 정보 조회 Repository

const db = require('../postgres');

// 기존 모델 상세 조회 함수 재사용
const { getModelByVersion } = require('../modelRepository');

// 모델 목록 조회
async function getModels({
  modelName,
  offset = 0,
  limit = 100
} = {}) {
  const conditions = [];
  const params = [];

  if (modelName !== undefined) {
    params.push(modelName);
    conditions.push(`model_name = $${params.length}`);
  }

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.models
    ${where}
  `, params);

  params.push(offset, limit);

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
    ${where}
    ORDER BY registered_at DESC, model_version DESC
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

// 최신 등록 모델 조회
async function getLatestModel(modelName) {
  const params = [];

  let where = '';

  if (modelName !== undefined) {
    params.push(modelName);
    where = 'WHERE model_name = $1';
  }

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
    ${where}
    ORDER BY registered_at DESC, model_version DESC
    LIMIT 1
  `, params);

  return result.rows[0] ?? null;
}

module.exports = {
  getModels,
  getLatestModel,
  getModelByVersion
};
