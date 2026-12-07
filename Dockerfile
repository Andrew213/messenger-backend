FROM node:24-alpine
WORKDIR /messenger-backend

COPY package.json package-lock.json ./
# Устанавливаем только зависимости для прода
RUN npm ci --omit=dev

COPY dist ./dist

EXPOSE 3000
CMD ["npm", "run", "prod"]
