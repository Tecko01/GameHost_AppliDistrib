FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY projet/messaging.mjs ./projet/messaging.mjs
COPY projet/observability ./projet/observability
COPY projet/services/location/server.mjs ./projet/services/location/server.mjs
RUN npm ci --ignore-scripts --no-audit --no-fund
RUN mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8080 DATABASE_PATH=/data/location.sqlite BILLING_URL=http://facturation:8081 HOSTING_URL=http://hebergement:8083 PUBLIC_HOSTING_URL=http://127.0.0.1:3204
USER node
EXPOSE 8080
HEALTHCHECK --interval=3s --timeout=2s --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","--experimental-loader=@opentelemetry/instrumentation/hook.mjs","--import","./projet/observability/instrumentation.mjs","projet/services/location/server.mjs"]
