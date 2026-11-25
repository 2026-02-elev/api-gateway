// 웹 대시보드용 OTA 배포 정보 조회 Repository

const db = require('../postgres');

// 공통 OTA 배포 이력 조회
async function getDeployments({
  deviceId,
  modelName,
  modelVersion,
  status,
  from,
  to,
  includePayload = false,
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

  addCondition('o.device_id', '=', deviceId);
  addCondition('m.model_name', '=', modelName);
  addCondition('o.model_version', '=', modelVersion);
  addCondition('o.status', '=', status);
  addCondition('o.deployed_at', '>=', from);
  addCondition('o.deployed_at', '<=', to);

  const where = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.ota_deployments o
    JOIN cellguard.models m
      ON o.model_version = m.model_version
    ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT
      o.deployment_id,
      o.device_id,
      m.model_name,
      o.model_version,
      o.previous_version,
      o.status,
      o.deployed_at,
      o.error_message,
      o.received_at
      ${includePayload ? ', o.payload' : ''}
    FROM cellguard.ota_deployments o
    JOIN cellguard.models m
      ON o.model_version = m.model_version
    ${where}
    ORDER BY
      o.deployed_at DESC,
      o.deployment_id DESC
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

// 장비별 OTA 배포 이력 조회
async function getDeviceDeployments(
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

  return getDeployments({
    ...options,
    deviceId
  });
}

module.exports = {
  getDeployments,
  getDeviceDeployments
};
