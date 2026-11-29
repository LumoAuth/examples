FROM node:24-slim

WORKDIR /app

COPY package.json server.mjs ./
COPY public/ ./public/

EXPOSE 4310

CMD ["node", "server.mjs"]
