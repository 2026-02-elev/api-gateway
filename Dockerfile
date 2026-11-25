# CellGuard API Gateway (Express + MQTT 수신 + PostgreSQL/InfluxDB 저장)
FROM node:22-alpine

WORKDIR /app

# 의존성 먼저 설치 (코드만 바뀌면 캐시 재사용)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

ENV NODE_ENV=production
# 모델 업로드(multer)가 쓰는 ./storage (MODEL_STORAGE_DIR 기본값). node 사용자가 쓸 수 없으면 develop 코드가 기동 중 죽는다
RUN mkdir -p /app/storage/tmp && chown -R node:node /app/storage
USER node
EXPOSE 3000

CMD ["node", "server.js"]
