FROM node:24-slim
WORKDIR /app
COPY package.json ./
# Zero dependências externas: nada para instalar além do Node (node:sqlite embutido).
COPY server.js seed.json ./
COPY src ./src
COPY public ./public
RUN mkdir -p /data && chown -R node:node /app /data
USER node
ENV NODE_ENV=production
ENV DB_PATH=/data/cardapio.db
EXPOSE 3000
CMD ["node", "server.js"]
