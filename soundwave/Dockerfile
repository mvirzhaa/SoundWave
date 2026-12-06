# --- Tahap 1: bangun SongRec (pengenal lagu open source, GPLv3) tanpa GUI ---
FROM rust:1-bookworm AS songrec
RUN apt-get update \
 && apt-get install -y --no-install-recommends libasound2-dev libpipewire-0.3-dev libsoup-3.0-dev libclang-dev clang pkg-config \
 && rm -rf /var/lib/apt/lists/*
RUN cargo install songrec --version 0.8.4 --locked --no-default-features --root /out

# --- Tahap 2: aplikasi ---
FROM node:22-bookworm-slim

# ffmpeg untuk konversi, python3 untuk yt-dlp; Node.js sekaligus jadi JS runtime yt-dlp
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 ca-certificates curl libasound2 libpipewire-0.3-0 libsoup-3.0-0 \
 && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
 && chmod a+rx /usr/local/bin/yt-dlp \
 && rm -rf /var/lib/apt/lists/*

COPY --from=songrec /out/bin/songrec /usr/local/bin/songrec

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p /app/data && chown -R node:node /app/data

ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data DOWNLOAD_DIR=/tmp/soundwave
EXPOSE 3000
VOLUME ["/app/data"]
USER node
CMD ["node", "server.js"]
