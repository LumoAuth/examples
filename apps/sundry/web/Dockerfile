FROM node:22-alpine AS builder

WORKDIR /app
COPY package.json ./
RUN npm install

COPY . .
# Next.js writes the NEXT_PUBLIC_ values into the browser code during the build.
ARG NEXT_PUBLIC_LUMOAUTH_DOMAIN=https://app.lumoauth.dev
ARG NEXT_PUBLIC_LUMOAUTH_ORG_ID
ARG NEXT_PUBLIC_LUMOAUTH_CLIENT_ID
ENV NEXT_PUBLIC_LUMOAUTH_DOMAIN=$NEXT_PUBLIC_LUMOAUTH_DOMAIN
ENV NEXT_PUBLIC_LUMOAUTH_ORG_ID=$NEXT_PUBLIC_LUMOAUTH_ORG_ID
ENV NEXT_PUBLIC_LUMOAUTH_CLIENT_ID=$NEXT_PUBLIC_LUMOAUTH_CLIENT_ID
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/next.config.mjs ./

USER node
EXPOSE 3000
CMD ["npm", "run", "start"]
