FROM node:22-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install
COPY tracer.ts triage.ts ./
CMD ["npx", "tsx", "triage.ts"]
