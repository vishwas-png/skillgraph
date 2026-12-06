# apps/api/Dockerfile — multi-stage: compile TypeScript with dev deps, ship only dist/ + prod deps.
# node:22-slim (Debian, glibc), not alpine: bcrypt is a native module and its prebuilt
# binaries target glibc; on alpine (musl) it would need a compiler toolchain in the image.

# 1. All dependencies (cached until package*.json changes).
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# 2. Compile src/ → dist/.
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# 3. Production dependencies only (no TypeScript, Vitest, ESLint…).
FROM node:22-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 4. Runtime image.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
COPY package.json ./
# The official image ships a non-root "node" user: a container escape doesn't start as root.
USER node
EXPOSE 4000
# Migrations first (an advisory lock makes this safe with several replicas), then the server.
CMD ["sh", "-c", "node dist/db/migrate.js && exec node dist/index.js"]
