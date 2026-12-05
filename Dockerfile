# --- 1. Build the web page ---
FROM node:24-alpine AS web
WORKDIR /app
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --non-interactive
COPY index.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY src ./src
RUN yarn build

# --- 2. Build the server ---
FROM golang:1.25-alpine AS server
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/offpeak .

# --- 3. Small runtime image ---
FROM alpine:3.22
RUN apk add --no-cache ca-certificates \
 && adduser -D -H -u 10001 offpeak \
 && mkdir -p /data && chown offpeak /data
COPY --from=server /out/offpeak /usr/local/bin/offpeak
COPY --from=web /app/build /srv/www
USER offpeak
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/offpeak", "-static", "/srv/www"]
