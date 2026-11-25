const db = require('./postgres');
const { createHash } = require('crypto');

// JSON 키 순서를 일정하게 정렬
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

async function saveDiagnostic(data) {
  const canonicalJson = JSON.stringify(canonicalize(data));

  // device_id + 정규화된 JSON으로 중복 판단
  const diagnosticHash = createHash('sha256')
    .update(data.device_id + canonicalJson)
    .digest('hex');

  // FK 제약조건을 만족하도록 장비 등록
  await db.query(`
    INSERT INTO cellguard.devices (device_id)
    VALUES ($1)
    ON CONFLICT (device_id) DO NOTHING
  `, [data.device_id]);

  const result = await db.query(`
    INSERT INTO cellguard.diagnostic_records
      (diagnostic_hash, device_id, run_id,
       occurred_at, kind, payload)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (diagnostic_hash) DO NOTHING
    RETURNING diagnostic_hash
  `, [
    diagnosticHash,
    data.device_id,
    data.run_id ?? null,
    data.occurred_at ?? null,
    data.kind ?? 'UNKNOWN',
    JSON.stringify(data)
  ]);

  return result.rows[0] ?? null;
}

module.exports = { saveDiagnostic };