// WebSocket 연결 관리, 토픽 구독, 필터링, 메시지 전송

const { WebSocketServer, WebSocket } = require('ws');

let wss = null;

// 웹 클라이언트가 구독할 수 있는 토픽
const TOPICS = new Set([
  'telemetry',
  'events',
  'ai',
  'device_status',
  'ota'
]);

// 메시지 type과 구독 토픽 매핑
const TYPE_TO_TOPIC = {
  telemetry: 'telemetry',
  event: 'events',
  ai_prediction: 'ai',
  ai_result: 'ai',
  device_status: 'device_status',
  ota_status: 'ota'
};

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const MAX_CLIENTS = 50;
const MAX_BUFFERED_BYTES = 1024 * 1024;

// JSON 메시지 전송
function sendJson(ws, message) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }

  // 느린 클라이언트의 메모리 사용 제한
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    ws.terminate();
    return;
  }

  try {
    ws.send(JSON.stringify(message), (error) => {
      if (error) {
        console.error('[WS] 전송 실패:', error.message);
        ws.terminate();
      }
    });
  } catch (error) {
    console.error('[WS] 전송 오류:', error.message);
  }
}

// 오류 메시지 전송
function sendError(ws, code, message) {
  sendJson(ws, {
    type: 'error',
    code,
    message
  });
}

// 구독 토픽 검증
function validateTopics(topics) {
  return (
    Array.isArray(topics) &&
    topics.length > 0 &&
    topics.every(topic => TOPICS.has(topic))
  );
}

// 구독 필터 검증
function validateFilter(filter) {
  if (
    !filter ||
    typeof filter !== 'object' ||
    Array.isArray(filter)
  ) {
    return false;
  }

  return Object.entries(filter).every(
    ([key, value]) =>
      ['device_id', 'run_id'].includes(key) &&
      typeof value === 'string' &&
      ID.test(value)
  );
}

// 구독 등록
function handleSubscribe(ws, message) {
  const {
    topics,
    filter = {}
  } = message;

  if (!validateTopics(topics)) {
    return sendError(
      ws,
      'INVALID_TOPIC',
      '구독할 수 없는 토픽입니다.'
    );
  }

  if (!validateFilter(filter)) {
    return sendError(
      ws,
      'INVALID_FILTER',
      '구독 필터가 올바르지 않습니다.'
    );
  }

  for (const topic of topics) {
    ws.subscriptions.set(topic, { ...filter });
  }

  console.log('[WS] 구독 등록:', topics, filter);
}

// 구독 해제
function handleUnsubscribe(ws, message) {
  const { topics } = message;

  if (!validateTopics(topics)) {
    return sendError(
      ws,
      'INVALID_TOPIC',
      '구독 해제할 토픽이 올바르지 않습니다.'
    );
  }

  for (const topic of topics) {
    ws.subscriptions.delete(topic);
  }

  console.log('[WS] 구독 해제:', topics);
}

// 클라이언트 요청 처리
function handleMessage(ws, raw, isBinary) {
  if (isBinary) {
    return sendError(
      ws,
      'INVALID_MESSAGE',
      'JSON 텍스트 메시지만 지원합니다.'
    );
  }

  let message;

  try {
    message = JSON.parse(raw.toString());
  } catch {
    return sendError(
      ws,
      'INVALID_JSON',
      'JSON 형식이 올바르지 않습니다.'
    );
  }

  if (
    !message ||
    typeof message !== 'object' ||
    Array.isArray(message)
  ) {
    return sendError(
      ws,
      'INVALID_MESSAGE',
      '메시지 형식이 올바르지 않습니다.'
    );
  }

  switch (message.action) {
    case 'subscribe':
      return handleSubscribe(ws, message);

    case 'unsubscribe':
      return handleUnsubscribe(ws, message);

    case 'ping':
      return sendJson(ws, {
        type: 'pong',
        ts: new Date().toISOString()
      });

    default:
      return sendError(
        ws,
        'INVALID_ACTION',
        '지원하지 않는 action입니다.'
      );
  }
}

// 장비 및 실험 필터 일치 여부 확인
function matchesFilter(data, filter) {
  if (
    filter.device_id !== undefined &&
    data.device_id !== filter.device_id
  ) {
    return false;
  }

  if (
    filter.run_id !== undefined &&
    data.run_id !== filter.run_id
  ) {
    return false;
  }

  return true;
}

// 구독 중인 웹 클라이언트에게 데이터 전송
function broadcast(type, data) {
  if (!wss || !data) {
    return;
  }

  const topic = TYPE_TO_TOPIC[type];

  if (!topic) {
    return;
  }

  const message = {
    type,
    ts: new Date().toISOString(),
    data
  };

  for (const ws of wss.clients) {
    if (ws.readyState !== WebSocket.OPEN) {
      continue;
    }

    const filter = ws.subscriptions?.get(topic);

    // 해당 토픽을 구독하지 않은 경우 제외
    if (!filter) {
      continue;
    }

    // 장비 및 실험 필터가 일치하지 않으면 제외
    if (!matchesFilter(data, filter)) {
      continue;
    }

    sendJson(ws, message);
  }
}

// WebSocket 서버 초기화
function initWebSocket(server) {
  if (wss) {
    return wss;
  }

  wss = new WebSocketServer({
    server,
    path: '/api/v1/ws',
    maxPayload: 16 * 1024,
    perMessageDeflate: false
  });

  wss.on('connection', (ws) => {
    ws.on('error', (error) => {
      console.error('[WS] 오류:', error.message);
    });

    if (wss.clients.size > MAX_CLIENTS) {
      ws.close(1013, 'Too many connections');
      return;
    }

    // 클라이언트별 구독 상태 관리
    ws.subscriptions = new Map();
    ws.isAlive = true;

    console.log('[WS] 연결:', wss.clients.size);

    ws.on('message', (raw, isBinary) => {
      handleMessage(ws, raw, isBinary);
    });

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('close', () => {
      ws.subscriptions.clear();

      console.log(
        '[WS] 연결 종료:',
        wss.clients.size
      );
    });
  });

  wss.on('error', (error) => {
    console.error('[WS] 서버 오류:', error.message);
  });

  // 비정상적으로 끊긴 연결 정리
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }

      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeat);
    wss = null;
  });

  console.log('[WS] 서버 초기화 완료: /api/v1/ws');

  return wss;
}

module.exports = {
  initWebSocket,
  broadcast
};
