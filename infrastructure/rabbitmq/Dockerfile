FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY exemple.mjs ./
USER node
ENTRYPOINT ["node","exemple.mjs"]
