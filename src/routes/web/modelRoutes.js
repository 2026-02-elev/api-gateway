// 웹 대시보드용 AI 모델 정보 조회 API

const express = require('express');

const {
  getModels,
  getLatestModel,
  getModelByVersion
} = require('../../db/web/modelRepository');

const router = express.Router();

const MODEL_NAMES = [
  'residual',
  'fault_classifier',
  'load_classifier'
];

const VERSION =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: {
      code,
      message,
      detail: {}
    }
  });
}

// 모델 목록 조회 조건 검증
function parseOptions(query) {
  const {
    model_name,
    offset = '0',
    limit = '100'
  } = query;

  if (
    (model_name !== undefined &&
      !MODEL_NAMES.includes(model_name)) ||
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
    modelName: model_name,
    offset: Number(offset),
    limit: Number(limit)
  };
}

// 1. 등록된 모델 목록 조회
router.get('/models', async (req, res) => {
  const options = parseOptions(req.query);

  if (!options) {
    return sendError(
      res, 400,
      'VALIDATION_ERROR',
      '모델 조회 조건이 올바르지 않습니다.'
    );
  }

  try {
    const result = await getModels(options);

    return res.json(result);

  } catch (error) {
    console.error('[Web 모델 목록 조회 실패]', error);

    return sendError(
      res, 503,
      'UPSTREAM_UNAVAILABLE',
      '모델 목록 조회에 실패했습니다.'
    );
  }
});

// 2. 최신 등록 모델 조회
router.get('/models/latest', async (req, res) => {
  const { model_name } = req.query;

  if (
    model_name !== undefined &&
    !MODEL_NAMES.includes(model_name)
  ) {
    return sendError(
      res, 400,
      'VALIDATION_ERROR',
      '모델 이름이 올바르지 않습니다.'
    );
  }

  try {
    const result = await getLatestModel(model_name);

    if (!result) {
      return sendError(
        res, 404,
        'NOT_FOUND',
        '등록된 모델이 없습니다.'
      );
    }

    return res.json(result);

  } catch (error) {
    console.error('[Web 최신 모델 조회 실패]', error);

    return sendError(
      res, 503,
      'UPSTREAM_UNAVAILABLE',
      '최신 모델 조회에 실패했습니다.'
    );
  }
});

// 3. 모델 상세 조회
router.get('/models/:model_version',
  async (req, res) => {
    const { model_version } = req.params;

    if (!VERSION.test(model_version)) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '모델 버전 형식이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getModelByVersion(
        model_version
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 모델입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error('[Web 모델 상세 조회 실패]', error);

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '모델 상세 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
