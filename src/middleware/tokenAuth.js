const crypto = require('node:crypto');

function requireToken(envName) {
  return (req, res, next) => {
    const expected = process.env[envName];

    if (!expected) {
      console.error(`[Auth] ${envName} 환경변수가 없습니다.`);
      return res.status(503).json({
        error: '인증 설정이 완료되지 않았습니다.',
      });
    }

    const authorization = req.get('Authorization') || '';
    const match = /^Bearer (.+)$/i.exec(authorization);

    if (!match) {
      return res.status(401).json({
        error: 'Bearer 토큰이 필요합니다.',
      });
    }

    const received = Buffer.from(match[1], 'utf8');
    const valid = Buffer.from(expected, 'utf8');

    if (
      received.length !== valid.length ||
      !crypto.timingSafeEqual(received, valid)
    ) {
      return res.status(401).json({
        error: '유효하지 않은 토큰입니다.',
      });
    }

    next();
  };
}

const requireMLOpsToken = requireToken('MLOPS_API_TOKEN');
const requireEdgeToken = requireToken('EDGE_API_TOKEN');

module.exports = { requireMLOpsToken, requireEdgeToken };