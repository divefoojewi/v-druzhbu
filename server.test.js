import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

test('Два независимых счёта, повторная отправка и сохранение', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'friend-'))
  t.after(() => rmSync(dir, { recursive: true }))
  process.env.DATA_FILE = join(dir, 'data.json')
  const [a, b] = ['playerA', 'playerB']
  writeFileSync(process.env.DATA_FILE, JSON.stringify({ keys: [a, b], events: [] }))
  const { server } = await import('./server.js')
  async function call(authorization, amount, pair = 1) {
    const body =
      typeof amount === 'object'
        ? amount
        : { action: 'score', id: '1234567890123456', amount, reason: 'мем' }
    const req = Readable.from([JSON.stringify(body)])
    Object.assign(req, {
      headers: { authorization },
      url: '/api?pair=' + pair,
      method: amount === undefined ? 'GET' : 'POST',
    })
    let status = 200,
      result
    await server.listeners('request')[0](req, {
      setHeader() {},
      writeHead(code) {
        status = code
        return this
      },
      end(body) {
        result = body ? JSON.parse(body) : status
      },
    })
    return result
  }
  assert.equal(await call('wrong'), 401)
  assert.equal(await call(a, 0), 400)
  assert.deepEqual((await call(a, 12)).selected.scores, ['100', '112'])
  assert.deepEqual((await call(a, 12)).selected.scores, ['100', '112'])
  assert.deepEqual((await call(b, -105)).selected.scores, ['-5', '112'])
  assert.equal((await call(a)).selected.events.length, 2)
  const { invite } = await call(b, { action: 'invite' })
  const joinBody = { action: 'join', code: invite, name: 'Коля' }
  const { token: c, pair } = await call('', joinBody)
  assert.equal((await call(b, { action: 'invite' })).invite, invite)
  assert.equal((await call(c, joinBody)).pair, pair)
  const other = await call('', { ...joinBody, name: 'Миша' })
  assert.notEqual(other.pair, pair)
  assert.equal(await call(other.token, undefined, pair), 404)
  const replacement = await call(b, { action: 'rotateInvite' })
  assert.notEqual(replacement.invite, invite)
  assert.equal(await call('', joinBody), 409)
  assert.equal(await call(c), 404)
  assert.equal(await call(a, 123, pair), 404)
  assert.equal((await call(b)).friends.length, 3)
  assert.deepEqual((await call(c, 5, pair)).selected.scores, ['105', '100'])
  assert.deepEqual((await call(b)).selected.scores, ['-5', '112'])
  const id = '1234567890123456'
  const appeal = { action: 'appeal', reason: 'Работал', id }
  assert.equal(await call(b, appeal), 400)
  assert.equal((await call(a, appeal)).selected.pending, false)
  assert.equal((await call(b)).selected.pending, true)
  const pardon = { action: 'forgiven', id }
  assert.equal(await call(a, pardon), 400)
  assert.deepEqual((await call(b, pardon)).selected.scores, ['100', '112'])
  assert.equal(await call(b, pardon), 400)
  const { openStore } = await import('./store.js')
  const store = openStore(process.env.DATA_FILE, false)
  assert.equal(store.view(store.user(a).id, 1).data.selected.events.length, 2)
  store.close()
})

test('Telegram сохраняет пару при миграции и повторном приглашении', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'friend-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'telegram.json')
  const legacy = {
    players: [
      { id: 11, name: 'А' },
      { id: 22, name: 'Б' },
    ],
    keys: ['keyA', 'keyB'],
    events: [{ by: 1, amount: 17 }],
  }
  writeFileSync(file, JSON.stringify(legacy))
  const { openStore } = await import('./store.js')
  const store = openStore(file, true)
  const a = store.user(11),
    b = store.user(22)
  assert.deepEqual(store.view(a.id, 1).data.selected.scores, ['117', '100'])
  assert.equal(store.join('11', 'А', store.invite(b.id)).created, false)
  const code = store.invite(b.id)
  const c = store.join('33', 'В', code)
  assert.equal(c.created, true)
  assert.equal(store.join('44', 'Г', code).owner.id, b.id)
  assert.equal(store.join('33', 'В', code).created, false)
  assert.equal(store.join('22', 'Б', code).owner, undefined)
  assert.equal(store.view(c.person.id, 1).data.selected, undefined)
  assert.equal(store.view(a.id, 1).data.friends.length, 1)
  assert.equal(store.view(b.id, 1).data.friends.length, 3)
  assert.deepEqual(JSON.parse(readFileSync(file)), legacy)
  store.close()
})

