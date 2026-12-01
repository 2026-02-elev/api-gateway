// 관리자 로그인 (계약 F, 명세 2.1·6.1)
//
//   POST /api/v1/auth/login   {username, password} → {access_token, token_type, expires_in, user}
//   GET  /api/v1/auth/me      현재 토큰의 사용자 (관리자 JWT 필요)
//   POST /api/v1/auth/logout  서버는 상태를 갖지 않으므로 204 만 돌려준다 (클라이언트가 토큰을 버린다)
//
// 로그인 실패 제한: 같은 IP+사용자 이름 15분에 5번, 같은 IP 15분에 30번 → 429 (Retry-After)
const express = require('express');

const { sign } = require('../auth/jwt');
const { verifyPassword, verifyDummy } = require('../auth/password');
const { FailureLimiter } = require('../auth/rateLimiter');
const adminUsers = require('../db/adminUserRepository');

const router = express.Router();

const USERNAME = /^[A-Za-z0-9_.@-]{1,64}$/;
const MAX_PASSWORD_LENGTH = 256;
const DEFAULT_TTL_S = 12 * 60 * 60;

const WINDOW_MS = 15 * 60 * 1000;
const perUser = new FailureLimiter({ limit: 5, windowMs: WINDOW_MS });
const perIp = new FailureLimiter({ limit: 30, windowMs: WINDOW_MS });

function sendError(res, status, code, message, detail = {}) {
  return res.status(status).json({ error: { code, message, detail } });
}

function tokenTtlS() {
  const value = Number(process.env.JWT_TTL_S);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_TTL_S;
}

router.post('/auth/login', async (req, res) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('[Auth] JWT_SECRET 이 없어 로그인할 수 없습니다.');
    return sendError(res, 503, 'AUTH_NOT_CONFIGURED', '인증 설정이 완료되지 않았습니다.');
  }

  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || !USERNAME.test(username)
      || typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'username 과 password 가 필요합니다.');
  }

  const ip = req.ip || 'unknown';
  const userKey = `${ip}|${username.toLowerCase()}`;
  const retryAfter = Math.max(perUser.blockedFor(userKey), perIp.blockedFor(ip));
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    return sendError(res, 429, 'TOO_MANY_ATTEMPTS', '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.', {
      retry_after_s: retryAfter,
    });
  }

  try {
    const user = await adminUsers.findByUsername(username);
    const ok = user
      ? await verifyPassword(password, user.password_hash)
      : await verifyDummy(password);

    if (!ok) {
      perUser.fail(userKey);
      perIp.fail(ip);
      console.warn(`[Auth] 로그인 실패 ip=${ip}`);
      return sendError(res, 401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 올바르지 않습니다.');
    }

    perUser.reset(userKey);
    await adminUsers.recordLogin(user.id).catch((error) => {
      console.error('[Auth] last_login_at 갱신 실패:', error.message);
    });

    const expiresIn = tokenTtlS();
    const accessToken = sign({ sub: user.username, role: user.role }, secret, { expiresInS: expiresIn });
    console.log(`[Auth] 로그인 user=${user.username}`);

    return res.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: expiresIn,
      user: { username: user.username, role: user.role },
    });
  } catch (error) {
    console.error('[Auth] 로그인 처리 실패:', error.message);
    return sendError(res, 500, 'INTERNAL_ERROR', '로그인 처리 중 오류가 발생했습니다.');
  }
});

// authGate 가 관리자 JWT 를 확인한 뒤 들어온다 (req.auth)
router.get('/auth/me', async (req, res) => {
  if (req.auth?.kind !== 'admin') {
    return sendError(res, 401, 'UNAUTHORIZED', '관리자 로그인이 필요합니다.');
  }
  try {
    // 계정이 지워졌거나 역할이 바뀐 경우를 반영한다
    const user = await adminUsers.findByUsername(req.auth.username);
    if (!user) return sendError(res, 401, 'UNAUTHORIZED', '계정이 없습니다. 다시 로그인하세요.');
    return res.json({
      user: { username: user.username, role: user.role, last_login_at: user.last_login_at },
      expires_at: new Date(req.auth.exp * 1000).toISOString(),
    });
  } catch (error) {
    console.error('[Auth] /auth/me 실패:', error.message);
    return sendError(res, 500, 'INTERNAL_ERROR', '사용자 정보를 읽지 못했습니다.');
  }
});

router.post('/auth/logout', (req, res) => res.status(204).end());

module.exports = router;
