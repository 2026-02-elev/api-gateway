// 웹 대시보드용 OTA 배포 정보 조회 API


const express = require('express');

const {
  getDeployments,
  getDeviceDeployments
} = require('../../db/web/otaRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const VERSION =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const MODEL_NAMES = [
  'residual',
  'fault_classifier',
  'load_classifier'
];

const STATUSES = [
  'success',
  'failed',
  'rolled_back'
];

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: {
      code,
      message,
      detail: {}
    }
  });
}

// 시간 형식 검증
function isIso(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/
      .test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

// 조회 파라미터 검증
function parseOptions(query) {
  const {
    device_id,
    model_name,
    model_version,
    status,
    from,
    to,
    include_payload = 'false',
    offset = '0',
    limit = '100'
  } = query;

  if (
    (device_id !== undefined &&
      (typeof device_id !== 'string' ||
        !ID.test(device_id))) ||

    (model_name !== undefined &&
      !MODEL_NAMES.includes(model_name)) ||

    (model_version !== undefined &&
      (typeof model_version !== 'string' ||
        !VERSION.test(model_version))) ||

    (status !== undefined &&
      !STATUSES.includes(status)) ||

    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||

    (from && to &&
      Date.parse(from) > Date.parse(to)) ||

    !['true', 'false'].includes(include_payload) ||

    typeof offset !== 'string' ||
    typeof limit !== 'string' ||
    !/^\d+$/.test(offset) ||
    !/^\d+$/.test(limit) ||
    !Number.isSafeInteger(Number(offset)) ||
    Number(offset) < 0 ||
    Number(limit) < 1 ||
    Number(limit) > 1000
  ) {
    return null;
  }

  return {
    deviceId: device_id,
    modelName: model_name,
    modelVersion: model_version,
    status,
    from,
    to,
    includePayload: include_payload === 'true',
    offset: Number(offset),
    limit: Number(limit)
  };
}

// 1. 장비별 OTA 배포 이력 조회
router.get('/devices/:device_id/ota/deployments',
  async (req, res) => {
    const { device_id } = req.params;
    const options = parseOptions(req.query);

    if (
      !ID.test(device_id) ||
      !options ||
      (options.deviceId !== undefined &&
        options.deviceId !== device_id)
    ) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'OTA 배포 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDeviceDeployments(
        device_id,
        options
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 장비입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 장비별 OTA 배포 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '장비별 OTA 배포 조회에 실패했습니다.'
      );
    }
  }
);

// 2. 전체 OTA 배포 이력 조회
router.get('/ota/deployments',
  async (req, res) => {
    const options = parseOptions(req.query);

    if (!options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'OTA 배포 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDeployments(options);

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 전체 OTA 배포 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        'OTA 배포 이력 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
