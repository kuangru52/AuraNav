FROM node:20-alpine

WORKDIR /app

# Only copy package.json to provide "type": "module" configuration for server.js
COPY package.json ./

COPY dist ./dist
COPY src ./src
# server.js 现在从 ./server/apiCore.js 引入 API 实现，这个目录必须一起进镜像
COPY server ./server
COPY server.js ./

EXPOSE 5173

CMD ["node", "server.js"]
