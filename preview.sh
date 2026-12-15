#!/usr/bin/env bash
set -eu
umask 077
cd "$(dirname "$0")"
dir=output/tunnel
mkdir -p "$dir"
if [[ ! -x "$dir/cloudflared" ]]; then
  curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o "$dir/cloudflared"
  chmod 700 "$dir/cloudflared"
fi
export PORT=38747 HOST=127.0.0.1
node --env-file=.env -e 'if(!process.env.BOT_TOKEN) throw Error("Нет BOT_TOKEN")'
"$dir/cloudflared" tunnel --no-autoupdate --protocol http2 --url "http://$HOST:$PORT" > "$dir/preview.log" 2>&1 &
tunnel=$!
trap 'kill "$tunnel" ${app:-} 2>/dev/null || true' EXIT
for i in {1..60}; do
  kill -0 "$tunnel"
  if grep -q 'Registered tunnel connection' "$dir/preview.log"; then break; fi
  sleep 1
done
grep -q 'Registered tunnel connection' "$dir/preview.log" || exit 1
APP_URL=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$dir/preview.log" | head -1)
test -n "$APP_URL"
export APP_URL
echo "Адрес для теста $APP_URL"
node --env-file=.env server.js &
app=$!
for i in {1..60}; do
  kill -0 "$tunnel" "$app"
  if curl --max-time 6 -fs "$APP_URL/tg" | grep -q 'В дружбу'; then
    echo 'Приложение доступно. Отправьте /start боту для новой кнопки.'
    wait -n "$tunnel" "$app"
    exit
  fi
  sleep 5
done
echo 'Адрес не открылся за время проверки. Проверь журнал туннеля.' >&2
exit 1
