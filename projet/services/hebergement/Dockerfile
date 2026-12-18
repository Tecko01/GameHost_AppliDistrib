FROM node:24-alpine
WORKDIR /app
COPY projet/services/hebergement/server.mjs ./projet/services/hebergement/server.mjs
COPY duo/jeu.mjs ./duo/jeu.mjs
COPY duo/index.html ./duo/index.html
RUN mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8083 DATABASE_PATH=/data/hebergement.sqlite
USER node
EXPOSE 8083
HEALTHCHECK --interval=3s --timeout=2s --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:8083/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","projet/services/hebergement/server.mjs"]
