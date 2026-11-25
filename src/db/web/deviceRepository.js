
// 웹 대시보드용 장비 정보 및 상태 조회 Repository

const db = require('../postgres');

const ONLINE_THRESHOLD = Number(
  process.env.DEVICE_ONLINE_THRESHOLD_S || 10
);

// 장비 공통 조회 필드
const DEVICE_FIELDS = `
  d.device_id,
  d.hardware_revision,
  d.firmware_version,
  d.last_seen_at,
  d.metadata,
  COALESCE(
    d.last_seen_at >= NOW() - ($1::integer * INTERVAL '1 second'),
    false
  ) AS online,
  (
    SELECT CASE
      WHEN o.status = 'rolled_back'
        THEN o.previous_version
      ELSE o.model_version
    END
    FROM cellguard.ota_deployments o
    WHERE o.device_id = d.device_id
      AND o.status IN ('success', 'rolled_back')
    ORDER BY o.deployed_at DESC, o.deployment_id DESC
    LIMIT 1
  ) AS active_model_version
`;

// 1. 전체 장비 목록 조회
async function getDevices({
  onlineOnly = false,
  offset = 0,
  limit = 100
} = {}) {
  const where = `
    WHERE (
      NOT $2::boolean
      OR d.last_seen_at >=
        NOW() - ($1::integer * INTERVAL '1 second')
    )
  `;

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.devices d
    ${where}
  `, [ONLINE_THRESHOLD, onlineOnly]);

  const result = await db.query(`
    SELECT ${DEVICE_FIELDS}
    FROM cellguard.devices d
    ${where}
    ORDER BY d.created_at DESC, d.device_id
    OFFSET $3 LIMIT $4
  `, [ONLINE_THRESHOLD, onlineOnly, offset, limit]);

  const total = countResult.rows[0].total;

  return {
    total,
    has_more: offset + result.rows.length < total,
    items: result.rows
  };
}

// 2. 장비 상세 정보 조회
async function getDeviceById(deviceId) {
  const result = await db.query(`
    SELECT
      ${DEVICE_FIELDS},
      d.created_at
    FROM cellguard.devices d
    WHERE d.device_id = $2
  `, [ONLINE_THRESHOLD, deviceId]);

  return result.rows[0] ?? null;
}

// 3. 장비별 실험 목록 조회
async function getDeviceRuns(deviceId, {
  status,
  from,
  to,
  sourceGroup,
  offset = 0,
  limit = 100
} = {}) {
  const conditions = ['device_id = $1'];
  const params = [deviceId];

  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  if (from) {
    params.push(from);
    conditions.push(
      `created_at >= $${params.length}::timestamptz`
    );
  }

  if (to) {
    params.push(to);
    conditions.push(
      `created_at <= $${params.length}::timestamptz`
    );
  }

  if (sourceGroup) {
    params.push(sourceGroup);
    conditions.push(
      `source_group = $${params.length}`
    );
  }

  const where = conditions.join(' AND ');

  const countResult = await db.query(`
    SELECT COUNT(*)::integer AS total
    FROM cellguard.runs
    WHERE ${where}
  `, params);

  params.push(offset, limit);

  const result = await db.query(`
    SELECT
      run_id,
      device_id,
      pack_id,
      scenario_id,
      source_group,
      status,
      first_sample_at,
      last_sample_at,
      created_at,
      metadata
    FROM cellguard.runs
    WHERE ${where}
    ORDER BY created_at DESC, run_id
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

// 4. 장비 연결 및 상태 조회
async function getDeviceHealth(deviceId) {
  const result = await db.query(`
    SELECT
      d.device_id,
      d.last_seen_at,

      EXTRACT(
        EPOCH FROM (NOW() - d.last_seen_at)
      )::double precision AS seconds_since_last_seen,

      COALESCE(
        d.last_seen_at >=
          NOW() - ($1::integer * INTERVAL '1 second'),
        false
      ) AS online,

      (
        SELECT jsonb_build_object(
          'report_hash', h.report_hash,
          'result', h.result,
          'started_at', h.started_at,
          'finished_at', h.finished_at
        )
        FROM cellguard.health_reports h
        WHERE h.device_id = d.device_id
        ORDER BY h.started_at DESC, h.report_hash
        LIMIT 1
      ) AS latest_health_report,

      (
        SELECT jsonb_build_object(
          'deployment_id', o.deployment_id,
          'model_version', o.model_version,
          'status', o.status,
          'deployed_at', o.deployed_at
        )
        FROM cellguard.ota_deployments o
        WHERE o.device_id = d.device_id
        ORDER BY o.deployed_at DESC, o.deployment_id DESC
        LIMIT 1
      ) AS latest_deployment

    FROM cellguard.devices d
    WHERE d.device_id = $2
  `, [ONLINE_THRESHOLD, deviceId]);

  return result.rows[0] ?? null;
}

module.exports = {
  getDevices,
  getDeviceById,
  getDeviceRuns,
  getDeviceHealth
};
