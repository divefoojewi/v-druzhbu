const $ = (id) => document.getElementById(id)
const form = document.querySelector('form')
const telegram = location.pathname === '/tg'
const tg = window.Telegram?.WebApp
const token = telegram ? 'tma ' + (tg?.initData || '') : location.hash.slice(1)
tg?.ready()
let state = { me: 0, events: [], scores: ['100', '100'] }
let sign,
  id,
  pending,
  busy = false
const offline = telegram
  ? 'Нет связи. Отправь боту /start и открой новую кнопку.'
  : 'Нет связи с сервером.'
if (!token) {
  try {
    state = JSON.parse(localStorage.friendDemo) || state
  } catch {}
}
function render(data) {
  state = data
  if (pending && data.events.some((e) => e.by === data.me && e.id === pending.id)) {
    pending = null
    if ($('modal').open && !form.hidden) $('modal').close()
  }
  const { me, scores, events, invite } = data
  const score = scores[1 - me]
  $('score').textContent = score + '%'
  $('score').style.fontSize =
    score.length > 3 ? Math.max(19, Math.floor(310 / score.length)) + 'px' : ''
  $('mine').textContent = scores[me] + '%'
  $('rank').textContent =
    score < 0
      ? 'Враг народа'
      : score == 0
        ? 'А мы знакомы?'
        : score < 50
          ? 'Есть вопросики'
          : score < 90
            ? 'Нормальный тип'
            : score <= 100
              ? 'Свой в доску'
              : 'Брат по крови'
  $('peer').hidden = !!token && !invite
  if (!token) $('peer').textContent = 'Демо · Игрок ' + (me + 1) + ' ⇄'
  if (telegram) {
    document.querySelector('article strong').textContent = (data.friend || 'Друг') + ' у тебя'
    $('error').textContent = data.waiting
      ? 'Можно записывать проценты. Друг увидит их, когда присоединится.'
      : ''
  }
  $('history').replaceChildren()
  if (!events.length) $('history').textContent = 'Пока никто не накосячил. Подозрительно.'
  for (const event of events) {
    const row = document.createElement('div')
    row.className = 'row'
    const text = document.createElement('div')
    text.textContent = event.reason || 'Ты прекрасно знаешь почему'
    const date = document.createElement('small')
    date.textContent =
      (event.by === me ? 'Ты другу' : 'Друг тебе') +
      ' · ' +
      new Date(event.time).toLocaleString('ru', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    text.append(date)
    const amount = document.createElement('b')
    amount.textContent = (event.amount > 0 ? '+' : '') + event.amount + '%'
    amount.style.background = event.amount > 0 ? 'var(--green)' : 'var(--red)'
    row.append(text, amount)
    $('history').append(row)
  }
}
async function refresh(change) {
  if (!token) {
    if (change) {
      const other = 1 - state.me
      state.scores[other] = String(BigInt(state.scores[other]) + BigInt(change.amount))
      state.events.unshift({ ...change, by: state.me, time: Date.now() })
    }
    try {
      localStorage.friendDemo = JSON.stringify(state)
    } catch {}
    render(state)
    return
  }
  const response = await fetch('/api', {
    method: change ? 'POST' : 'GET',
    headers: { Authorization: token },
    body: JSON.stringify(change),
    signal: AbortSignal.timeout(12000),
  }).catch(() => {
    throw Error(offline)
  })
  if (response.status >= 500) throw Error(offline)
  if (response.status === 401 && telegram)
    throw Error('Открой приложение заново через /start в боте.')
  if (!response.ok)
    throw Error(
      response.status === 401 ? 'Ссылка не подходит. Проверь адрес.' : 'Не удалось обновить счёт.',
    )
  const data = await response.json()
  $('error').textContent = ''
  if (data.events.length >= state.events.length && !(data.waiting && state.waiting === false))
    render(data)
}
let polling = false
function poll() {
  if (busy || polling) return
  polling = true
  refresh()
    .catch(
      (e) =>
        ($('error').textContent =
          e.message === 'Failed to fetch' ? 'Нет связи с сервером' : e.message),
    )
    .finally(() => {
      polling = false
    })
}
function openForm(direction) {
  if (busy) return
  if (pending) {
    form.hidden = false
    $('link').hidden = true
    $('modal').showModal()
    return
  }
  sign = direction
  id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
  form.reset()
  $('amount').disabled = $('reason').disabled = false
  $('send').textContent = 'Записать'
  form.hidden = false
  $('warning').textContent = ''
  $('link').hidden = true
  $('title').textContent = sign > 0 ? 'Плюс в дружбу' : 'Минус в дружбу'
  $('modal').showModal()
  $('amount').focus()
}
$('plus').onclick = () => openForm(1)
$('minus').onclick = () => openForm(-1)
$('close').onclick = () => $('modal').close()
form.onsubmit = async (e) => {
  e.preventDefault()
  if (busy) return
  const change = pending ?? {
    id,
    amount: sign * Number($('amount').value),
    reason: $('reason').value,
  }
  pending = change
  busy = $('send').disabled = true
  $('amount').disabled = $('reason').disabled = true
  $('send').textContent = 'Записываю…'
  $('warning').textContent = ''
  try {
    await refresh(change)
    pending = null
    $('modal').close()
  } catch (error) {
    $('send').textContent = 'Проверяю историю…'
    try {
      await refresh()
    } catch {}
    if (pending) {
      $('warning').textContent = error.message + ' Проверь историю перед новой записью.'
    }
  } finally {
    busy = $('send').disabled = false
    $('send').textContent = pending ? 'Повторить ту же запись' : 'Записать'
  }
}
$('peer').onclick = () => {
  if (!token) {
    state.me = 1 - state.me
    return poll()
  }
  if (telegram)
    return tg.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(state.invite))
  form.hidden = true
  $('link').hidden = false
  $('url').value = telegram ? state.invite : location.origin + '/#' + state.invite
  $('copy').textContent = 'Скопировать'
  $('modal').showModal()
}
$('copy').onclick = async () => {
  $('url').select()
  try {
    await navigator.clipboard.writeText($('url').value)
    $('copy').textContent = 'Скопировано'
  } catch {
    $('copy').textContent = document.execCommand('copy')
      ? 'Скопировано'
      : 'Скопируй выделенный адрес'
  }
}
$('plus').disabled = $('minus').disabled = false
if (token) $('error').textContent = 'Загружаю счёт…'
if (!telegram) window.onhashchange = () => location.reload()
poll()
if (token)
  setInterval(() => {
    if (!document.hidden) poll()
  }, 3000)
