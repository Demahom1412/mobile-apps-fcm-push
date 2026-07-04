# Stage 1: install production dependencies only
FROM node:24-alpine AS deps

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

# Stage 2: runtime image
FROM node:24-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY *.js package.json ./
COPY rate-limiter/ ./rate-limiter/

USER node

EXPOSE 8080

CMD ["node", "webapp.js"]
