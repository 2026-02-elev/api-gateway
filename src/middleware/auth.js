// /api/v1 아래 모든 요청의 인증 (계약 F, 명세 2.1·6.1)
//
// 누가 무엇을 부를 수 있는지는 아래 POLICIES 표 한 곳에서 정한다. 위에서부터 처음 맞는 규칙을 쓴다.
//   admin : 관리자 JWT (POST /auth/login 으로 받은 HS256 토큰, 비밀값 JWT_SECRET)
//   mlops : MLOPS_API_TOKEN (MLOps 서버)
//   edge  : EDGE_API_TOKEN  (Pi 엣지)
//
// AUTH_REQUIRED (기본 true)
//   - true : 모든 규칙을 적용한다.
//   - false: always 표시가 있는 규칙(서비스 토큰 쓰기 API, MLOps 프록시, /auth/me 등)만 적용하고
//            나머지(대시보드 읽기·명령 API)는 토큰 없이 통과시킨다. 관리자 계정을 만들기 전 단계적 적용용.
//
// 응답
//   401 토큰 없음/틀림/만료, 403 토큰은 맞지만 권한 없음 (viewer 의 쓰기, 엣지 토큰으로 대시보드 API 등),
//   503 이 API 에 필요한 인증 수단이 설정되지 않음 (예: JWT_SECRET 없이 관리자 API).
const crypto = require('node:crypto');
const { verify } = require('../auth/jwt');

const ANY = '*';
const POLICIES = [
  // 공개
  { method: 'POST', path: /^\/auth\/login\/?$/, public: true },
  { method: 'POST', path: /^\/auth\/logout\/?$/, public: true },
  { method: 'GET', path: /^\/health\/?$/, public: true },

  { method: 'GET', path: /^\/auth\/me\/?$/, roles: ['admin'], always: true },

  // 서비스 → 게이트웨이 쓰기 (AUTH_REQUIRED 와 상관없이 항상)
  { method: 'POST', path: /^\/models\/?$/, roles: ['mlops'], always: true },
  { method: 'POST', path: /^\/ai\/results\/?$/, roles: ['mlops'], always: true },
  { method: 'PUT', path: /^\/ota\/targets\/[^/]+\/?$/, roles: ['mlops'], always: true },
  { method: 'PUT', path: /^\/packs\/[^/]+\/calibration\/?$/, roles: ['mlops'], always: true },
  { method: 'POST', path: /^\/ota\/deployments\/?$/, roles: ['edge'], always: true },

  // 재학습용 원본 데이터 (항상)
  { method: 'GET', path: /^\/datasets\/export\/?$/, roles: ['mlops', 'admin'], always: true },
  { method: 'GET', path: /^\/telemetry\/?$/, roles: ['mlops', 'admin'], always: true },

  // 엣지도 읽는 API
  { method: 'GET', path: /^\/packs\/[^/]+\/calibration\/?$/, roles: ['admin', 'mlops', 'edge'] },
  { method: 'GET', path: /^\/ota\//, roles: ['admin', 'mlops', 'edge'] },

  // MLOps 프록시: 읽기(GET)는 다른 대시보드 API 와 같이 AUTH_REQUIRED 를 따른다 (대시보드 모델·MLOps 화면).
  // 쓰기(학습·승격 등)는 MLOps 서버에 자체 인증이 없으므로 항상 관리자만.
  { method: 'GET', path: /^\/mlops(\/|$)/, roles: ['admin'] },
  { method: ANY, path: /^\/mlops(\/|$)/, roles: ['admin'], always: true },

  // 나머지: 읽기는 관리자·MLOps, 쓰기(제어 명령 등)는 관리자
  { method: 'GET', path: /.*/, roles: ['admin', 'mlops'] },
  { method: ANY, path: /.*/, roles: ['admin'] },
];

const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);

