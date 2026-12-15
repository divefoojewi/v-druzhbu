FROM node:24-alpine
WORKDIR /app
COPY package.json server.js telegram.js ./
COPY demo.html ./public/index.html
ENV HOST=0.0.0.0 PORT=3000 DATA_FILE=/data/telegram.json REQUIRE_PAIR=1
EXPOSE 3000
CMD ["sh", "-c", "until [ -s /data/telegram.json ] && { [ -n \"$BOT_TOKEN\" ] || [ -s /data/bot.env ]; }; do sleep 3; done; exec node --env-file-if-exists=/data/bot.env server.js"]
