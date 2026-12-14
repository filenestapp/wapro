FROM golang:1.25-alpine AS builder

WORKDIR /app

# Override at build time if a regional mirror is needed, e.g.
#   docker build --build-arg GOPROXY=https://goproxy.cn,direct --build-arg GOSUMDB=sum.golang.google.cn .
ARG GOPROXY=https://proxy.golang.org,direct
ARG GOSUMDB=sum.golang.org
ENV GOPROXY=${GOPROXY} \
    GOSUMDB=${GOSUMDB} \
    CGO_ENABLED=0

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build \
    -trimpath \
    -ldflags="-s -w" \
    -o /out/wa-plus-server .

FROM alpine:3.22

WORKDIR /app

RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S -g 10001 app \
    && adduser -S -D -H -u 10001 -G app app \
    && mkdir -p /app/logs \
    && chown -R app:app /app

COPY --from=builder /out/wa-plus-server /app/wa-plus-server

USER app

ENV APP_PORT=8080 \
    ENVIRONMENT=production \
    LOG_DIR=/app/logs

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${APP_PORT}/health" >/dev/null || exit 1

ENTRYPOINT ["/app/wa-plus-server"]
