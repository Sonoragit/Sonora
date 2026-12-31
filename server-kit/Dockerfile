FROM rust:1-alpine AS builder
RUN apk add --no-cache musl-dev gcc
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
RUN cargo build --locked --release

FROM alpine:3.22
RUN addgroup -g 1000 sonora && adduser -D -u 1000 -G sonora sonora && mkdir /data && chown sonora:sonora /data
COPY --from=builder /build/target/release/sonora-core /usr/local/bin/sonora-core
ENV PORT=8787 HOST=0.0.0.0 DATA=/data
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/ping || exit 1
USER sonora
CMD ["sonora-core", "serve"]
