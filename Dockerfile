FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
USER node
EXPOSE 3000
# 서버 값은 배포할 때 docker run --env-file 로 받는다 (이미지에 넣지 않음)
CMD ["node", "src/server.js"]
