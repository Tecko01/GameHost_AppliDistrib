FROM node:24-alpine
WORKDIR /app
COPY serveur.mjs jeu.mjs index.html ./
USER node
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=2s --timeout=2s --start-period=65s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","serveur.mjs"]
