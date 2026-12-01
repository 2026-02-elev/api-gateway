// 팩 보정값 API (계약 A)
//
//   PUT /api/v1/packs/{pack_id}/calibration  MLOps 토큰. 본문 = MLOps 보정 JSON 그대로 (객체)
//   GET /api/v1/packs/{pack_id}/calibration  엣지 토큰·MLOps 토큰·관리자 JWT. 저장된 JSON 그대로, 없으면 404
//
// computed_at(구한 시각) = 본문의 computed_at → created_at → 받은 시각 순서로 정한다.
const express = require('express');

const { savePackCalibration, getPackCalibration } = require('../db/packCalibrationRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const MAX_BODY_BYTES = 256 * 1024;

function sendError(res, status, code, message, detail = {}) {
  return res.status(status).json({ error: { code, message, detail } });
}

function computedAtOf(body) {
  for (const value of [body.computed_at, body.created_at]) {
    if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
      return new Date(value).toISOString();
    }
  }
  return new Date().toISOString();
}

router.param('pack_id', (req, res, next, packId) => {
  if (!ID.test(packId)) {
    return sendError(res, 400, 'VALIDATION_ERROR', '팩 ID 형식이 올바르지 않습니다.');
  }
  return next();
});

router.put('/packs/:pack_id/calibration', async (req, res) => {
  const body = req.body;
  const { pack_id: packId } = req.params;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return sendError(res, 400, 'VALIDATION_ERROR', '본문이 JSON 객체여야 합니다.');
  }
  if (body.pack_id !== undefined && body.pack_id !== packId) {
    return sendError(res, 400, 'VALIDATION_ERROR', '본문의 pack_id 가 경로와 다릅니다.');
  }
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) {
    return sendError(res, 413, 'PAYLOAD_TOO_LARGE', '보정값이 너무 큽니다.');
  }

  const calibration = { ...body, pack_id: packId };

  try {
    const { latest, updated } = await savePackCalibration(packId, calibration, computedAtOf(body));
    console.log(`[Pack] 보정값 저장 pack=${packId} 최신반영=${updated}`);
    return res.status(200).json({
      pack_id: packId,
      updated,
      computed_at: latest.computed_at,
      updated_at: latest.updated_at,
    });
  } catch (error) {
    console.error('[Pack 보정값 저장 실패]', error.message);
    return sendError(res, 503, 'UPSTREAM_UNAVAILABLE', '보정값 저장에 실패했습니다.');
  }
});

router.get('/packs/:pack_id/calibration', async (req, res) => {
  try {
    const row = await getPackCalibration(req.params.pack_id);
    if (!row) {
      return sendError(res, 404, 'NOT_FOUND', '이 팩의 보정값이 없습니다.');
    }
    res.set('Last-Modified', new Date(row.updated_at).toUTCString());
    return res.json(row.calibration);
  } catch (error) {
    console.error('[Pack 보정값 조회 실패]', error.message);
    return sendError(res, 503, 'UPSTREAM_UNAVAILABLE', '보정값 조회에 실패했습니다.');
  }
});

module.exports = router;
