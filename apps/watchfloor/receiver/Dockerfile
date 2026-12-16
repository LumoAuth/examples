FROM node:22-alpine
WORKDIR /app/receiver
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
USER node
EXPOSE 3000
CMD ["node", "src/server.mjs"]
