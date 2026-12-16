FROM node:22-alpine AS build

WORKDIR /app

COPY package.json tsconfig.json ./
RUN npm install

COPY src ./src
RUN npm run build

FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY --from=build /app/dist ./dist

USER node

ENV HOST=0.0.0.0
ENV PORT=3002

EXPOSE 3002

CMD ["node", "dist/server.js"]