test('Telegram проверяет подпись и срок действия', async () => {
  const { identify } = await import('./telegram.js')
  const { createHmac } = await import('node:crypto')
  const secret = createHmac('sha256', 'WebAppData').update('test').digest()
  function auth(time) {
    const data = 'auth_date=' + time + '\nuser={"id":123}'
    const hash = createHmac('sha256', secret).update(data).digest('hex')
    return 'tma ' + data.replace('\n', '&') + '&hash=' + hash
  }
  const valid = auth(Math.floor(Date.now() / 1000))
  assert.equal(identify(valid, 'test'), 123)
  assert.equal(identify(valid.replace('123', '124'), 'test'), undefined)
  assert.equal(identify(auth(100), 'test'), undefined)
})

test('Группа, доступ к истории и награды', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dr-group-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'telegram.json')
  const { openStore } = await import('./store.js')
  let store = openStore(file, true)
  const a = store.join('100', 'А').person.id
  const group = store.view(a, 0, { action: 'createGroup', name: 'Друзья' }).data.groups[0].id
  const code = store.roomInvite(a, group)
  const b = store.join('200', 'Б', code).person.id
  const c = store.join('300', 'В', store.roomInvite(b, group)).person.id
  assert.equal(store.roomInvite(b, group), code)
  assert.equal(store.roomInvite(b, group, true), undefined)
  store.join('300', 'В', code)
  const replacement = store.roomInvite(a, group, true)
  assert.notEqual(replacement, code)
  const outsider = store.join('400', 'Г', code).person.id
  const read = (id, body) => store.view(id, 0, body).data
  assert.equal(read(outsider).groups.length, 0)
  assert.equal(store.roomInvite(outsider, group), undefined)
  assert.equal(read(b).friends.length, 0)
  assert.equal(read(b).groups[0].members.length, 3)
  const score = {
    action: 'groupScore',
    target: b,
    group,
    id: 'abcdefgh12345678',
    amount: -20,
    reason: 'Опоздал',
  }
  assert.throws(() => read(outsider, score))
  assert.throws(() => read(b, score))
  assert.throws(() => read(a, { ...score, target: outsider }))
  assert.throws(() => read(a, { action: 'equip', item: 'shades' }))
  assert.equal(store.view(a, 0, score).notification.to, '200')
  assert.equal(read(a, score).groups[0].events.length, 1)
  assert.equal(read(b).groups[0].members[1].score, '80')
  read(a, { action: 'equip', item: 'shades' })
  store.close()
  store = openStore(file, true)
  assert.equal(store.roomInvite(b, group), replacement)
  assert.equal(read(c).groups[0].members[0].gear.eyes, 'shades')
  const { pair } = store.join('200', 'Б', store.invite(a))
  const pairView = store.view(b, pair).data
  assert.equal(pairView.selected.gear.eyes, 'shades')
  assert.equal(read(b).friends[0].gear.eyes, 'shades')
  assert.deepEqual(read(b).friends[0].scores, ['100', '100'])
  store.close()
})

test('Обновление приходит в личные чаты один раз, с кнопкой приложения', async (t) => {
  const { openStore } = await import('./store.js')
  const { createBot } = await import('./telegram.js')
  const dir = mkdtempSync(join(tmpdir(), 'release-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'telegram.json')
  writeFileSync(
    file,
    JSON.stringify({
      players: [
        { id: 11, name: 'А' },
        { id: 22, name: 'Б' },
      ],
      keys: ['a', 'b'],
      events: [],
    }),
  )
  const messages = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    messages.push({ url, ...JSON.parse(options.body) })
    return { json: async () => ({ ok: true }) }
  })
  const send = async () => {
    const store = openStore(file, true)
    try {
      await createBot('mock', 'https://example.org', store).announce()
      store.join('33', 'В')
    } finally {
      store.close()
    }
  }
  await send()
  await send()
  assert.deepEqual(
    messages.map((m) => m.chat_id),
    [11, 22],
  )
  for (const m of messages) {
    assert.match(m.url, /sendMessage$/)
    assert.match(m.text, /Вышло обновление/)
    assert.equal(m.reply_markup.inline_keyboard[0][0].web_app.url, 'https://example.org/tg')
  }
})

