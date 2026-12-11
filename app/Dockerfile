# syntax=docker/dockerfile:1
# Многоэтапная сборка: этап 1 — зависимости, этап 2 — минимальный рантайм (как в ЛР5).
FROM node:22-alpine3.22 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM alpine:3.22
RUN apk add --no-cache nodejs \
    && addgroup -g 65532 -S appuser \
    && adduser -u 65532 -S -G appuser appuser
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
# Версия приложения попадает в ответ сервиса (поле version); тег образа ставит CI по SHA коммита.
ARG APP_VERSION=0.1.0
ENV APP_VERSION=${APP_VERSION}

# Метаданные студента (вариант 33, ЛР7)
ARG STU_ID=230271
LABEL org.bstu.course="RSIOT" \
      org.bstu.student.id="${STU_ID}" \
      org.bstu.variant="33" \
      org.bstu.student.slug="${STU_ID}-v33" \
      org.bstu.assignment.tag="lab07"

# Не работаем от root
USER 65532:65532
EXPOSE 8113
CMD ["node", "src/server.js"]