function authConfig(env = process.env) {
  return {
    required: !FALSE_VALUES.has(String(env.AUTH_REQUIRED ?? 'true').trim().toLowerCase()),
    jwtSecret: env.JWT_SECRET || null,
    mlopsToken: env.MLOPS_API_TOKEN || null,
    edgeToken: env.EDGE_API_TOKEN || null,
  };
}

function isReadMethod(method) {
  return method === 'GET' || method === 'HEAD';
}

function findPolicy(method, path) {
  const m = method === 'HEAD' ? 'GET' : method;
  return POLICIES.find((policy) => (policy.method === ANY || policy.method === m) && policy.path.test(path));
}

function bearerToken(req) {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.get('Authorization') || '');
  return match ? match[1] : null;
}

// 길이가 달라도 같은 시간이 걸리도록 해시끼리 비교
function safeEqual(a, b) {
  const hash = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

// 토큰 → 주체. 알 수 없으면 { error }.
function identify(token, config = authConfig()) {
  if (!token) return null;
  if (config.mlopsToken && safeEqual(token, config.mlopsToken)) return { kind: 'mlops' };
  if (config.edgeToken && safeEqual(token, config.edgeToken)) return { kind: 'edge' };

  if (config.jwtSecret && token.split('.').length === 3) {
    try {
      const payload = verify(token, config.jwtSecret);
      if (typeof payload.sub !== 'string' || !['admin', 'viewer'].includes(payload.role)) {
        return { error: 'TOKEN_INVALID' };
      }
      return { kind: 'admin', username: payload.sub, role: payload.role, exp: payload.exp };
    } catch (error) {
      return { error: error.code === 'TOKEN_EXPIRED' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID' };
    }
  }
  return { error: 'TOKEN_INVALID' };
}

function permits(policy, principal, method) {
  if (!principal || principal.error) return false;
  if (!policy.roles.includes(principal.kind)) return false;
  // viewer 는 읽기만
  if (principal.kind === 'admin' && principal.role !== 'admin' && !isReadMethod(method)) return false;
  return true;
}

function mechanismConfigured(policy, config) {
  return policy.roles.some((role) => (
    (role === 'admin' && config.jwtSecret)
    || (role === 'mlops' && config.mlopsToken)
    || (role === 'edge' && config.edgeToken)
  ));
}

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message, detail: {} } });
}

function authGate(req, res, next) {
  const policy = findPolicy(req.method, req.path);
  if (!policy || policy.public) return next();

  const config = authConfig();
  const token = bearerToken(req);
  const principal = identify(token, config);
  if (principal && !principal.error) req.auth = principal;

  if (!policy.always && !config.required) return next();

  if (permits(policy, principal, req.method)) return next();

  if (principal && !principal.error) {
    return sendError(res, 403, 'FORBIDDEN', '이 API 를 호출할 권한이 없습니다.');
  }

  if (!mechanismConfigured(policy, config)) {
    console.error(`[Auth] ${req.method} ${req.path}: 필요한 인증 수단(${policy.roles.join('/')})이 설정되지 않았습니다.`);
    return sendError(res, 503, 'AUTH_NOT_CONFIGURED', '인증 설정이 완료되지 않았습니다.');
  }

  res.set('WWW-Authenticate', 'Bearer');
  if (principal?.error === 'TOKEN_EXPIRED') {
    return sendError(res, 401, 'TOKEN_EXPIRED', '로그인이 만료되었습니다. 다시 로그인하세요.');
  }
  return sendError(res, 401, 'UNAUTHORIZED', token ? '유효하지 않은 토큰입니다.' : 'Bearer 토큰이 필요합니다.');
}

// WebSocket 용: 관리자 JWT 만 받는다.
function authenticateAdminToken(token, config = authConfig()) {
  const principal = identify(token, config);
  return principal && principal.kind === 'admin' ? principal : null;
}

module.exports = {
  POLICIES,
  authConfig,
  authGate,
  authenticateAdminToken,
  bearerToken,
  findPolicy,
  identify,
  safeEqual,
};
