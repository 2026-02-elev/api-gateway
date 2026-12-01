// 장비(devices) 등록·갱신 — 텔레메트리·이벤트·AI 판정·OTA 보고를 저장하기 전에 부른다 (FK 오류 방지).
//
//  - firmware_version / hardware_revision 은 메시지에 있을 때만 바꾼다 (없으면 기존 값 유지).
//  - touchLastSeen: 장비가 지금 살아 있다는 신호인 메시지(텔레메트리·이벤트)만 last_seen_at 을 갱신한다.
const db = require('./postgres');

function versionText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text.slice(0, 128) : null;
}

// 메시지에서 펌웨어·하드웨어 정보를 꺼낸다 (최상위 또는 details 안)
function deviceInfoOf(data) {
  return {
    firmwareVersion: versionText(data?.firmware_version ?? data?.details?.firmware_version),
    hardwareRevision: versionText(data?.hardware_revision ?? data?.details?.hardware_revision),
  };
}

async function upsertDevice(deviceId, data = {}, { touchLastSeen = true, client = db } = {}) {
  const { firmwareVersion, hardwareRevision } = deviceInfoOf(data);

  await client.query(`
    INSERT INTO cellguard.devices (device_id, firmware_version, hardware_revision, last_seen_at)
    VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() END)
    ON CONFLICT (device_id) DO UPDATE SET
      firmware_version = COALESCE(EXCLUDED.firmware_version, cellguard.devices.firmware_version),
      hardware_revision = COALESCE(EXCLUDED.hardware_revision, cellguard.devices.hardware_revision),
      last_seen_at = CASE WHEN $4::boolean THEN now() ELSE cellguard.devices.last_seen_at END
  `, [deviceId, firmwareVersion, hardwareRevision, touchLastSeen]);
}

module.exports = { upsertDevice, deviceInfoOf };
