FROM rust:1-alpine AS builder
RUN apk add --no-cache musl-dev
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
RUN cargo build --locked --release

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /build/target/release/sonora-core ./target/release/sonora-core
COPY native.js .
COPY server/sonora-server.js server/sonora-server.js
RUN mkdir -p /data && chown node:node /data
ENV PORT=8787 HOST=0.0.0.0 DATA=/data
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/ping || exit 1
USER node
CMD ["node", "server/sonora-server.js"]
