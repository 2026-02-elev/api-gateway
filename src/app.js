// Express 앱 구성 (부수 효과 없음: DB 연결·MQTT·타이머는 server.js 에서 시작한다)
//
// 테스트나 스크립트에서 require('./src/app').createApp() 으로 라우트만 불러올 수 있다.
require('dotenv').config({ quiet: true });

const express = require('express');

const { authGate, authConfig } = require('./middleware/auth');
const authRoutes = require('./routes/authRoutes');
const aiDataRoutes = require('./routes/aiDataRoutes');
const aiResultRoutes = require('./routes/aiResultRoutes');
const modelRoutes = require('./routes/modelRoutes');
const otaRoutes = require('./routes/otaRoutes');
const packRoutes = require('./routes/packRoutes');
const systemRoutes = require('./routes/systemRoutes');
const { router: mlopsProxyRoutes } = require('./routes/mlopsProxyRoutes');
// 웹 관련 라우트
const deviceRoutes = require('./routes/web/deviceRoutes');
const runRoutes = require('./routes/web/runRoutes');
const telemetryRoutes = require('./routes/web/telemetryRoutes');
const eventRoutes = require('./routes/web/eventRoutes');
const healthRoutes = require('./routes/web/healthRoutes');
const commandRoutes = require('./routes/web/commandRoutes');
const diagnosticRoutes = require('./routes/web/diagnosticRoutes');
const webAiResultRoutes = require('./routes/web/aiResultRoutes');
const aiPredictionRoutes = require('./routes/web/aiPredictionRoutes');
const webModelRoutes = require('./routes/web/modelRoutes');
const webOtaRoutes = require('./routes/web/otaRoutes');

const HEALTH = { status: 'ok', service: 'cellguard-gateway' };

// nginx 뒤에서 실제 클라이언트 IP(req.ip)를 쓰기 위해 (로그인 실패 제한 기준)
function trustProxySetting() {
  const value = process.env.TRUST_PROXY;
  if (value === undefined || value === '') return 'loopback, linklocal, uniquelocal';
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

// 기동 시 인증 설정 점검 (비밀값 자체는 출력하지 않는다)
function warnAuthConfig() {
  const config = authConfig();
  if (!config.jwtSecret) {
    console.warn(config.required
      ? '[Auth] AUTH_REQUIRED=true 인데 JWT_SECRET 이 없습니다. 관리자 API 는 503 을 돌려줍니다.'
      : '[Auth] JWT_SECRET 이 없습니다. 로그인할 수 없습니다 (AUTH_REQUIRED=false 라 대시보드 API 는 열려 있음).');
  } else if (config.jwtSecret.length < 32) {
    console.warn('[Auth] JWT_SECRET 이 32자보다 짧습니다. 충분히 긴 무작위 값을 쓰세요.');
  }
  if (!config.required) {
    console.warn('[Auth] AUTH_REQUIRED=false: 대시보드 읽기·명령 API 가 인증 없이 열려 있습니다.');
  }
  if (!config.mlopsToken) console.warn('[Auth] MLOPS_API_TOKEN 이 없습니다. MLOps 전용 API 는 503 입니다.');
  if (!config.edgeToken) console.warn('[Auth] EDGE_API_TOKEN 이 없습니다. OTA 적용 보고(POST /ota/deployments)는 503 입니다.');
}

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', trustProxySetting());
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (req, res) => res.json(HEALTH));

  // /api/v1 아래 모든 요청은 먼저 인증 정책을 거친다
  app.use('/api/v1', authGate);
  app.get('/api/v1/health', (req, res) => res.json(HEALTH));

  app.use('/api/v1', authRoutes);
  app.use('/api/v1', aiDataRoutes);
  app.use('/api/v1', aiResultRoutes);
  app.use('/api/v1', modelRoutes);
  app.use('/api/v1', otaRoutes);
  app.use('/api/v1', packRoutes);
  app.use('/api/v1', systemRoutes);
  app.use('/api/v1', mlopsProxyRoutes);
  // 웹 관련 라우트 등록
  app.use('/api/v1', deviceRoutes);
  app.use('/api/v1', runRoutes);
  app.use('/api/v1', telemetryRoutes);
  app.use('/api/v1', eventRoutes);
  app.use('/api/v1', healthRoutes);
  app.use('/api/v1', commandRoutes);
  app.use('/api/v1', diagnosticRoutes);
  app.use('/api/v1', webAiResultRoutes);
  app.use('/api/v1', aiPredictionRoutes);
  app.use('/api/v1', webModelRoutes);
  app.use('/api/v1', webOtaRoutes);

  // 잘못된 JSON 본문 등
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
    if (status === 500) console.error('[HTTP] 처리 실패:', error.message);
    res.status(status).json({
      error: {
        code: status === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
        message: status === 500 ? '요청 처리 중 오류가 발생했습니다.' : '요청 형식이 올바르지 않습니다.',
        detail: {},
      },
    });
  });

  return app;
}

module.exports = { createApp, warnAuthConfig };
