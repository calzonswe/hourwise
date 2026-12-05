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
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/hourwise .

# --- 3. Small runtime image ---
FROM alpine:3.22
RUN apk add --no-cache ca-certificates \
 && adduser -D -H -u 10001 hourwise \
 && mkdir -p /data && chown hourwise /data
COPY --from=server /out/hourwise /usr/local/bin/hourwise
COPY --from=web /app/build /srv/www
USER hourwise
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/hourwise", "-static", "/srv/www"]
