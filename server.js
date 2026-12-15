import { networkInterfaces } from 'node:os'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

import { createBot, identify } from './telegram.js'
const key = () => randomBytes(24).toString('hex')
const token = process.env.BOT_TOKEN
const file = process.env.DATA_FILE || (token ? 'telegram.json' : 'data.json')
if (process.env.REQUIRE_PAIR === '1' && (!token || !process.env.APP_URL || !existsSync(file))) {
  throw Error('Для запуска нужны BOT_TOKEN, APP_URL и файл пары на постоянном диске')
}
let db = existsSync(file) ? JSON.parse(readFileSync(file)) : { keys: [key(), key()], events: [] }
if (
  process.env.REQUIRE_PAIR === '1' &&
  (!db.players?.[0]?.id || !db.players?.[1]?.id || !Array.isArray(db.events))
) {
  throw Error('Проверь данные пары')
}
function save(next) {
  writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
  renameSync(file + '.tmp', file)
  db = next
}
if (token) db.players ??= [null, null]
if (!existsSync(file)) save(db)
export const bot = token ? createBot(token, process.env.APP_URL, () => db, save) : null
const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
}
export const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  const fail = (code) => res.writeHead(code).end()
  try {
    if (req.url === '/health') return res.end('ok')
    if (bot && req.url.split('?')[0] === '/tg') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      return res.end(
        readFileSync(new URL('./public/index.html', import.meta.url), 'utf8').replace(
          '</title>',
          '</title><script src="https://telegram.org/js/telegram-web-app.js?65"></script>',
        ),
      )
    }
    if (Object.hasOwn(files, req.url)) {
      const [name, type] = files[req.url]
      res.setHeader('Content-Type', type + '; charset=utf-8')
      return res.end(readFileSync(new URL('./public/' + name, import.meta.url)))
    }
    if (req.url != '/api') return fail(404)
    const auth = req.headers.authorization
    const user = bot && identify(auth, token)
    const me = bot ? db.players.findIndex((p) => p && p.id === user) : db.keys.indexOf(auth)
    let added
    if (me < 0) return fail(401)
    if (req.method === 'POST') {
      let body = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        body += part
        if (body.length > 2048) return fail(413)
      }
      const { amount, reason, id } = JSON.parse(body)
      if (
        typeof id !== 'string' ||
        !Number.isSafeInteger(amount) ||
        !amount ||
        typeof reason !== 'string' ||
        reason.length > 120 ||
        !/^\w{16,64}$/.test(id)
      )
        return fail(400)
      if (!db.events.some((e) => e.id === id && e.by === me)) {
        const event = { by: me, amount, reason: reason.trim(), time: Date.now(), id }
        save({ ...db, events: [event, ...db.events] })
        added = event
      }
    } else if (req.method !== 'GET') return fail(405)
    const scores = [100n, 100n]
    for (const e of db.events) scores[1 - e.by] += BigInt(e.amount)
    res.setHeader('Content-Type', 'application/json')
    if (bot && added && db.players[1 - me])
      bot.notify(added, scores[1 - me]).catch(() => console.warn('Уведомление не доставлено'))
    const waiting = !!bot && !db.players[1 - me]
    const invite = me === 0 ? (bot ? (waiting ? bot.invite() : undefined) : db.keys[1]) : undefined
    res.end(
      JSON.stringify({
        me,
        scores: scores.map(String),
        events: db.events,
        invite,
        waiting,
        friend: db.players?.[1 - me]?.name,
      }),
    )
  } catch (error) {
    fail(error instanceof SyntaxError ? 400 : 500)
  }
})
const host = process.env.HOST || '127.0.0.1'
if (import.meta.main)
  server.listen(Number(process.env.PORT || 3000), host, () => {
    if (bot)
      return bot.run().catch(() => {
        console.error('Бот недоступен. Проверь BOT_TOKEN и подключение к Telegram.')
        process.exit(1)
      })
    console.log('Твоя ссылка http://localhost:' + server.address().port + '/#' + db.keys[0])
    if (host === '0.0.0.0')
      for (const item of Object.values(networkInterfaces()).flat()) {
        if (!item.internal && item.family === 'IPv4')
          console.log(
            'Твоя ссылка в локальной сети http://' +
              item.address +
              ':' +
              server.address().port +
              '/#' +
              db.keys[0],
          )
      }
  })
