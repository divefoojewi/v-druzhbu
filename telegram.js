import { createHmac, timingSafeEqual } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export function identify(auth, token) {
  if (!auth?.startsWith('tma ')) return
  const fields = new URLSearchParams(auth.slice(4))
  const hash = fields.get('hash')
  if (!/^[a-f0-9]{64}$/.test(hash)) return
  fields.delete('hash')
  fields.sort()
  const check = Array.from(fields, ([k, v]) => k + '=' + v).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const digest = createHmac('sha256', secret).update(check).digest()
  if (!timingSafeEqual(digest, Buffer.from(hash, 'hex'))) return
  const age = Date.now() / 1000 - Number(fields.get('auth_date'))
  if (!(age >= -30 && age < 86400)) return
  return JSON.parse(fields.get('user'))?.id
}

export function createBot(token, origin, read, save) {
  const url = new URL('/tg', origin)
  if (url.protocol !== 'https:') throw Error('Для APP_URL нужен HTTPS')
  let username
  const button = { inline_keyboard: [[{ text: 'Открыть «В дружбу»', web_app: { url: url.href } }]] }
  async function api(method, body) {
    const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000),
    })
    const data = await response.json()
    if (!data.ok) throw Error(method + ' ' + response.status)
    return data.result
  }
  const link = (role) => 'https://t.me/' + username + '?start=' + read().keys[role]
  async function start(message) {
    if (message?.chat.type !== 'private' || !message.text?.startsWith('/start')) return
    const db = read()
    const id = message.chat.id
    let role = db.players.findIndex((p) => p?.id === id)
    if (role < 0) {
      role = db.keys.indexOf(message.text.split(' ')[1])
      if (role < 0 || db.players[role] || (role === 1 && !db.players[0])) return
      const players = [...db.players]
      players[role] = { id, name: message.from.first_name }
      save({ ...db, players })
    }
    await api('sendMessage', {
      chat_id: id,
      text: db.events.length
        ? 'Твой счёт и история на месте. Открывай приложение 👇'
        : 'Каждому по 100%. Дальше всё зависит от вас.',
      reply_markup: button,
    })
  }
  async function run() {
    username = (await api('getMe', {})).username
    console.log(
      read().players[0]
        ? 'Бот @' + username + ' запущен'
        : 'Личная ссылка для первого входа ' + link(0),
    )
    let offset = 0
    while (true) {
      try {
        const updates = await api('getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message'],
        })
        for (const update of updates) {
          await start(update.message).catch(() => console.warn('Не удалось ответить на /start'))
          offset = update.update_id + 1
        }
      } catch {
        console.warn('Нет обновлений Telegram. Проверь подключение и отсутствие webhook.')
        await delay(5000)
      }
    }
  }
  function notify(event, score) {
    const { players } = read()
    const text = [
      event.amount > 0 ? '🤝 Плюс в дружбу!' : '📉 Минус в дружбу!',
      players[event.by].name + '  ' + (event.amount > 0 ? '+' : '') + event.amount + '%',
      event.reason || 'Ты прекрасно знаешь почему',
      'Твой счёт теперь ' + score + '%',
    ].join('\n')
    return api('sendMessage', { chat_id: players[1 - event.by].id, text, reply_markup: button })
  }
  return { run, notify, invite: () => (username ? link(1) : undefined) }
}
