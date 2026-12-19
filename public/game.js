export function scores(events) {
  const values = [100n, 100n]
  for (const e of events) if (e.status !== 'forgiven') values[1 - e.by] += BigInt(e.amount)
  return values.map(String)
}

// A returned message means the history changed and the other player should be notified.
export function change(events, me, { action, id, reason, amount }) {
  const validReason = typeof reason === 'string' && reason.length <= 120
  if (typeof id !== 'string' || !/^\w{16,64}$/.test(id)) throw Error('Некорректная запись')
  if (action === 'score') {
    if (!Number.isSafeInteger(amount) || !amount || !validReason)
      throw Error('Проверь сумму и причину')
    if (events.some((e) => e.id === id && e.by === me)) return
    events.unshift({ by: me, amount, reason: reason.trim(), time: Date.now(), id })
    return (
      (amount > 0 ? '+' : '') + amount + '% · ' + (reason.trim() || 'Ты прекрасно знаешь почему')
    )
  }
  const appeal = action === 'appeal'
  const event = events.find((e) => e.id === id && e.by === (appeal ? 1 - me : me) && e.amount < 0)
  if (!event) throw Error('Минус не найден')
  if (appeal) {
    if (!validReason || !reason.trim()) throw Error('Объясни, почему ты против')
    if (event.status) return
    event.status = 'open'
    event.appeal = reason.trim()
    return 'Протест против ' + event.amount + '% · ' + event.appeal
  }
  if (!['forgiven', 'kept'].includes(action) || event.status !== 'open')
    throw Error('Нет открытого спора')
  event.status = action
  return 'Минус ' + event.amount + '% ' + (action === 'forgiven' ? 'отменён' : 'остаётся в силе')
}

// Item, slot, achievement, goal, reward, target
export const rewards = [
  ['bow', 'neck', 'Первый кореш', 'Добавь друга', 'Красный бант', 1],
  ['sprout', 'head', 'Начало положено', 'Поставь плюс', 'Росток', 1],
  ['shades', 'eyes', 'Есть вопросики', 'Поставь минус', 'Тёмные очки', 1],
  ['scarf', 'neck', 'В своей стае', 'Вступи в группу или создай её', 'Шарф', 1],
  ['cap', 'head', 'Командный игрок', 'Измени счёт в группе 5 раз', 'Кепка', 5],
  ['stars', 'eyes', 'Любимчик', 'Получи 10 плюсов', 'Звёзды', 10],
  ['crown', 'head', 'Спонсор дружбы', 'Начисли суммарно 500%', 'Корона', 500],
  ['gold', 'fur', 'Душа компании', 'Добавь 5 друзей', 'Золотистая шёрстка', 5],
  ['heart', 'neck', 'Амнистия', 'Помилуй друга', 'Кулон', 1],
  ['mint', 'fur', 'Адвокат', 'Оспорь минус', 'Мятная шёрстка', 1],
]
export function groupName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 40) throw Error('Проверь название')
  return name.trim()
}
export function social(uid, rooms, profile, lookup, personal, body) {
  const group = rooms.find((g) => g.id === body?.group)
  const target = body?.target
  const action = body?.action
  let message
  if (action === 'groupScore') {
    if (!group || !group.members.includes(target) || target === uid) throw Error('Выбери участника')
    const entry = []
    message = change(entry, uid, { ...body, action: 'score' })
    if (group.events.some((e) => e.id === body.id && e.by === uid)) message = null
    else group.events.unshift({ ...entry[0], target })
  }
  const sent = [],
    received = []
  for (const { events, me } of personal)
    for (const e of events) (e.by === me ? sent : received).push(e)
  let count = 0
  const groups = rooms.map(({ id, name, members, events }) => {
    const totals = new Map(members.map((m) => [m, 100n]))
    for (const e of events) {
      totals.set(e.target, totals.get(e.target) + BigInt(e.amount))
      if (e.by === uid) {
        sent.push(e)
        count++
      }
      if (e.target === uid) received.push(e)
    }
    return {
      id,
      name,
      events,
      members: members.map((m) => ({
        id: m,
        ...lookup(m),
        score: String(totals.get(m)),
      })),
    }
  })
  const plus = sent.filter((e) => e.amount > 0)
  const progress = [
    personal.length,
    plus.length,
    sent.length - plus.length,
    rooms.length,
    count,
    received.filter((e) => e.amount > 0).length,
    plus.reduce((sum, e) => sum + e.amount, 0),
    personal.length,
    sent.filter((e) => e.status === 'forgiven').length,
    received.filter((e) => e.appeal).length,
  ]
  if (action === 'equip') {
    const i = rewards.findIndex((r) => r[0] === body.item)
    if (i < 0 || progress[i] < rewards[i][5]) throw Error('Награда пока закрыта')
    const [item, slot] = rewards[i]
    profile.gear[slot] = profile.gear[slot] === item ? '' : item
  }
  return { groups, progress, gear: profile.gear, uid, message }
}

