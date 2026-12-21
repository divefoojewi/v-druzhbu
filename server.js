import { networkInterfaces } from 'node:os'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { openStore } from './store.js'

import { createBot, identify } from './telegram.js'
const token = process.env.BOT_TOKEN
const file = process.env.DATA_FILE || (token ? 'telegram.json' : 'data.json')
if (
  process.env.REQUIRE_PAIR === '1' &&
  (!token || !process.env.APP_URL || (!existsSync(file) && !existsSync(file + '.sqlite')))
) {
  throw Error('Для запуска нужны BOT_TOKEN, APP_URL и файл пары на постоянном диске')
}
const store = openStore(file, !!token)
export const bot = token ? createBot(token, process.env.APP_URL, store) : null
const files = {
  '/': ['index.html', 'text/html'],
  '/game.js': ['game.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
}
export const server = createServer(async (req, res) => {
  const started = performance.now()
  res.once?.('finish', () => {
    const ms = Math.round(performance.now() - started)
    if (ms > 1000 || res.statusCode >= 500)
      console.warn('HTTP', req.method, req.url.startsWith('/api') ? 'api' : 'page', res.statusCode, ms, 'ms')
  })
  res.setHeader('Cache-Control', 'no-store')
  const fail = (code) => res.writeHead(code).end()
  try {
    if (req.url === '/health') {
      if (process.env.APP_REVISION) res.setHeader('X-App-Revision', process.env.APP_REVISION)
      return res.end('ok')
    }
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
    const url = new URL(req.url, 'http://localhost')
    if (bot && req.method === 'GET' && url.pathname.startsWith('/cards/')) {
      const jpeg = bot.photo(url.pathname)
      if (!jpeg) return fail(404)
      res.setHeader('Content-Type', 'image/jpeg')
      return res.end(jpeg)
    }
    if (url.pathname != '/api') return fail(404)
    res.setHeader('Content-Type', 'application/json')
    const send = (data) => res.end(JSON.stringify(data))
    const auth = req.headers.authorization
    let body
    if (req.method === 'POST') {
      let raw = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        raw += part
        if (raw.length > 2048) return fail(413)
      }
      body = JSON.parse(raw)
      if (!body || typeof body.action !== 'string') return fail(400)
    } else if (req.method !== 'GET') return fail(405)
    if (!bot && body?.action === 'join') {
      if (
        typeof body.code !== 'string' ||
        typeof body.name !== 'string' ||
        !body.name.trim() ||
        body.name.length > 40
      )
        return fail(400)
      const { person, pair, room } = store.join(auth, body.name.trim(), body.code)
      return pair || room ? send({ token: person.auth, pair, room }) : fail(409)
    }
    const identity = bot ? identify(auth, token) : auth
    const person = identity && store.user(identity)
    if (!person) return fail(401)
    const prepare = bot && ['prepareInvite', 'sendInvite'].includes(body?.action)
    if (prepare || body?.action === 'invite' || body?.action === 'rotateInvite') {
      const rotate = body.action === 'rotateInvite'
      const code =
        body.group === undefined
          ? store.invite(person.id, rotate)
          : Number.isSafeInteger(body.group) && store.roomInvite(person.id, body.group, rotate)
      if (!code) return fail(404)
      const invite = bot ? bot.invite(code) : code
      if (!invite) return fail(503)
      if (prepare) {
        if (body.link !== invite) return fail(409)
        const defs = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8')
          .split('<defs>')[1]
          .split('</defs>')[0]
        try {
          return send(
            await bot.prepare(
              person,
              invite,
              body.group,
              body.funny === true,
              defs,
              body.story === true,
              body.action === 'sendInvite',
            ),
          )
        } catch (error) {
          console.warn('Ошибка приглашения', error.code || error.name)
          return fail(502)
        }
      }
      return send({ invite })
    }
    const id = Number(url.searchParams.get('pair'))
    let result
    try {
      result = store.view(person.id, id, body)
    } catch (error) {
      if (error.code) throw error
      return fail(400)
    }
    const { data, notification } = result
    if (!result.extra && (id || body) && !data.selected) return fail(404)
    if (bot && notification)
      bot
        .notify(notification.to, notification.text)
        .catch(() => console.warn('Уведомление не доставлено'))
    send(data)
  } catch (error) {
    fail(error instanceof SyntaxError ? 400 : 500)
  }
})
const host = process.env.HOST || '127.0.0.1'
if (import.meta.main)
  server.listen(Number(process.env.PORT || 3000), host, () => {
    let lastTick = performance.now()
    setInterval(() => {
      const now = performance.now()
      const delay = Math.round(now - lastTick - 1000)
      if (delay > 1000) console.warn('Задержка цикла Node.js', delay, 'мс')
      lastTick = now
    }, 1000).unref()
    if (bot)
      return bot.run().catch(() => {
        console.error('Бот недоступен. Проверь BOT_TOKEN и подключение к Telegram.')
        process.exit(1)
      })
    console.log('Твоя ссылка http://localhost:' + server.address().port + '/#' + store.byId(1).auth)
    if (host === '0.0.0.0')
      for (const item of Object.values(networkInterfaces()).flat()) {
        if (!item.internal && item.family === 'IPv4')
          console.log(
            'Твоя ссылка в локальной сети http://' +
              item.address +
              ':' +
              server.address().port +
              '/#' +
              store.byId(1).auth,
          )
      }
  })
