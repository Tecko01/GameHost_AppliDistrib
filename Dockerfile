FROM node:24-alpine
WORKDIR /app
RUN mkdir /donnees && chown node:node /donnees
COPY monolithe ./monolithe
COPY donnees/demo.json ./donnees/
COPY duo/jeu.mjs duo/index.html ./duo/
ENV HOST=0.0.0.0 PORT=8080 DOSSIER=/donnees
USER node
EXPOSE 8080
HEALTHCHECK --interval=3s --timeout=2s --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:8080/sante').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","monolithe/serveur.mjs"]
