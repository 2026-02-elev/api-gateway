// 대시보드 제어 명령: 시연/충전유지/방전 모드, 충전·방전, 특정 고장 재현, 이력 초기화.
//
//   POST /api/v1/devices/{device_id}/commands      명령을 MQTT cellguard/v1/{device_id}/command 로 보낸다 (202)
//   GET  /api/v1/devices/{device_id}/commands/last 최근 명령 처리 결과(엣지의 COMMAND_ACK)
//
// 하드웨어를 움직이는 명령이라 두 겹으로 막는다 (계약 F).
//  1. 관리자 JWT — src/middleware/auth.js (AUTH_REQUIRED=true 일 때. viewer 역할은 403)
//  2. 환경변수 COMMAND_PIN 과 같은 값을 X-Command-Pin 헤더로 받는다. 대시보드는 PIN 을 번들에 넣지 않고
//     사용자가 입력하게 한다. COMMAND_PIN 이 없으면 명령 API 는 꺼진다 (503).
const crypto = require('node:crypto');
const express = require('express');

const db = require('../../db/postgres');
const { publishCommand } = require('../../mqtt/mqttClient');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const MODES = ['demo', 'hold', 'discharge', 'passive'];
const FAULTS = ['heat', 'leak', 'esr'];
const MIN_TARGET_MV = 150;
const MAX_TARGET_MV = 950;

const MIN_INTERVAL_MS = 1000;          // 같은 장비에 1초 안에 두 번 보내지 않는다
const lastSent = new Map();

const FAIL_WINDOW_MS = 60_000;         // PIN 을 1분에 20번 넘게 틀리면 1분간 막는다
const FAIL_LIMIT = 20;
let failures = [];

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message, detail: {} } });
}

function pinMatches(received) {
  const hash = (value) => crypto.createHash('sha256').update(String(value ?? ''), 'utf8').digest();
  // 해시끼리 비교하므로 길이가 달라도 같은 시간이 걸린다
  return crypto.timingSafeEqual(hash(received), hash(process.env.COMMAND_PIN));
}

function targetOf(body) {
  if (body.target_mv === undefined || body.target_mv === null || body.target_mv === '') {
    return { value: undefined };
  }
  const value = Number(body.target_mv);
  if (!Number.isInteger(value) || value < MIN_TARGET_MV || value > MAX_TARGET_MV) {
    return { error: `target_mv 는 ${MIN_TARGET_MV}~${MAX_TARGET_MV} 사이 정수여야 합니다.` };
  }
  return { value };
}

// 요청 본문 → 엣지로 보낼 명령. 허용 목록 밖의 값은 모두 거부한다.
function buildCommand(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: '본문이 JSON 객체여야 합니다.' };
  }

  const { command } = body;

  if (command === 'mode') {
    if (!MODES.includes(body.mode)) {
      return { error: `mode 는 ${MODES.join(', ')} 중 하나여야 합니다.` };
    }
    const target = targetOf(body);
    if (target.error) return { error: target.error };
    return {
      payload: {
        command: 'mode',
        mode: body.mode,
        ...(target.value !== undefined && { target_mv: target.value })
      }
    };
  }

  if (command === 'charge' || command === 'discharge') {
    const target = targetOf(body);
    if (target.error) return { error: target.error };
    return {
      payload: { command, ...(target.value !== undefined && { target_mv: target.value }) }
    };
  }

  if (command === 'inject') {
    const cell = Number(body.cell);
    if (!FAULTS.includes(body.kind) || ![1, 2, 3, 4].includes(cell)) {
      return { error: `kind 는 ${FAULTS.join(', ')}, cell 은 1~4 여야 합니다.` };
    }
    return {
      payload: {
        command: 'inject',
        kind: body.kind,
        cell,
        ai_cutoff: body.ai_cutoff !== false
      }
    };
  }

  if (command === 'reset_history') {
    return { payload: { command: 'reset_history' } };
  }

  return { error: 'command 는 mode, charge, discharge, inject, reset_history 중 하나여야 합니다.' };
}

router.post('/devices/:device_id/commands', async (req, res) => {
  const { device_id: deviceId } = req.params;

  if (!process.env.COMMAND_PIN) {
    return sendError(res, 503, 'COMMANDS_DISABLED', '명령 API 가 설정되지 않았습니다 (COMMAND_PIN).');
  }

  const now = Date.now();
  failures = failures.filter((t) => now - t < FAIL_WINDOW_MS);
  if (failures.length >= FAIL_LIMIT) {
    return sendError(res, 429, 'TOO_MANY_ATTEMPTS', '잠시 후 다시 시도하세요.');
  }

  if (!pinMatches(req.get('X-Command-Pin'))) {
    failures.push(now);
    return sendError(res, 401, 'UNAUTHORIZED', 'PIN 이 올바르지 않습니다.');
  }

  if (!ID.test(deviceId)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'device_id 형식이 올바르지 않습니다.');
  }

  const { payload, error } = buildCommand(req.body);
  if (error) {
    return sendError(res, 400, 'VALIDATION_ERROR', error);
  }

  if (now - (lastSent.get(deviceId) ?? 0) < MIN_INTERVAL_MS) {
    return sendError(res, 429, 'TOO_FAST', '명령을 너무 빨리 보내고 있습니다.');
  }

  try {
    const known = await db.query('SELECT 1 FROM cellguard.devices WHERE device_id = $1', [deviceId]);
    if (!known.rows.length) {
      return sendError(res, 404, 'NOT_FOUND', `device_id '${deviceId}' 을(를) 찾을 수 없습니다.`);
    }

    lastSent.set(deviceId, now);
    await publishCommand(deviceId, payload);
    console.log(`[Command] ${deviceId} <- ${JSON.stringify(payload)}`);

    return res.status(202).json({
      accepted: true,
      device_id: deviceId,
      command: payload,
      sent_at: new Date(now).toISOString()
    });
  } catch (err) {
    console.error('[Command] 전송 실패:', err.message);
    return sendError(res, 503, 'MQTT_UNAVAILABLE', err.message);
  }
});

// 엣지가 명령을 처리하고 올리는 COMMAND_ACK 진단의 최근 것들 (최근 30분)
router.get('/devices/:device_id/commands/last', async (req, res) => {
  const { device_id: deviceId } = req.params;

  if (!ID.test(deviceId)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'device_id 형식이 올바르지 않습니다.');
  }

  try {
    const result = await db.query(`
      SELECT received_at, payload
      FROM cellguard.diagnostic_records
      WHERE device_id = $1
        AND received_at > now() - interval '30 minutes'
        AND kind = 'COMMAND_ACK'
      ORDER BY received_at DESC
      LIMIT 5
    `, [deviceId]);

    return res.json({
      device_id: deviceId,
      items: result.rows.map((row) => ({
        received_at: row.received_at,
        ok: row.payload?.details?.ok ?? null,
        command: row.payload?.details?.command ?? null,
        message: row.payload?.message ?? null
      }))
    });
  } catch (err) {
    console.error('[Command] 결과 조회 실패:', err.message);
    return sendError(res, 500, 'INTERNAL_ERROR', '서버 오류');
  }
});

module.exports = router;
