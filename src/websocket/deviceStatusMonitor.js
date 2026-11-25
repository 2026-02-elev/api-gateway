// 장비 연결 상태 모니터링

const db = require('../db/postgres');
const { broadcast } = require('./wsServer');

const ONLINE_THRESHOLD = Number(
  process.env.DEVICE_ONLINE_THRESHOLD_S || 10
);

const CHECK_INTERVAL = 1000;

// 장비별 이전 연결 상태
const previousStatus = new Map();

let timer = null;
let checking = false;

// 장비 연결 상태 확인
async function checkDeviceStatus() {
  // 이전 DB 조회가 진행 중이면 건너뜀
  if (checking) {
    return;
  }

  checking = true;

  try {
    const result = await db.query(`
      SELECT
        device_id,
        last_seen_at,
        COALESCE(
          last_seen_at >= NOW() -
          ($1::integer * INTERVAL '1 second'),
          false
        ) AS online
      FROM cellguard.devices
    `, [ONLINE_THRESHOLD]);

    for (const device of result.rows) {
      const previous = previousStatus.get(
        device.device_id
      );

      // 최초 확인 또는 연결 상태 변경 시 전송
      if (
        previous === undefined ||
        previous !== device.online
      ) {
        broadcast('device_status', {
          device_id: device.device_id,
          online: device.online,
          last_seen_at: device.last_seen_at
        });

        console.log(
          '[WS] 장비 상태:',
          device.device_id,
          device.online ? 'ONLINE' : 'OFFLINE'
        );
      }

      previousStatus.set(
        device.device_id,
        device.online
      );
    }

  } catch (error) {
    console.error(
      '[WS] 장비 상태 확인 실패:',
      error.message
    );

  } finally {
    checking = false;
  }
}

// 모니터링 시작
function startDeviceStatusMonitor() {
  if (timer) {
    return;
  }

  checkDeviceStatus();

  timer = setInterval(
    checkDeviceStatus,
    CHECK_INTERVAL
  );

  console.log('[WS] 장비 상태 모니터링 시작');
}

// 모니터링 종료
function stopDeviceStatusMonitor() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }

  previousStatus.clear();
}

module.exports = {
  startDeviceStatusMonitor,
  stopDeviceStatusMonitor
};
