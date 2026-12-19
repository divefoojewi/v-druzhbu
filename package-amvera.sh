mkdir -p output
set -eu
node build-demo.js
zip -q -FS output/druzhba-amvera.zip Dockerfile amvera.yml package.json package-lock.json fonts.conf server.js telegram.js store.js public/game.js demo.html
unzip -Z1 output/druzhba-amvera.zip
