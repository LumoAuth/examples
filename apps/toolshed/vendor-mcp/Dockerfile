FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY server.mjs start.sh ./
RUN chmod +x start.sh

ENV PORT=3003
ENV MCP_PATH=/vendor/mcp
ENV VENDOR_UPSTREAM_PORT=3013

EXPOSE 3003

CMD ["sh", "./start.sh"]
