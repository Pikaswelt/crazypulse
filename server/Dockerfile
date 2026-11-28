FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY src ./src
COPY config.example.json ./config.example.json

ENV PORT=7331
ENV CP_HOST=0.0.0.0
ENV CP_DATA_DIR=/app/data

EXPOSE 7331

VOLUME ["/app/data"]

CMD ["node", "src/index.mjs"]
