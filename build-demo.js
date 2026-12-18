import { readFileSync, writeFileSync } from 'node:fs'
const read = (name) => readFileSync('public/' + name, 'utf8')
writeFileSync(
  'demo.html',
  read('index.html')
    .replace(
      '<link rel="stylesheet" href="style.css">',
      () => '<style>' + read('style.css') + '</style>',
    )
    .replace(
      '<script type="module" src="app.js"></script>',
      () =>
        '<script type="module">' +
        read('game.js') +
        read('app.js').replace(/^import .*\n/, '') +
        '</script>',
    ),
)
