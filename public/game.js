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
