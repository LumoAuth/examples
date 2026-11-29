FROM node:22-alpine

RUN apk add --no-cache openssl

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY server.mjs ./
COPY lib ./lib

ENV PORT=4100
EXPOSE 4100

CMD ["node", "server.mjs"]
