# Этап 1: Сборка проекта
FROM node:24-alpine AS builder
WORKDIR /messenger-backend

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Этап 2: Финальный лёгкий образ для запуска
FROM node:24-alpine
WORKDIR /messenger-backend

COPY package.json package-lock.json ./
# Устанавливаем только production-зависимости
RUN npm ci

# Копируем только скомпилированный код (укажите вашу папку сборки, например dist или build)
COPY --from=builder /messenger-backend/dist ./dist

EXPOSE 3000
CMD ["npm", "run", "prod"]
