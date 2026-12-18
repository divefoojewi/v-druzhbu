import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, existsSync } from 'node:fs'
import { scores, change, social, groupName } from './public/game.js'

const key = () => randomBytes(24).toString('hex')
export function openStore(file, telegram) {
  const db = new DatabaseSync(file + '.sqlite')
  chmodSync(file + '.sqlite', 0o600)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function add(name, auth = key()) {
    return run('INSERT INTO users(name,auth) VALUES(?,?)', name, auth).lastInsertRowid
  }
  function pair(a, b, events = []) {
    return run('INSERT INTO pairs(a,b,events) VALUES(?,?,?)', a, b, JSON.stringify(events))
      .lastInsertRowid
  }
  function invite(uid, code = key(), reserved = null) {
    run('DELETE FROM invites WHERE expires < ?', Date.now())
    run(
      'INSERT INTO invites VALUES(?,?,?,?)',
      code,
      uid,
      reserved,
      reserved ? Number.MAX_SAFE_INTEGER : Date.now() + 86400000,
    )
    return code
  }
  transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, auth TEXT UNIQUE);
   CREATE TABLE IF NOT EXISTS pairs(id INTEGER PRIMARY KEY,a INTEGER REFERENCES users,b INTEGER REFERENCES users,events TEXT,CHECK(a<>b));
   CREATE UNIQUE INDEX IF NOT EXISTS friends ON pairs(min(a,b),max(a,b));
   CREATE INDEX IF NOT EXISTS first_user ON pairs(a);
   CREATE INDEX IF NOT EXISTS second_user ON pairs(b);
   CREATE TABLE IF NOT EXISTS invites(code TEXT PRIMARY KEY,owner INTEGER,reserved INTEGER,expires INTEGER);
   CREATE TABLE IF NOT EXISTS profiles(uid INTEGER PRIMARY KEY REFERENCES users, value TEXT);
   CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY,name TEXT,members TEXT,events TEXT);
   CREATE TABLE IF NOT EXISTS room_links(code TEXT PRIMARY KEY,room INTEGER REFERENCES rooms,expires INTEGER);
   CREATE TABLE IF NOT EXISTS releases(version TEXT PRIMARY KEY, last_id INTEGER, max_id INTEGER);
   CREATE TABLE IF NOT EXISTS config(mode INTEGER);`)
    const config = get('SELECT * FROM config')
    if (config) {
      if (config.mode !== Number(telegram)) throw Error('Проверь режим запуска и DATA_FILE')
      return
    }
    if (existsSync(file)) {
      const { keys, players, events } = JSON.parse(readFileSync(file))
      if (!Array.isArray(events) || keys?.length !== 2 || (telegram && !players))
        throw Error('Проверь данные пары')
      const ids = keys.map((k, i) =>
        add(players?.[i]?.name || 'Игрок ' + (i + 1), telegram ? String(players[i]?.id || k) : k),
      )
      pair(...ids, events)
      if (telegram)
        keys.forEach((k, i) => {
          if (!players[i]) invite(ids[1 - i], k, ids[i])
        })
    } else if (!telegram) add('Игрок 1')
    run('INSERT INTO config VALUES(?)', Number(telegram))
  })
  const user = (auth) => get('SELECT * FROM users WHERE auth=?', String(auth))
  const byId = (id) => get('SELECT * FROM users WHERE id=?', id)
  function nextRecipient(version) {
    return transaction(() => {
      // Freeze the audience on the first launch, even if the database is empty.
      run('INSERT OR IGNORE INTO releases SELECT ?, 0, coalesce(max(id),0) FROM users', version)
      const person = get(
        `SELECT id,auth FROM users JOIN releases ON version=?
         WHERE id>last_id AND id<=max_id AND auth GLOB '[1-9]*'
         AND auth NOT GLOB '*[^0-9]*' AND length(auth)<=16 ORDER BY id LIMIT 1`,
        version,
      )
      if (!person) return
      // Claim before sending so a restart cannot repeat a delivered message.
      run('UPDATE releases SET last_id=? WHERE version=?', person.id, version)
      return person.auth
    })
  }
  function roomInvite(uid, id) {
    if (
      !get(
        'SELECT id FROM rooms WHERE id=? AND ? IN (SELECT value FROM json_each(members))',
        id,
        uid,
      )
    )
      return
    const code = key()
    run('DELETE FROM room_links WHERE expires<?', Date.now())
    run('INSERT INTO room_links VALUES(?,?,?)', code, id, Date.now() + 86400000)
    return code
  }
  function join(auth, name, code) {
    return transaction(() => {
      const link =
        code && get('SELECT * FROM invites WHERE code=? AND expires>=?', code, Date.now())
      const room =
        code &&
        get(
          'SELECT rooms.* FROM rooms JOIN room_links ON room=rooms.id WHERE code=? AND expires>=?',
          code,
          Date.now(),
        )
      let person = auth && user(auth)
      if (!telegram && !link && !room) return {}
      if (!person) {
        if (link?.reserved) {
          run('UPDATE users SET auth=?,name=? WHERE id=?', auth, name, link.reserved)
          person = byId(link.reserved)
        } else person = byId(add(name, auth || key()))
      }
      if (room) {
        const members = JSON.parse(room.members)
        if (!members.includes(person.id)) {
          members.push(person.id)
          run('UPDATE rooms SET members=? WHERE id=?', JSON.stringify(members), room.id)
          run('DELETE FROM room_links WHERE code=?', code)
        }
        return { person, room: room.name }
      }
      if (!link || link.owner === person.id || (link.reserved && person.id !== link.reserved))
        return { person }
      const owner = byId(link.owner)
      const existing = get(
        'SELECT id FROM pairs WHERE (a=? AND b=?) OR (a=? AND b=?)',
        owner.id,
        person.id,
        person.id,
        owner.id,
      )
      run('DELETE FROM invites WHERE code=?', code)
      return {
        person,
        owner,
        created: !existing || !!link.reserved,
        pair: existing?.id || pair(owner.id, person.id),
      }
    })
  }
  function view(uid, id, body) {
    const personal = []
    const profileFor = (m) =>
      JSON.parse(get('SELECT value FROM profiles WHERE uid=?', m)?.value || '{"gear":{}}')
    const profile = profileFor(uid)
    const extra = ['createGroup', 'groupScore', 'equip'].includes(body?.action)
    if (extra && id) throw Error('Открой список')
    if (body?.action === 'createGroup')
      run(
        'INSERT INTO rooms(name,members,events) VALUES(?,?,?)',
        groupName(body.name),
        JSON.stringify([uid]),
        '[]',
      )
    const rooms = db
      .prepare(
        'SELECT * FROM rooms WHERE ? IN (SELECT value FROM json_each(members)) ORDER BY id DESC',
      )
      .all(uid)
      .map((r) => ({ ...r, members: JSON.parse(r.members), events: JSON.parse(r.events) }))
    const rows = db.prepare('SELECT * FROM pairs WHERE a=? OR b=? ORDER BY id DESC').all(uid, uid)
    let selected, notification
    const friends = rows.map((row) => {
      const me = Number(row.b === uid)
      const friend = byId(me ? row.a : row.b)
      const events = JSON.parse(row.events)
      let message
      if (row.id === id && body && !extra) {
        message = change(events, me, body)
        if (message) run('UPDATE pairs SET events=? WHERE id=?', JSON.stringify(events), id)
      }
      personal.push({ events, me })
      const summary = {
        id: row.id,
        friend: friend.name,
        gear: profileFor(friend.id).gear,
        me,
        scores: scores(events),
        pending: events.some((e) => e.status === 'open' && e.by === me),
      }
      if (row.id === id) selected = { ...summary, events }
      if (message)
        notification = {
          to: friend.auth,
          text:
            byId(uid).name + ' · ' + message + '\nТвой счёт теперь ' + summary.scores[1 - me] + '%',
        }
      return summary
    })
    const { message, ...features } = social(
      uid,
      rooms,
      profile,
      (m) => ({ name: byId(m).name, gear: m === uid ? profile.gear : profileFor(m).gear }),
      personal,
      body,
    )
    if (message) {
      const room = rooms.find((r) => r.id === body.group)
      run('UPDATE rooms SET events=? WHERE id=?', JSON.stringify(room.events), room.id)
      notification = {
        to: byId(body.target).auth,
        text: room.name + ' · ' + byId(uid).name + ' · ' + message,
      }
    }
    if (body?.action === 'equip')
      run(
        'INSERT OR REPLACE INTO profiles VALUES(?,?)',
        uid,
        JSON.stringify({ gear: profile.gear }),
      )
    return { data: { ...features, friends, selected, name: byId(uid).name }, notification, extra }
  }
  return { user, byId, join, invite, roomInvite, view, nextRecipient, close: () => db.close() }
}
