FROM node:24-alpine AS ui-builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
RUN npm run build && find /app/dist -name '*.js.map' -delete

FROM golang:1.27.4-alpine AS bff-builder
WORKDIR /src

COPY gateway/go.mod gateway/go.sum ./
RUN go mod download

COPY gateway/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/perses-bff ./cmd/bff

FROM alpine:3.21
RUN apk add --no-cache ca-certificates \
    && addgroup -g 101 -S bff \
    && adduser -u 101 -S -G bff bff

COPY --from=bff-builder /out/perses-bff /app/perses-bff
COPY --from=ui-builder /app/dist /usr/share/nginx/html

USER 101:101
ENV LISTEN_ADDR=:8080 \
    STATIC_DIR=/usr/share/nginx/html \
    PERSES_UPSTREAM=http://perses.observability.svc.cluster.local:8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD ["/app/perses-bff", "-healthcheck"]
CMD ["/app/perses-bff"]
