# Stage 1: Dependencies Cache
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

# Stage 2: Production Runner
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=7000

# Install wget for container healthcheck
RUN apk add --no-cache wget

# Create non-root group and user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY --chown=appuser:appgroup . .

# Ensure upload directory exists and is owned by appuser
RUN mkdir -p uploads && chown -R appuser:appgroup uploads

USER appuser

EXPOSE 7000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:7000/api/health || exit 1

CMD ["node", "src/server.js"]
