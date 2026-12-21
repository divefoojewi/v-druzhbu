import { contract, change, scores, social, rewards, groupName } from './game.js'
const $ = (id) => document.getElementById(id)
const form = document.querySelector('form')
const telegram = location.pathname === '/tg'
const tg = window.Telegram?.WebApp
const hash = location.hash.slice(1)
const joining = !telegram && hash.startsWith('join-')
let token = telegram ? 'tma ' + (tg?.initData || '') : hash
if (joining) {
  token = ''
  try {
    token = localStorage.friendKey || ''
  } catch {}
}
const demo = !telegram && !hash
tg?.ready()
if (!telegram) window.onhashchange = () => location.reload()
const cats = $('cats')
$('home').insertBefore(cats, $('friends'))
let active = 0,
  busy = false,
  polling = false,
  revision = 0,
  submit,
  state
let tab = 'home',
  roomId = 0,
  chosen,
  latest
let sample
if (demo) {
  try {
    sample = JSON.parse(localStorage.friendDemoV2)
  } catch {}
  if (!sample) {
    let old
    try {
      old = JSON.parse(localStorage.friendDemo)
    } catch {}
    const example = (by, amount, reason) => ({
      by,
      amount,
      reason,
      time: Date.now(),
      id: randomId(),
    })
    sample = {
      names: ['Лёша', 'Саша', 'Дима', 'Андрей'],
      user: 0,
      pairs: [
        {
          members: [0, 1],
          events: old?.events ?? [
            example(0, 45, 'Привёз шаурму'),
            example(1, 20, 'Выручил с переездом'),
          ],
        },
        {
          members: [0, 2],
          events: [example(0, -13, 'Проспал встречу'), example(1, -5, 'Не ответил на мем')],
        },
        { members: [1, 3], events: [] },
      ],
    }
  }
}
function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}
function sampleView(body) {
  const uid = sample.user
  sample.profiles ??= {}
  sample.rooms ??= [
    {
      id: 1,
      name: 'На районе',
      members: [0, 1, 2],
      events: [
        {
          by: 1,
          target: 2,
          amount: -7,
          reason: 'Съел последнюю пиццу',
          time: Date.now(),
          id: randomId(),
        },
        { by: 2, target: 0, amount: 15, reason: 'Привёз шаурму', time: Date.now(), id: randomId() },
      ],
    },
  ]
  const profile = (m) => (sample.profiles[m] ??= { gear: {} })
  const personal = []
  if (body?.action === 'createGroup')
    sample.rooms.unshift({
      id: sample.rooms.length + 1,
      name: groupName(body.name),
      members: [uid],
      events: [],
    })
  const rooms = sample.rooms.filter((g) => g.members.includes(uid))
  if (body?.action === 'guest') {
    const room = rooms.find((g) => g.id === body.group)
    if (!room.members.includes(body.target)) room.members.push(body.target)
  }
  const friends = []
  let selected
  sample.pairs.forEach(({ members, events }, index) => {
    const me = members.indexOf(sample.user)
    if (me < 0) return
    const id = index + 1
    if (id === active && body) change(events, me, body)
    personal.push({ events, me })
    const item = {
      gear: profile(members[1 - me]).gear,
      id,
      me,
      friend: sample.names[members[1 - me]],
      scores: scores(events),
      pending: events.some((e) => e.by === me && e.status === 'open'),
    }
    friends.push(item)
    if (id === active) selected = { ...item, events }
  })
  const features = social(
    uid,
    rooms,
    profile(uid),
    (m) => ({ name: sample.names[m], gear: profile(m).gear }),
    personal,
    body,
  )
  try {
    localStorage.friendDemoV2 = JSON.stringify(sample)
  } catch {}
  return { ...features, friends, selected, name: sample.names[sample.user] }
}
async function request(body) {
  if (demo) return sampleView(body)
  const response = await fetch('/api?pair=' + active, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(body?.action === 'sendInvite' ? 75000 : 12000),
  }).catch((error) => {
    if (error.name === 'TimeoutError')
      throw Error(body ? 'Сервер долго отвечает. Проверь результат перед повтором.' : 'Сервер долго отвечает. Пробуем снова…')
    throw Error('Нет связи с сервером.')
  })
  if (response.status === 401)
    throw Error(telegram ? 'Открой приложение через /start в боте.' : 'Проверь личную ссылку.')
  if (response.status === 409) throw Error('Приглашение недействительно. Открой его заново.')
  if (!response.ok) throw Error('Не удалось выполнить действие. Проверь данные и попробуй снова.')
  return response.json()
}
function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
function mood(score) {
  if (score < 0) return ['Враг народа', 'angry']
  if (score < 50) return ['На испытательном сроке', 'sad']
  if (score < 100) return ['Есть вопросики', 'sad']
  if (score < 150) return ['Свой в доску', '']
  if (score < 200) return ['Братаны', 'happy']
  if (score < 300) return ['Легендарная дружба', 'happy royal']
  return ['Роднее родни', 'happy love']
}
function render(data) {
  if (latest?.uid === data.uid) {
    const earned = rewards.filter((r, i) => latest.progress[i] < r[5] && data.progress[i] >= r[5])
    if (earned.length) {
      const toast = $('unlocked')
      toast.textContent = 'Новая награда · ' + earned.map((r) => r[4]).join(', ') + ' — Мой кот'
      toast.hidden = false
      clearTimeout(toast.timer)
      toast.timer = setTimeout(() => (toast.hidden = true), 4200)
    }
  }
  latest = data
  const pair = data.selected
  const nav = document.querySelector('nav')
  nav.hidden = !!pair || !!roomId
  for (const b of nav.children) b.setAttribute('aria-pressed', String(tab === b.dataset.tab))
  $('closet').hidden = tab !== 'closet'
  $('groups').hidden = tab !== 'groups'
  $('peer').hidden = !pair && !roomId && !demo
  $('peer').textContent = roomId ? '← Группы' : pair ? '← Все друзья' : 'Демо · ' + data.name + ' ⇄'
  $('home').hidden = !!pair || tab !== 'home'
  $('detail').hidden = !pair
  dress($('leftCat'), data.gear)
  dress($('rightCat'), pair?.gear || {}, '#ffb452')
  cats.setAttribute('class', '')
  if (tab === 'groups') return showGroups(data)
  if (tab === 'closet') return showCloset(data)
  if (!pair) {
    cats.setAttribute('class', '')
    $('home').insertBefore(cats, $('friends'))
    $('friends').replaceChildren()
    if (!data.friends.length)
      $('friends').append(
        element('p', 'Позови первого друга. У каждого из вас будет по 100% дружбы.'),
      )
    for (const { id, friend, me, scores, pending, gear } of data.friends) {
      const row = element('button', '')
      row.onclick = () => navigate(id)
      const icon = avatar(gear)
      const name = element('strong', friend)
      name.append(element('small', 'Ты у друга ' + scores[me] + '%'))
      if (pending) name.append(element('em', 'Решить спор'))
      const value = element('b', scores[1 - me] + '%')
      value.append(element('small', 'У тебя'))
      row.append(icon, name, value)
      $('friends').append(row)
    }
    return
  }
  document.querySelector('section').prepend(cats)
  const { me, scores, events, friend } = pair
  const score = scores[1 - me]
  const [rank, style] = mood(score)
  cats.setAttribute('class', style)
  $('who').textContent = friend + ' у тебя'
  $('score').textContent = score + '%'
  $('score').style.fontSize =
    score.length > 3 ? Math.max(19, Math.floor(310 / score.length)) + 'px' : ''
  $('mine').textContent = scores[me] + '%'
  $('rank').textContent = rank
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
    if (event.status === 'forgiven') amount.className = 'cancelled'
    $('history').append(row)
    if (event.amount >= 0) continue
    const dispute = element('div', event.appeal ? 'Протест · ' + event.appeal : '')
    dispute.className = 'dispute'
    const button = (label, fn) => {
      const b = element('button', label)
      b.onclick = fn
      dispute.append(b)
    }
    const id = event.id
    if (!event.status && event.by !== me)
      button('Оспорить', () =>
        dialog('Оспорить ' + event.amount + '%', 'Почему ты против?', 'Отправить', (reason) =>
          refresh({ action: 'appeal', reason, id }),
        ),
      )
    else if (event.status === 'open' && event.by === me) {
      dispute.append(element('br', ''))
      button('Помиловать', () => run(() => refresh({ action: 'forgiven', id })))
      button('Оставить в силе', () => run(() => refresh({ action: 'kept', id })))
    } else if (event.status)
      dispute.append(
        element(
          'small',
          { open: 'Ждём решения', kept: 'Минус в силе', forgiven: 'Минус отменён' }[event.status],
        ),
      )
    if (dispute.textContent) $('history').append(dispute)
  }
}
async function refresh(body) {
  const current = ++revision
  const data = await request(body)
  if (current !== revision) return
  $('error').textContent = ''
  $('retry').hidden = true
  const snapshot = JSON.stringify(data)
  if (snapshot !== state) {
    state = snapshot
    render(data)
  }
}
async function run(fn) {
  if (busy) return
  busy = true
  $('send').disabled = true
  try {
    await fn()
  } catch (error) {
    $($('modal').open ? (form.hidden ? 'inviteError' : 'warning') : 'error').textContent =
      error.message
  } finally {
    busy = false
    $('send').disabled = false
  }
}
function navigate(id) {
  if (busy) return
  const prev = active
  run(async () => {
    active = id
    try {
      await refresh()
      window.scrollTo(0, 0)
    } catch (e) {
      active = prev
      throw e
    }
  })
}
function dialog(title, label, send, callback, score = false) {
  if (busy) return
  $('rotate').hidden = true
  $('inviteError').textContent = ''
  $('demoContract').hidden = true
  form.reset()
  $('guest').hidden = true
  $('reason').parentElement.hidden = false
  form.hidden = false
  $('link').hidden = true
  $('title').textContent = title
  $('number').hidden = $('amount').disabled = $('optional').hidden = !score
  $('reason').required = !score
  $('reason').placeholder = score ? 'Например, скинул годный мем' : ''
  $('reason').maxLength = ['Название', 'Имя'].includes(label) ? 40 : 120
  $('label').textContent = label
  $('warning').textContent = ''
  $('send').textContent = send
  submit = callback
  $('modal').showModal()
  $(score ? 'amount' : 'reason').focus()
}
form.onsubmit = (e) => {
  e.preventDefault()
  run(async () => {
    const reason = $('reason').value.trim()
    if ($('reason').required && !reason) throw Error('Заполни поле')
    await submit(reason)
    $('modal').close()
  })
}
$('modal').oncancel = (e) => {
  if (busy || joining) e.preventDefault()
}
$('close').onclick = () => {
  if (!busy) $('modal').close()
}
for (const sign of [-1, 1]) {
  const b = $(sign === 1 ? 'plus' : 'minus')
  b.disabled = false
  b.onclick = () => {
    const id = randomId()
    dialog(
      sign === 1 ? 'Плюс в дружбу' : 'Минус в дружбу',
      'За что?',
      'Записать',
      (reason) =>
        refresh({ action: 'score', id, amount: sign * Number($('amount').value), reason }),
      true,
    )
  }
}
$('peer').onclick = () => {
  if (roomId) {
    roomId = 0
    window.scrollTo(0, 0)
    return render(latest)
  }
  if (!active && demo) sample.user = (sample.user + 1) % sample.names.length
  navigate(0)
}
$('add').onclick = () => {
  if (demo) {
    dialog('Новый друг', 'Имя', 'Добавить', (name) => {
      sample.pairs.push({ members: [sample.user, sample.names.push(name) - 1], events: [] })
      return refresh()
    })
    return previewDemo()
  }
  invitation()
}
let currentInvite
function makeContract(group, funny) {
  const room = latest.groups.find((g) => g.id === group)
  const defs = document.querySelector('#cats defs').innerHTML
  return contract(
    {
      name: latest.name,
      gear: latest.gear,
      room: room?.name,
      members: room?.members.length,
      funny,
    },
    defs,
  )
}
function previewDemo(group) {
  const img = $('demoContract')
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(makeContract(group, false).svg)
  img.hidden = false
}
function previewContract() {
  const { group, funny } = currentInvite
  $('delivery').textContent = 'Бот пришлёт тебе копию и откроет выбор чата.'
  $('share').onclick = sendCard
  $('share').textContent = 'Отправить карточку'
  const card = makeContract(group, funny)
  $('contract').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(card.svg)
  $('contract').alt = card.text
  $('variant').textContent = funny ? 'Вернуть условия' : 'Другие условия'
}
$('variant').onclick = () => {
  if (busy) return
  currentInvite.funny = !currentInvite.funny
  previewContract()
}
function invitation(group, rotate = false) {
  run(async () => {
    const { invite } = await request({ action: rotate ? 'rotateInvite' : 'invite', group })
    currentInvite = { group, funny: false }
    previewContract()
    $('story').hidden = !telegram || !tg?.isVersionAtLeast?.('7.8') || !tg.shareToStory
    $('link').querySelector('h2').textContent = group ? 'Пригласить в группу' : 'Ссылка для друзей'
    $('inviteError').textContent = ''
    $('inviteInfo').textContent = group
      ? 'Ссылка бессрочная. Новые участники увидят всю историю группы.'
      : 'Одна ссылка для всех друзей. С каждым будет свой счёт.'
    $('rotate').hidden =
      !!group && latest.groups.find((g) => g.id === group)?.members[0]?.id !== latest.uid
    $('rotate').textContent = 'Заменить ссылку'
    $('rotate').onclick = () => {
      $('inviteInfo').textContent =
        'Старая ссылка перестанет работать. Уже добавленные участники и история сохранятся.'
      $('rotate').textContent = 'Подтвердить замену'
      $('rotate').onclick = () => invitation(group, true)
    }
    form.hidden = true
    $('link').hidden = false
    $('chatInvite').hidden = !telegram
    $('url').value = telegram ? invite : location.origin + '/#join-' + invite
    $('copy').textContent = 'Скопировать'
    if (!$('modal').open) $('modal').showModal()
  })
}
$('plainShare').onclick = () => {
  const { group, funny } = currentInvite
  const text = makeContract(group, funny).text.replace(' ↓', ' ↑')
  tg.openTelegramLink(
    'https://t.me/share/url?url=' +
      encodeURIComponent($('url').value) +
      '&text=' +
      encodeURIComponent(text),
  )
}
$('story').onclick = () =>
  run(async () => {
    const { group, funny } = currentInvite
    const link = $('url').value
    const card = makeContract(group, funny)
    const data = await request({ action: 'prepareInvite', group, funny, story: true, link })
    tg.shareToStory(data.photoUrl, {
      text: card.caption + '\n' + link,
      widget_link: { url: link, name: card.button },
    })
  })
