FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --silent || npm install --silent
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
# The manifest, the icons and the service worker. Vite copies this folder into the
# build verbatim, so a missing COPY here is an app that silently stops being
# installable rather than one that fails to build.
COPY public ./public
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
# nginx's entrypoint renders /etc/nginx/templates/*.template into /etc/nginx/conf.d at
# start-up, so the listen port and the backend it proxies to are runtime settings: the
# same image serves a compose stack, a VM, or a host behind a TLS terminator.
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
ENV ZIDANE_WEB_PORT=17000 \
    ZIDANE_BACKEND_URL=http://backend:17001 \
    NGINX_ENVSUBST_FILTER=^ZIDANE_
EXPOSE 17000
