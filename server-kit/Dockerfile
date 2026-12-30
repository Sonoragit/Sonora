# Sonora Server в Docker. Сборка из папки Sonora:
#   docker compose -f server-kit/docker-compose.yml up -d --build
FROM node:20-alpine
WORKDIR /app
COPY server/sonora-server.js server/sonora-server.js
ENV PORT=8787 HOST=0.0.0.0 DATA=/data
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/ping || exit 1
USER node
CMD ["node", "server/sonora-server.js"]
