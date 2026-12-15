import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

test('Два независимых счёта, повторная отправка и сохранение', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'friend-'))
  t.after(() => rmSync(dir, { recursive: true }))
  process.env.DATA_FILE = join(dir, 'data.json')
  const { server } = await import('./server.js')
  const read = () => JSON.parse(readFileSync(process.env.DATA_FILE))
  const [a, b] = read().keys
  async function call(authorization, amount) {
    const req = Readable.from([JSON.stringify({ id: '1234567890123456', amount, reason: 'мем' })])
    Object.assign(req, {
      headers: { authorization },
      url: '/api',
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
  assert.equal((await call(a)).invite, b)
  assert.equal((await call(b)).invite, undefined)
  assert.equal(await call(a, 0), 400)
  assert.deepEqual((await call(a, 12)).scores, ['100', '112'])
  assert.deepEqual((await call(a, 12)).scores, ['100', '112'])
  assert.deepEqual((await call(b, -105)).scores, ['-5', '112'])
  assert.deepEqual((await call(a)).events, read().events)
  assert.equal(read().events.length, 2)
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
