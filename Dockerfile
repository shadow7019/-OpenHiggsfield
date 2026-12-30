# syntax=docker/dockerfile:1
FROM node:26-bookworm-slim AS build
WORKDIR /src/browser-studio
COPY browser-studio/ ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund

# The web build bundles the notebook along with its licence and notices.
COPY runtime/Studio-Colab.ipynb runtime/NOTICE-colab.txt runtime/LICENSE-colab.txt /src/runtime/
COPY licenses/Fuobe-MIT.txt /src/licenses/
RUN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /src/browser-studio/apps/web/dist/ /usr/share/nginx/html/
EXPOSE 8080