test('Договор сохраняет ссылку, показывает кота и передаёт Telegram JPEG без личной истории', async (t) => {
  const { createBot } = await import('./telegram.js')
  const { contract } = await import('./public/game.js')
  const defs = readFileSync('public/index.html', 'utf8').split('<defs>')[1].split('</defs>')[0]
  const person = { id: 1, auth: '123', name: 'А & Б <кот>' }
  const gear = { neck: 'bow', eyes: 'stars', head: 'sprout' }
  const { svg } = contract({ ...person, gear }, defs)
  assert.match(svg, /А &amp; Б &lt;кот&gt;/)
  assert.match(svg, /xlink:href="#sprout"/)
  const store = {
    view: () => ({
      data: {
        gear,
        groups: [{ id: 2, name: 'Банда', members: [1, 2], events: [{ reason: 'тайна' }] }],
      },
    }),
  }
  const bot = createBot('test', 'https://example.org', store)
  const link = 'https://t.me/test?start=code'
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, ...JSON.parse(options.body) })
    return { json: async () => ({ ok: true, result: { id: 'prepared' } }) }
  })
  for (const group of [undefined, 2]) {
    assert.equal((await bot.prepare(person, link, group, true, defs)).messageId, 'prepared')
    const { url, result, user_id } = sent.at(-1)
    assert.match(url, /savePreparedInlineMessage$/)
    assert.equal(user_id, 123)
    assert.equal(result.type, 'photo')
    assert.doesNotMatch(JSON.stringify(result), /тайна/)
    assert.equal(result.reply_markup.inline_keyboard[0][0].url, link)
    assert.equal(
      result.reply_markup.inline_keyboard[0][0].text,
      group ? 'Вступить в группу' : 'Подписать договор',
    )
    const jpeg = bot.photo(new URL(result.photo_url).pathname)
    assert.equal(jpeg.readUInt16BE(0), 0xffd8)
    assert.ok(jpeg.length < 5000000)
  }
  const story = await bot.prepare(person, link, 2, false, defs, true)
  assert.equal(story.link, link)
  assert.equal(sent.length, 2)
  assert.ok(bot.photo(new URL(story.photoUrl).pathname))
  t.mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER)
  assert.equal(bot.photo(new URL(story.photoUrl).pathname), undefined)
})

test('Отправка загружает фото только в чат отправителя и переиспользует файл Telegram', async (t) => {
  const { createBot } = await import('./telegram.js')
  const store = { view: () => ({ data: { gear: {}, groups: [] } }) }
  const bot = createBot('test', 'https://example.org', store)
  const defs = readFileSync('public/index.html', 'utf8').split('<defs>')[1].split('</defs>')[0]
  const link = 'https://t.me/test?start=sample'
  const calls = []
  let reject = false
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.endsWith('/sendPhoto')) {
      calls.push(body)
      return {
        json: async () => ({
          ok: true,
          result: { photo: [{ file_id: 'small' }, { file_id: 'large' }] },
        }),
      }
    }
    calls.push(JSON.parse(body))
    if (reject) throw Error('offline')
    return { json: async () => ({ ok: true, result: { id: 'shared' } }) }
  })
  const send = () =>
    bot.prepare({ id: 1, auth: '123', name: 'А' }, link, undefined, false, defs, false, true)
  assert.deepEqual(await send(), { saved: true, messageId: 'shared' })
  assert.equal(calls[0].get('chat_id'), '123')
  assert.equal(calls[0].get('photo').type, 'image/jpeg')
  assert.ok(calls[0].get('caption').includes(link))
  assert.equal(calls[1].result.photo_file_id, 'large')
  assert.equal(calls[1].result.photo_url, undefined)
  assert.equal(calls[1].result.reply_markup.inline_keyboard[0][0].url, link)
  reject = true
  assert.deepEqual(await send(), { saved: true })
  assert.equal(calls.length, 4)
})
