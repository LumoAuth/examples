FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json ./
RUN npm install

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_LUMOAUTH_DOMAIN=https://app.lumoauth.dev
ARG NEXT_PUBLIC_LUMOAUTH_ORG_ID=coretable-sandbox
ARG NEXT_PUBLIC_LUMOAUTH_CLIENT_ID=placeholder
ARG NEXT_PUBLIC_LUMOAUTH_CUSTOM_DOMAIN=
ENV NEXT_PUBLIC_LUMOAUTH_DOMAIN=$NEXT_PUBLIC_LUMOAUTH_DOMAIN
ENV NEXT_PUBLIC_LUMOAUTH_ORG_ID=$NEXT_PUBLIC_LUMOAUTH_ORG_ID
ENV NEXT_PUBLIC_LUMOAUTH_CLIENT_ID=$NEXT_PUBLIC_LUMOAUTH_CLIENT_ID
ENV NEXT_PUBLIC_LUMOAUTH_CUSTOM_DOMAIN=$NEXT_PUBLIC_LUMOAUTH_CUSTOM_DOMAIN
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs
EXPOSE 3000
CMD ["npm", "run", "start", "--", "-p", "3000", "-H", "0.0.0.0"]