function sendCard() {
  return run(async () => {
    const invite = currentInvite
    const { group, funny } = invite
    const link = $('url').value
    const fallback = 'Карточка в чате с ботом. Перешли её другу оттуда.'
    const status = $('delivery')
    const button = $('share')
    button.disabled = true
    status.textContent = 'Готовлю карточку…'
    try {
      invite.prepared ??= {}
      let data = invite.prepared[funny]
      if (!data || data.until < Date.now()) {
        data = await request({ action: 'sendInvite', group, funny, link })
        invite.prepared[funny] = { ...data, until: Date.now() + 60000 }
      }
      status.textContent = fallback
      button.textContent = 'Выбрать чат'
      if (!data.messageId || !tg.shareMessage || !tg.isVersionAtLeast?.('8.0')) {
        button.textContent = 'Открыть чат с ботом'
        button.onclick = () => tg.close()
        return
      }
      try {
        tg.shareMessage(data.messageId, (ok) => {
          if (currentInvite === invite && currentInvite.funny === funny)
            status.textContent = ok ? 'Приглашение отправлено!' : fallback
        })
      } catch {
        status.textContent = fallback
      }
    } catch (error) {
      status.textContent = error.message.includes('недействительно')
        ? error.message
        : 'Не удалось подтвердить отправку. Проверь чат с ботом или отправь текстом.'
    } finally {
      button.disabled = false
    }
  })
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
for (const b of document.querySelectorAll('nav button'))
  b.onclick = () => {
    if (busy) return
    tab = b.dataset.tab
    render(latest)
  }
if (joining) {
  $('close').hidden = true
  dialog('Принять приглашение', 'Имя', 'Подружиться', async (name) => {
    const data = await request({ action: 'join', code: hash.slice(5), name })
    if (data.room) sessionStorage.groupJoined = '1'
    location.replace('/#' + data.token)
  })
  if (token)
    request()
      .then((data) => {
        $('reason').value = data.name
        $('reason').readOnly = true
      })
      .catch(() => {
        token = ''
      })
} else {
  if (!telegram && token)
    try {
      await request()
      localStorage.friendKey = token
    } catch {}
  try {
    if (sessionStorage.groupJoined) {
      tab = 'groups'
      sessionStorage.removeItem('groupJoined')
    }
  } catch {}
  async function poll() {
    if ((document.hidden && !demo) || busy || polling) return
    polling = true
    $('retry').disabled = true
    try {
      await refresh()
    } catch (e) {
      $('error').textContent = e.message
      $('retry').hidden = !!latest
    } finally {
      polling = false
      $('retry').disabled = false
    }
  }
  if (!demo) {
    $('error').textContent = 'Загружаем данные…'
    $('retry').onclick = poll
    window.addEventListener('online', poll)
    document.addEventListener('visibilitychange', poll)
    setInterval(poll, 3000)
  }
  await poll()
}

function dress(node, gear = {}, base = '#fffdf8') {
  node.replaceChildren()
  for (const item of ['cat', gear.neck, gear.head, gear.eyes]) {
    if (!item) continue
    const part = document.createElementNS('http://www.w3.org/2000/svg', 'use')
    part.setAttribute('href', '#' + item)
    part.setAttribute('stroke', '#20192c')
    part.setAttribute('stroke-width', '3')
    part.setAttribute('stroke-linejoin', 'round')
    part.setAttribute(
      'fill',
      gear.fur === 'mint' ? '#86e5cd' : gear.fur === 'gold' ? '#ffbf54' : base,
    )
    node.append(part)
  }
}
function avatar(gear) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '8 0 154 145')
  svg.setAttribute('aria-hidden', 'true')
  dress(svg, gear)
  return svg
}
function control(text, click, style = '') {
  const b = element('button', text)
  b.className = style
  b.onclick = click
  return b
}
function showCloset({ progress, gear }) {
  const root = $('closet')
  const unlocked = rewards.filter((r, i) => progress[i] >= r[5]).length
  const hero = avatar(gear)
  hero.id = 'preview'
  root.replaceChildren(hero, element('h2', 'Достижения · ' + unlocked + ' из ' + rewards.length))
  const list = element('div', '')
  list.className = 'sheet'
  rewards.forEach(([item, slot, title, goal, label, max], i) => {
    const available = progress[i] >= max
    const equipped = gear[slot] === item
    const row = control('', () => run(() => refresh({ action: 'equip', item })), 'reward')
    row.disabled = !available
    row.setAttribute('aria-pressed', String(equipped))
    const info = element('strong', title)
    info.append(element('small', goal), element('small', label))
    row.append(
      avatar({ [slot]: item }),
      info,
      element('b', available ? (equipped ? 'Снять' : 'Надеть') : progress[i] + ' / ' + max),
    )
    list.append(row)
  })
  root.append(list)
}
function showGroups(data) {
  const root = $('groups')
  const group = data.groups.find((g) => g.id === roomId)
  root.replaceChildren()
  if (!group) {
    root.append(element('h2', 'Мои группы'))
    if (!data.groups.length)
      root.append(element('p', 'Создай группу и пригласи друзей. У каждого будет по 100%.'))
    for (const g of data.groups) {
      const b = control(
        '',
        () => {
          roomId = g.id
          chosen = undefined
          render(data)
        },
        'groupCard',
      )
      const faces = element('div', '')
      for (const m of g.members.slice(0, 3)) faces.append(avatar(m.gear))
      const text = element('strong', g.name)
      text.append(element('small', 'Участников · ' + g.members.length))
      b.append(faces, text, element('b', '›'))
      root.append(b)
    }
    root.append(
      control(
        '＋ Создать группу',
        () =>
          dialog('Новая группа', 'Название', 'Создать', (name) =>
            refresh({ action: 'createGroup', name }),
          ),
        'wide',
      ),
    )
    return
  }
  const { members, id, events } = group
  const member = (uid) => members.find((m) => m.id === uid)
  const target = member(chosen) || members.find((m) => m.id !== data.uid)
  chosen = target?.id
  root.append(element('h2', group.name))
  const sheet = element('div', '')
  sheet.className = 'sheet'
  for (const m of members) {
    const self = m.id === data.uid
    const row = control(
      '',
      () => {
        chosen = m.id
        render(data)
      },
      'participant',
    )
    row.disabled = self
    row.setAttribute('aria-pressed', String(chosen === m.id))
    row.append(avatar(m.gear), element('strong', self ? 'Ты' : m.name), element('b', m.score + '%'))
    sheet.append(row)
  }
  root.append(sheet)
  root.append(
    control(
      '＋ Пригласить в группу',
      () => {
        if (!demo) return invitation(id)
        dialog('В группу', 'Имя', 'Добавить', () =>
          refresh({ action: 'guest', target: Number($('guest').value), group: id }),
        )
        previewDemo(id)
        $('reason').parentElement.hidden = true
        $('reason').required = false
        $('guest').hidden = false
        $('guest').replaceChildren()
        sample.names.forEach((name, i) => {
          if (!member(i)) $('guest').add(new Option(name, i))
        })
        if (!$('guest').length) {
          $('warning').textContent = 'Все игроки демо уже здесь.'
          $('send').disabled = true
        }
      },
      'inviteGroup',
    ),
  )
  if (target) {
    const actions = element('div', '')
    actions.className = 'actions'
    for (const sign of [-1, 1]) {
      const label = sign > 0 ? '＋ Плюс' : '− Минус'
      actions.append(
        control(
          label,
          () => {
            const eventId = randomId()
            dialog(
              label + ' · ' + target.name,
              'За что?',
              'Записать',
              (reason) =>
                refresh({
                  action: 'groupScore',
                  group: id,
                  id: eventId,
                  amount: sign * Number($('amount').value),
                  target: target.id,
                  reason,
                }),
              true,
            )
          },
          sign > 0 ? 'positive' : 'negative',
        ),
      )
    }
    root.append(actions)
  }
  root.append(element('h2', 'История группы'))
  if (!events.length) root.append(element('p', 'Здесь появятся плюсы и минусы участников.'))
  for (const e of events) {
    const author = member(e.by)
    const card = element('div', '')
    card.className = 'entry'
    const label = (uid) => (uid === data.uid ? 'Ты' : member(uid).name)
    const info = element('div', '')
    info.append(
      element('strong', label(e.by) + ' → ' + label(e.target)),
      element('div', e.reason || 'Ты прекрасно знаешь почему'),
      element(
        'small',
        new Date(e.time).toLocaleString('ru', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
      ),
    )
    const amount = element('b', (e.amount > 0 ? '+' : '') + e.amount + '%')
    amount.className = e.amount > 0 ? 'positive' : 'negative'
    card.append(avatar(author.gear), info, amount)
    root.append(card)
  }
}
