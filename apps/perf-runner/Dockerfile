# Performance runner: Lighthouse with its own Chromium, as an HTTP service.
#
# Build from the repository root, for the platform Cloudflare Containers needs:
#   docker build --platform linux/amd64 -f apps/perf-runner/Dockerfile -t yomorai-perf-runner .
#
# The files sent to the build are limited by apps/perf-runner/Dockerfile.dockerignore.
FROM node:26-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers \
    NODE_ENV=production \
    CI=true

WORKDIR /app
RUN corepack enable

COPY . .

# Development dependencies stay in: the service runs its TypeScript sources through tsx.
RUN pnpm install --frozen-lockfile --prod=false \
 && pnpm exec playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.cache /root/.local/share/pnpm/store

# Chrome's own sandbox needs privileges a container does not grant, so the
# process runs unprivileged and Chrome is started with --no-sandbox.
RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin runner \
 && chmod -R a+rX /opt/browsers
USER runner

ENV PORT=8080 \
    CHROME_FLAGS="--no-sandbox" \
    RUNNER_NAME="lighthouse-container"
EXPOSE 8080

# RUNNER_TOKEN and ALLOWED_ORIGINS must be supplied when the container starts.
CMD ["node_modules/.bin/tsx", "--tsconfig", "tsconfig.json", "apps/perf-runner/src/server.ts"]
