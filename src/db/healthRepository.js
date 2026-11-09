const db = require('./postgres');
const { createHash } = require('crypto');

// JSON 객체의 키 순서를 일정하게 정렬
function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, canonicalize(value[key])])
    );
  }

  return value;
}

async function saveHealthReport(data) {
  const canonicalJson = JSON.stringify(canonicalize(data));

  const reportHash = createHash('sha256')
    .update(canonicalJson)
    .digest('hex');

  // FK 제약조건을 만족하도록 장비 등록
  await db.query(`
    INSERT INTO cellguard.devices (device_id)
    VALUES ($1)
    ON CONFLICT (device_id) DO NOTHING
  `, [data.device_id]);

  const result = await db.query(`
    INSERT INTO cellguard.health_reports
      (report_hash, device_id, run_id, started_at,
       finished_at, result, payload)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (report_hash) DO NOTHING
    RETURNING report_hash
  `, [
    reportHash,
    data.device_id,
    data.run_id ?? null,
    data.started_at,
    data.finished_at ?? null,
    data.result,
    JSON.stringify(data)
  ]);

  return result.rows[0] ?? null;
}

module.exports = { saveHealthReport };