// Shared by the browser preview and Telegram's JPEG renderer.
export function contract({ name, gear = {}, room, members, funny }, defs) {
  const clean = (value) =>
    String(value)
      .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .trim()
  const label = (value, limit) => {
    const letters = Array.from(clean(value))
    return (letters.length > limit ? letters.slice(0, limit - 1).join('') + '…' : letters.join(''))
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
  }
  const lines = funny
    ? [
        'Делиться последней картошкой.',
        'Прощать плохие шутки.',
        'Не писать «я уже выхожу» из душа.',
      ]
    : ['Отвечать на мемы.', 'Не забывать про шаурму.', 'За минусы отвечать по совести.']
  const title = room ? 'Договор компании' : 'Договор о дружбе'
  const caption = room
    ? '🐾 ' +
      clean(name) +
      ' приглашает в «' +
      clean(room) +
      '». В группе уже ' +
      members +
      ' чел. После вступления видна вся история.'
    : '🐾 ' + clean(name) + ' предлагает дружбу! У каждого по 100%. Дальше всё зависит от вас.'
  const button = room ? 'Вступить в группу' : 'Подписать договор'
  const fur = gear.fur === 'mint' ? '#86e5cd' : gear.fur === 'gold' ? '#ffbf54' : '#fffdf8'
  const cat = ['cat', gear.neck, gear.head, gear.eyes]
    .filter(Boolean)
    .map((id) => '<use xlink:href="#' + id + '"/>')
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="800" height="688" viewBox="0 0 800 688">
  <defs>${defs.replaceAll('href="#', 'xlink:href="#').replace(/<path class="(sad|angry|happy)"[^>]*(?:\/>|><\/path>)/g, '')}</defs>
  <rect width="800" height="688" fill="#c9bcff"/>
  <g font-family="DejaVu Sans, sans-serif" fill="#20192c" font-weight="bold">
    <text x="54" y="78" font-size="35">В дружбу ✦</text>
    <text x="49" y="158" font-size="65">Договор</text>
    <text x="50" y="226" font-size="62">${room ? 'компании' : 'о дружбе'}</text>
    <path d="M470 40q0 34 28 34-28 0-28 34 0-34-28-34 28 0 28-34M740 110q0 20 17 20-17 0-17 20 0-20-17-20 17 0 17-20" fill="white"/>
    <g transform="translate(470 15) scale(1.75)" fill="${fur}" stroke="#20192c" stroke-width="3" stroke-linejoin="round">${cat}</g>
    <rect x="34" y="264" width="732" height="400" rx="34"/>
    <rect x="34" y="255" width="732" height="400" rx="34" fill="#fffdf8" stroke="#20192c" stroke-width="6"/>
    <text x="70" y="317" font-size="33">${room ? '«' + label(room, 16) + '»' : 'Я обязуюсь'}</text>
    ${lines.map((line, i) => `<g transform="translate(73 ${355 + i * 55})"><circle cx="15" cy="5" r="18" fill="#bdff81" stroke="#20192c" stroke-width="3"/><path d="M6 4l7 7 12-14" stroke="#20192c" fill="none" stroke-width="4"/><text x="51" y="15" font-weight="normal" font-size="30">${line}</text></g>`).join('')}
    <path d="M68 519H732" stroke="#cbc4d3" stroke-width="3" stroke-dasharray="10 9"/>
    <text x="72" y="564" font-size="24" fill="#65587a">Приглашает</text>
    <text x="70" y="611" font-size="34">${label(name, 12)}</text>
    <g transform="translate(482 557) rotate(-5)"><rect width="244" height="68" rx="14" fill="#ffe37d" stroke="#20192c" stroke-width="4"/><text x="122" y="44" text-anchor="middle" font-size="26">Старт 100%</text></g>
  </g></svg>`
  return {
    svg,
    caption,
    button,
    text: [
      caption,
      '',
      title,
      'Я обязуюсь',
      ...lines.map((line) => '✓ ' + line),
      '',
      button + ' ↓',
    ].join('\n'),
  }
}
