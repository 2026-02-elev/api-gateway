// 웹 대시보드용 자가진단 조회 Repository

const db = require('../postgres');

// 공통 자가진단 목록 조회
async function getHealthReports({
  deviceId,
  runId,
  result,
  from,
  to,
  offset = 0,
  limit = 100
} = {}) {
  const conditions = [];
  const params = [];

  function addCondition(column, operator, value) {
    if (value !== undefined) {
      params.push(value);
      conditions.push(
        `${column} ${operator} $${params.length}`
      );
    }
  }

  addCondition('device_id', '=', deviceId);
  addCondition('run_id', '=', runId);
  addCondition('result', '=', result);
  addCondition('started_at', '>=', from);
  addCondition('started_at', '<=', to);

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.health_reports
    ${where}
  `, params);

  params.push(offset, limit);

  const queryResult = await db.query(`
    SELECT
      report_hash,
      device_id,
      run_id,
      started_at,
      finished_at,
      result,
      received_at
    FROM cellguard.health_reports
    ${where}
    ORDER BY started_at DESC, report_hash
    OFFSET $${params.length - 1}
    LIMIT $${params.length}
  `, params);

  const total = countResult.rows[0].total;

  return {
    total,
    has_more: offset + queryResult.rows.length < total,
    items: queryResult.rows
  };
}

// 1. 장비별 자가진단 이력 조회
async function getDeviceHealthReports(
  deviceId, options = {}
) {
  const deviceResult = await db.query(`
    SELECT device_id
    FROM cellguard.devices
    WHERE device_id = $1
  `, [deviceId]);

  if (!deviceResult.rows.length) {
    return null;
  }

  return getHealthReports({
    ...options,
    deviceId
  });
}

// 2. 자가진단 상세 조회
async function getHealthReportByHash(reportHash) {
  const result = await db.query(`
    SELECT
      report_hash,
      device_id,
      run_id,
      started_at,
      finished_at,
      result,
      payload,
      received_at
    FROM cellguard.health_reports
    WHERE report_hash = $1
  `, [reportHash]);

  return result.rows[0] ?? null;
}

// 3. 실험별 자가진단 이력 조회
async function getRunHealthReports(
  runId, options = {}
) {
  const runResult = await db.query(`
    SELECT run_id
    FROM cellguard.runs
    WHERE run_id = $1
  `, [runId]);

  if (!runResult.rows.length) {
    return null;
  }

  return getHealthReports({
    ...options,
    runId
  });
}

module.exports = {
  getDeviceHealthReports,
  getHealthReportByHash,
  getRunHealthReports
};
