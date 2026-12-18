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

export function createBot(token, origin, store) {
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
  function notify(to, text) {
    if (!/^\d+$/.test(to)) return Promise.resolve()
    return api('sendMessage', { chat_id: Number(to), text, reply_markup: button })
  }
  async function start(message) {
    if (message?.chat.type !== 'private' || !/^\/start(?: |$)/.test(message.text)) return
    const code = message.text.split(' ')[1]
    const { person, owner, created, room } = store.join(
      String(message.chat.id),
      message.from.first_name,
      code,
    )
    if (created)
      notify(owner.auth, person.name + ' теперь в списке друзей 🐾').catch(() =>
        console.warn('Уведомление не доставлено'),
      )
    await notify(
      person.auth,
      room
        ? 'Ты в группе «' + room + '». Открой вкладку «Группы».'
        : owner
          ? owner.name + ' в списке друзей 🐾'
          : code
            ? 'Приглашение недействительно. Попроси новую ссылку.'
            : 'Открой список друзей или пригласи друга. У каждой пары свой счёт.',
    )
  }
  async function announce() {
    const text = [
      '🐾 Вышло обновление «В дружбу»!',
      '',
      'Теперь можно вести отдельный счёт с каждым другом и создать группу для всей компании.',
      '',
      '⚖️ Не согласен с минусом? Нажми «Оспорить» в личной истории и объясни почему.',
      '',
      '🏆 Загляни в «Мой кот». За 10 достижений можно получить аксессуары и новые окрасы. Старые записи тоже в зачёт!',
    ].join('\n')
    for (;;) {
      const to = store.nextRecipient('v2-groups')
      if (!to) return
      try {
        await notify(to, text)
      } catch {
        console.warn('Не удалось доставить объявление об обновлении')
      }
      await delay(100)
    }
  }
  async function run() {
    username = (await api('getMe', {})).username
    console.log('Бот @' + username + ' запущен')
    if (process.env.REQUIRE_PAIR === '1')
      announce().catch(() => console.warn('Рассылка об обновлении прервана'))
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
  return {
    run,
    announce,
    notify,
    invite: (code) => username && 'https://t.me/' + username + '?start=' + code,
  }
}
