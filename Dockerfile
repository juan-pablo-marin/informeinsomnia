# --- Build stage ---------------------------------------------------------
FROM node:20-alpine AS build
WORKDIR /app

# Install dependencies (cached layer)
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

# Bring the rest of the sources and produce both bundles
COPY tsconfig.json vite.config.ts vitest.config.ts index.html ./
COPY src ./src
COPY server ./server
RUN npm run build

# --- Runtime stage -------------------------------------------------------
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=9091
ENV DATA_DIR=/app/data
ENV STATIC_DIR=/app/dist

# Copy only what the runtime needs: built client, built server, and a
# slimmed package.json so we install just runtime deps.
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 9091
CMD ["node", "dist-server/server/index.js"]
