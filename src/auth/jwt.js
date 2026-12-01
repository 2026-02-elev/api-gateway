// JWT (HS256) 서명·검증. 외부 라이브러리 없이 node:crypto 만 쓴다.
//
//  - 헤더는 {"alg":"HS256","typ":"JWT"} 고정. 다른 alg(none 포함)는 거부한다.
//  - exp(만료)는 필수. nbf/iat 가 미래면 거부한다 (시계 오차 clockToleranceS 허용).
//  - 서명 비교는 timingSafeEqual.
const crypto = require('node:crypto');

class JwtError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'JwtError';
    this.code = code; // TOKEN_INVALID | TOKEN_EXPIRED
  }
}

const HEADER = { alg: 'HS256', typ: 'JWT' };

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function hmac(data, secret) {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function sign(payload, secret, { expiresInS, nowS = nowSeconds() } = {}) {
  if (!secret) throw new Error('JWT 비밀값이 없습니다.');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('payload 는 객체여야 합니다.');
  }
  if (!Number.isInteger(expiresInS) || expiresInS <= 0) {
    throw new TypeError('expiresInS 는 양의 정수여야 합니다.');
  }

  const body = { ...payload, iat: nowS, exp: nowS + expiresInS };
  const signingInput = `${base64url(JSON.stringify(HEADER))}.${base64url(JSON.stringify(body))}`;
  return `${signingInput}.${hmac(signingInput, secret).toString('base64url')}`;
}

function decodePart(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new JwtError('TOKEN_INVALID', '토큰 형식이 잘못되었습니다.');
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not object');
    return value;
  } catch {
    throw new JwtError('TOKEN_INVALID', '토큰 형식이 잘못되었습니다.');
  }
}

function verify(token, secret, { nowS = nowSeconds(), clockToleranceS = 30 } = {}) {
  if (!secret) throw new Error('JWT 비밀값이 없습니다.');
  if (typeof token !== 'string' || token.length > 4096) {
    throw new JwtError('TOKEN_INVALID', '토큰 형식이 잘못되었습니다.');
  }

  const parts = token.split('.');
  if (parts.length !== 3) throw new JwtError('TOKEN_INVALID', '토큰 형식이 잘못되었습니다.');

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodePart(headerPart);
  if (header.alg !== 'HS256') throw new JwtError('TOKEN_INVALID', '지원하지 않는 서명 방식입니다.');

  if (!/^[A-Za-z0-9_-]+$/.test(signaturePart)) {
    throw new JwtError('TOKEN_INVALID', '서명이 올바르지 않습니다.');
  }
  const expected = hmac(`${headerPart}.${payloadPart}`, secret);
  const received = Buffer.from(signaturePart, 'base64url');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    throw new JwtError('TOKEN_INVALID', '서명이 올바르지 않습니다.');
  }

  const payload = decodePart(payloadPart);
  if (!Number.isFinite(payload.exp)) throw new JwtError('TOKEN_INVALID', '만료 시각(exp)이 없습니다.');
  if (payload.exp <= nowS - clockToleranceS) throw new JwtError('TOKEN_EXPIRED', '토큰이 만료되었습니다.');
  if (Number.isFinite(payload.nbf) && payload.nbf > nowS + clockToleranceS) {
    throw new JwtError('TOKEN_INVALID', '아직 사용할 수 없는 토큰입니다.');
  }
  if (Number.isFinite(payload.iat) && payload.iat > nowS + clockToleranceS) {
    throw new JwtError('TOKEN_INVALID', '발급 시각이 미래입니다.');
  }

  return payload;
}

module.exports = { sign, verify, JwtError };
