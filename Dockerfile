# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS frontend
WORKDIR /src
COPY package*.json ./
RUN npm ci
COPY web ./web
RUN npm run build

FROM rust:1-bookworm AS backend
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY web/index.html web/styles.css ./web/
COPY --from=frontend /src/web/dist ./web/dist
RUN cargo build --locked --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates gosu \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 10001 desk \
    && useradd -r -u 10001 -g desk -d /app -s /usr/sbin/nologin desk \
    && install -d -o desk -g desk -m 0700 /data
WORKDIR /app
COPY --from=backend /src/target/release/release-gate /usr/local/bin/release-gate
COPY --chmod=755 deploy/container-entrypoint.sh /usr/local/bin/release-gate-entrypoint
ENV PORT=8080 DESK_DB=/data/desk.sqlite
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/release-gate-entrypoint"]
