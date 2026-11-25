// 비동기 함수 결과를 짧게 캐시하고, 같은 인자로 동시에 들어온 호출은 한 번만 실행하게 묶는다.
//
// 왜 필요한가: 대시보드 "셀 상태" 화면이 10초마다 /runs/{id}, /runs/{id}/summary 를 부르는데,
// 이 쿼리들은 run 의 telemetry_samples payload(JSONB)를 전부 읽어 집계한다. 1GB 서버에서는 한 번에 수십 초~분이 걸려서,
// 클라이언트가 타임아웃으로 끊고 다시 요청하는 동안 같은 쿼리가 계속 쌓여 서버 전체가 멈췄다.
//
// - ttlMs 안에 같은 인자로 다시 호출하면 DB 를 건드리지 않고 이전 결과를 돌려준다.
// - 계산 중인 호출이 있으면 새 호출은 그 결과를 기다린다 (쿼리가 겹치지 않는다).
// - 실패(예외)와 null(없음)은 캐시하지 않는다.
function memoAsync(fn, { ttlMs, maxEntries = 200, keyFn = (...args) => JSON.stringify(args) } = {}) {
  const done = new Map();       // key -> { value, expiresAt }
  const inflight = new Map();   // key -> Promise

  return function memoized(...args) {
    const key = keyFn(...args);
    const hit = done.get(key);
    if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.value);
    if (inflight.has(key)) return inflight.get(key);

    const promise = Promise.resolve(fn(...args))
      .then((value) => {
        if (value !== null && value !== undefined) {
          done.set(key, { value, expiresAt: Date.now() + ttlMs });
          if (done.size > maxEntries) done.delete(done.keys().next().value);   // 가장 오래된 것부터
        }
        return value;
      })
      .finally(() => inflight.delete(key));

    inflight.set(key, promise);
    return promise;
  };
}

module.exports = { memoAsync };
