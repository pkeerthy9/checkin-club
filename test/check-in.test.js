import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { handleApi } from '../api.js'

test('a pass records one arrival and belongs to one event', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const directory = new URL('../db/', import.meta.url)
  for (const file of readdirSync(directory).sort()) {
    db.exec(readFileSync(new URL(file, directory), 'utf8'))
  }

  const query = {
    first: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
  }
  const request = (route, { body, key, isAdmin = false } = {}) => handleApi(
    new Request(new URL('/api/' + route, 'https://example.test'), {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: key ? { Authorization: 'Bearer ' + key } : undefined,
    }),
    { query, isAdmin },
  )

  const submission = await request('events', { body: {
    name: 'Practice event', eventDate: '2099-04-01', eventTime: '10:00',
    timeZone: 'Asia/Kolkata', venue: 'Campus hall', description: 'Practice',
    contact: 'organizer@example.test',
  } })
  assert.equal(submission.status, 201)
  const { event, organizerKey } = await submission.json()
  const eventQuery = '?event=' + event.id
  assert.equal((await request('admin/moderation' + eventQuery, {
    isAdmin: true, body: { status: 'published' },
  })).status, 200)

  const registration = await request('register' + eventQuery, {
    body: { name: 'Demo participant', email: 'participant@example.test' },
  })
  assert.equal(registration.status, 201)
  const { code } = await registration.json()

  const scan = route => request(route, { isAdmin: true, body: { code } })
  assert.equal((await scan('check-in?event=campus-hackathon')).status, 404)
  assert.equal((await request('check-in' + eventQuery, { body: { code } })).status, 401)
  const scans = await Promise.all([scan('check-in' + eventQuery), scan('check-in' + eventQuery)])
  assert.deepEqual(scans.map(response => response.status).sort(), [200, 409])
  const duplicate = scans.find(response => response.status === 409)
  assert.match((await duplicate.json()).message, /already checked in/)

  const report = await request('organizer/report', { key: organizerKey })
  assert.equal(report.status, 200)
  assert.match(report.headers.get('content-type'), /^text\/csv/)
  const csv = await report.text()
  assert.match(csv, /\r\n1,1,0,/)
  assert.doesNotMatch(csv, /Demo participant|participant@example\.test/)
  assert.equal((await request('organizer/report')).status, 401)
})
