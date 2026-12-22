FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY projet/messaging.mjs ./projet/messaging.mjs
COPY projet/observability ./projet/observability
COPY projet/services/facturation/server.mjs ./projet/services/facturation/server.mjs
RUN npm ci --ignore-scripts --no-audit --no-fund
RUN mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8081 DATABASE_PATH=/data/facturation.sqlite
USER node
EXPOSE 8081
HEALTHCHECK --interval=3s --timeout=2s --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:8081/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","--experimental-loader=@opentelemetry/instrumentation/hook.mjs","--import","./projet/observability/instrumentation.mjs","projet/services/facturation/server.mjs"]
