
// 웹 대시보드용 장비 조회 REST API

const express = require('express');

const {
  getDevices,
  getDeviceById,
  getDeviceRuns,
  getDeviceHealth
} = require('../../db/web/deviceRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const RUN_STATUS = [
  'OPEN',
  'FINISHED',
  'ABORTED'
];

const SOURCE_GROUP = [
  'synthetic',
  'measured',
  'mixed'
];

// 공통 오류 응답
function sendError(res, status, code, message, detail = {}) {
  return res.status(status).json({
    error: {
      code,
      message,
      detail
    }
  });
}

// 페이징 파라미터 검증
function getPagination(query) {
  const rawOffset = query.offset ?? '0';
  const rawLimit = query.limit ?? '100';

  if (
    typeof rawOffset !== 'string' ||
    typeof rawLimit !== 'string' ||
    !/^\d+$/.test(rawOffset) ||
    !/^\d+$/.test(rawLimit)
  ) {
    return null;
  }

  const offset = Number(rawOffset);
  const limit = Number(rawLimit);

  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    return null;
  }

  return { offset, limit };
}

// UTC ISO 8601 시간 형식 검증
function isIso(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

// 1. 전체 장비 목록 조회
// GET /api/v1/devices
router.get('/devices', async (req, res) => {
  const pagination = getPagination(req.query);
  const onlineOnly = req.query.online_only ?? 'false';

  if (
    !pagination ||
    !['true', 'false'].includes(onlineOnly)
  ) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      '장비 조회 조건이 올바르지 않습니다.'
    );
  }

  try {
    const result = await getDevices({
      onlineOnly: onlineOnly === 'true',
      ...pagination
    });

    return res.json(result);

  } catch (error) {
    console.error('[Web 장비 목록 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '장비 목록 조회에 실패했습니다.'
    );
  }
});

// 장비 ID 공통 검증
router.param('device_id', (req, res, next, deviceId) => {
  if (!ID.test(deviceId)) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      '장비 ID 형식이 올바르지 않습니다.',
      { field: 'device_id' }
    );
  }

  next();
});

// 2. 장비 상세 조회
// GET /api/v1/devices/{device_id}
router.get('/devices/:device_id', async (req, res) => {
  const { device_id } = req.params;

  try {
    const result = await getDeviceById(device_id);

    if (!result) {
      return sendError(
        res,
        404,
        'NOT_FOUND',
        '존재하지 않는 장비입니다.'
      );
    }

    return res.json(result);

  } catch (error) {
    console.error('[Web 장비 상세 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '장비 상세 조회에 실패했습니다.'
    );
  }
});

// 3. 장비별 실험 목록 조회
// GET /api/v1/devices/{device_id}/runs
router.get('/devices/:device_id/runs', async (req, res) => {
  const { device_id } = req.params;
  const { status, from, to, source_group } = req.query;

  const pagination = getPagination(req.query);

  if (
    !pagination ||
    (status !== undefined && !RUN_STATUS.includes(status)) ||
    (source_group !== undefined &&
      !SOURCE_GROUP.includes(source_group)) ||
    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||
    (from && to && Date.parse(from) > Date.parse(to))
  ) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      '실험 조회 조건이 올바르지 않습니다.'
    );
  }

  try {
    const device = await getDeviceById(device_id);

    if (!device) {
      return sendError(
        res,
        404,
        'NOT_FOUND',
        '존재하지 않는 장비입니다.'
      );
    }

    const result = await getDeviceRuns(device_id, {
      status,
      from,
      to,
      sourceGroup: source_group,
      ...pagination
    });

    return res.json(result);

  } catch (error) {
    console.error('[Web 장비별 실험 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '장비별 실험 조회에 실패했습니다.'
    );
  }
});

// 4. 장비 연결 및 상태 조회
// GET /api/v1/devices/{device_id}/health
router.get('/devices/:device_id/health', async (req, res) => {
  const { device_id } = req.params;

  try {
    const result = await getDeviceHealth(device_id);

    if (!result) {
      return sendError(
        res,
        404,
        'NOT_FOUND',
        '존재하지 않는 장비입니다.'
      );
    }

    return res.json(result);

  } catch (error) {
    console.error('[Web 장비 상태 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '장비 상태 조회에 실패했습니다.'
    );
  }
});

module.exports = router;
