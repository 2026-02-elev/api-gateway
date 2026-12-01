// MLOps 서버 프록시 (계약 G) — 대시보드가 MLOps 기능(모니터링·학습 상태 등)을 게이트웨이 하나로 부르게 한다.
//
//   GET|POST /api/v1/mlops/<path>  →  ${MLOPS_URL}/<path>
//
//  - 관리자 JWT 필수 (MLOps 서버에는 자체 인증이 없다. src/middleware/auth.js 에서 항상 검사)
//  - 클라이언트의 Authorization·쿠키 등은 MLOps 로 넘기지 않는다. Accept / Content-Type 만 전달.
//  - 요청 본문은 JSON 만. 응답은 상태 코드와 본문을 그대로 돌려준다 (최대 MAX_RESPONSE_BYTES).
//  - MLOPS_URL 이 없으면 503, 시간 초과 504, 연결 실패 502.
const express = require('express');

const router = express.Router();

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const PASS_RESPONSE_HEADERS = ['content-type', 'cache-control', 'content-disposition'];

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message, detail: {} } });
}

function timeoutMs() {
  const value = Number(process.env.MLOPS_PROXY_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

// MLOPS_URL 아래 경로만 만든다 (../ 등으로 밖으로 나가지 못하게)
function buildTargetUrl(baseUrl, subPath, search) {
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const relative = subPath.replace(/^\/+/, '');
  if (relative.split('/').some((part) => part === '..' || part === '.')) return null;
  if (/[\\]|%2e|%2f|%5c/i.test(relative)) return null;

  const target = new URL(relative, base);
  if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname)) return null;
  target.search = search || '';
  return target;
}

router.use('/mlops', async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.set('Allow', 'GET, POST');
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'GET, POST 만 지원합니다.');
  }

  const baseUrl = process.env.MLOPS_URL;
  if (!baseUrl) {
    return sendError(res, 503, 'MLOPS_NOT_CONFIGURED', 'MLOps 서버 주소(MLOPS_URL)가 설정되지 않았습니다.');
  }

  const queryIndex = req.originalUrl.indexOf('?');
  const search = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
  let target;
  try {
    target = buildTargetUrl(baseUrl, req.path, search);
  } catch {
    target = null;
  }
  if (!target) {
    return sendError(res, 400, 'VALIDATION_ERROR', '경로가 올바르지 않습니다.');
  }

  const headers = { Accept: req.get('Accept') || 'application/json' };
  let body;
  if (req.method === 'POST') {
    const hasBody = Number(req.get('Content-Length') || 0) > 0 || req.body !== undefined;
    if (hasBody && !req.is('application/json')) {
      return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', '요청 본문은 application/json 만 지원합니다.');
    }
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.body ?? {});
  }

  let response;
  try {
    response = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs()),
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      console.error(`[MLOps 프록시] 시간 초과 ${req.method} ${target.pathname}`);
      return sendError(res, 504, 'UPSTREAM_TIMEOUT', 'MLOps 서버 응답이 늦습니다.');
    }
    console.error(`[MLOps 프록시] 연결 실패 ${req.method} ${target.pathname}: ${error.message}`);
    return sendError(res, 502, 'UPSTREAM_UNAVAILABLE', 'MLOps 서버에 연결하지 못했습니다.');
  }

  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_RESPONSE_BYTES) {
    return sendError(res, 502, 'UPSTREAM_TOO_LARGE', 'MLOps 응답이 너무 큽니다.');
  }

  let buffer;
  try {
    buffer = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    console.error(`[MLOps 프록시] 응답 읽기 실패: ${error.message}`);
    return sendError(res, 502, 'UPSTREAM_UNAVAILABLE', 'MLOps 응답을 읽지 못했습니다.');
  }
  if (buffer.length > MAX_RESPONSE_BYTES) {
    return sendError(res, 502, 'UPSTREAM_TOO_LARGE', 'MLOps 응답이 너무 큽니다.');
  }

  for (const name of PASS_RESPONSE_HEADERS) {
    const value = response.headers.get(name);
    if (value) res.set(name, value);
  }
  return res.status(response.status).send(buffer);
});

module.exports = { router, buildTargetUrl };
