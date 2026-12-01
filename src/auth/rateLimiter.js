// 로그인 실패 횟수 제한 (메모리, 게이트웨이 1개 프로세스 기준)
//
// 키마다 windowMs 동안 실패가 limit 번 쌓이면 창이 끝날 때까지 막는다. 성공하면 그 키는 지운다.
// 오래된 항목은 호출 때마다 조금씩 정리하고, 항목 수도 maxKeys 로 묶는다 (메모리 누수 방지).
class FailureLimiter {
  constructor({ limit, windowMs, maxKeys = 5000, now = () => Date.now() }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.now = now;
    this.entries = new Map(); // key -> { count, resetAt }
  }

  prune() {
    const t = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= t) this.entries.delete(key);
    }
    while (this.entries.size > this.maxKeys) {
      this.entries.delete(this.entries.keys().next().value);
    }
  }

  // 막혀 있으면 남은 초, 아니면 0
  blockedFor(key) {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    const t = this.now();
    if (entry.resetAt <= t) {
      this.entries.delete(key);
      return 0;
    }
    return entry.count >= this.limit ? Math.ceil((entry.resetAt - t) / 1000) : 0;
  }

  fail(key) {
    const t = this.now();
    const entry = this.entries.get(key);
    if (!entry || entry.resetAt <= t) {
      this.entries.delete(key);
      this.entries.set(key, { count: 1, resetAt: t + this.windowMs });
    } else {
      entry.count += 1;
    }
    if (this.entries.size > this.maxKeys) this.prune();
  }

  reset(key) {
    this.entries.delete(key);
  }
}

module.exports = { FailureLimiter };
