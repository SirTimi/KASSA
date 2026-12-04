FROM gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.28.2 AS proxy

FROM node:24-bookworm-slim AS dependencies

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./

RUN npm ci


FROM dependencies AS builder

WORKDIR /app

COPY . .

RUN npm run build


FROM builder AS migration

ENV NODE_ENV=production

COPY --from=proxy /cloud-sql-proxy /usr/local/bin/cloud-sql-proxy
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh

USER node

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]


FROM node:24-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./

RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=proxy /cloud-sql-proxy /usr/local/bin/cloud-sql-proxy
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh

USER node

EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

CMD ["node", "dist/main.js"]