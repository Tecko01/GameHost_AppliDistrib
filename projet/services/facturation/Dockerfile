FROM node:24-alpine
WORKDIR /app
COPY projet/services/facturation/server.mjs ./server.mjs
RUN mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8081 DATABASE_PATH=/data/facturation.sqlite
USER node
EXPOSE 8081
HEALTHCHECK --interval=3s --timeout=2s --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:8081/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","server.mjs"]
