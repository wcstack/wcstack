# An app as a container, for Cloud Run, Amazon ECS and Azure Container Apps. After `npm run build`, from the directory above:
#   docker build -f deploy/Dockerfile --target node -t cart .     (or --target bun, --target deno)
#   docker build -f deploy/Dockerfile --target node -t files --build-arg APP=files --build-arg SERVER=files.html .
# It runs read-only and not as root: docker run --read-only -e DATABASE_URL=… -e PORT=8080 -p 8080:8080 cart
FROM node:24-slim AS files
WORKDIR /srv
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY app.mjs components.mjs harden.mjs serve.mjs start.mjs single.mjs session-cookie.mjs ./
COPY components ./components
COPY run ./run
COPY dist ./dist
ARG APP=cart SERVER=server.html
COPY ${APP} ./app
COPY deploy/${SERVER} ./app/server.html
RUN rm -rf app/data && mkdir app/data

# Bun has no permissions of its own: this container is its cage
FROM oven/bun:1-slim AS bun
WORKDIR /srv
COPY --from=files /srv ./
USER bun
ENV PORT=8080 HOST=0.0.0.0 CAGE=outside
CMD ["bun", "start.mjs", "app"]

FROM denoland/deno:debian AS deno
WORKDIR /srv
COPY --from=files /srv ./
USER deno
ENV PORT=8080 HOST=0.0.0.0 DENO_NO_UPDATE_CHECK=1 DENO_DIR=/tmp/deno
CMD ["deno", "run", "-A", "start.mjs", "app"]

FROM node:24-slim AS node
WORKDIR /srv
COPY --from=files /srv ./
USER node
ENV PORT=8080 HOST=0.0.0.0
CMD ["node", "start.mjs", "app"]
