FROM node:20-alpine

WORKDIR /app
COPY package.json ./
COPY tsconfig.json ./
COPY src ./src
RUN npm install && npm run build

CMD ["node", "dist/queue-consumer.js"]
