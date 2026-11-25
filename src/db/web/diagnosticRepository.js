// 웹 대시보드용 진단 로그 조회 Repository

const db = require('../postgres');

// 1. 장비별 진단 로그 이력 조회
async function getDeviceDiagnostics(deviceId, {
  kind,
  runId,
  from,
  to,
  offset = 0,
  limit = 100
} = {}) {
  const deviceResult = await db.query(`
    SELECT device_id
    FROM cellguard.devices
    WHERE device_id = $1
  `, [deviceId]);

  if (!deviceResult.rows.length) {
    return null;
  }

  const conditions = ['device_id = $1'];
  const params = [deviceId];

  function addCondition(column, operator, value) {
    if (value !== undefined) {
      params.push(value);
      conditions.push(
        `${column} ${operator} $${params.length}`
      );
    }
  }

  addCondition('kind', '=', kind);
  addCondition('run_id', '=', runId);

  // 발생 시각이 없으면 서버 수신 시각 사용
  addCondition(
    'COALESCE(occurred_at, received_at)',
    '>=',
    from
  );

  addCondition(
    'COALESCE(occurred_at, received_at)',
    '<=',
    to
  );

  const where =
    `WHERE ${conditions.join(' AND ')}`;

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.diagnostic_records
    ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT
      diagnostic_hash,
      device_id,
      run_id,
      occurred_at,
      kind,
      received_at
    FROM cellguard.diagnostic_records
    ${where}
    ORDER BY
      COALESCE(occurred_at, received_at) DESC,
      diagnostic_hash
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

// 2. 진단 로그 상세 조회
async function getDiagnosticByHash(diagnosticHash) {
  const result = await db.query(`
    SELECT
      diagnostic_hash,
      device_id,
      run_id,
      occurred_at,
      kind,
      payload,
      received_at
    FROM cellguard.diagnostic_records
    WHERE diagnostic_hash = $1
  `, [diagnosticHash]);

  return result.rows[0] ?? null;
}

module.exports = {
  getDeviceDiagnostics,
  getDiagnosticByHash
};
