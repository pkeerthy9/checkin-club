import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'

test('campus rehearsal keeps attendance correct with overlapping check-ins', { timeout: 15000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'checkin-rehearsal-'))
  const admin = crypto.randomUUID()
  const server = spawn(process.execPath, ['server.ts'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, DATA_DIR: directory, ADMIN_KEY: admin, PORT: '0', CHECKIN_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const output = createInterface({ input: server.stdout })
  t.after(async () => {
    output.close()
    if (server.exitCode === null && server.signalCode === null && server.pid) {
      const stopped = once(server, 'exit')
      server.kill()
      await stopped
    }
    await rm(directory, { recursive: true, force: true })
  })

  const [ready] = await Promise.race([
    once(output, 'line', { signal: AbortSignal.timeout(5000) }),
    once(server, 'exit').then(([code]) => { throw new Error('Local server exited with code ' + code) }),
  ])
  const port = /^Check-in desk listening on port (\d+)$/.exec(ready)?.[1]
  assert.ok(port, 'Local server announced its port')
  const url = 'http://127.0.0.1:' + port + '/api/'
  const request = (route, body, token) => fetch(url + route, {
    method: body ? 'POST' : 'GET',
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  })

  const submission = await request('events', {
    name: 'Campus rehearsal', eventDate: '2099-05-05', eventTime: '10:00',
    timeZone: 'Asia/Kolkata', venue: 'Practice hall', description: 'Synthetic test event',
    contact: 'organizer@example.test',
  })
  assert.equal(submission.status, 201)
  const { event, organizerKey } = await submission.json()
  const query = '?event=' + event.id
  assert.equal((await request('admin/moderation' + query, { status: 'published' }, admin)).status, 200)

  const participant = number => ({
    name: 'Test attendee ' + number,
    email: 'attendee-' + number + '@example.test',
  })
  const passes = []
  for (let offset = 0; offset < 60; offset += 10) {
    const batch = await Promise.all(Array.from({ length: 10 }, async (_, index) => {
      const response = await request('register' + query, participant(offset + index))
      assert.equal(response.status, 201)
      return (await response.json()).code
    }))
    passes.push(...batch)
  }
  assert.equal(new Set(passes).size, 60)
  assert.equal((await request('register' + query, participant(0))).status, 409)

  for (let offset = 0; offset < 45; offset += 5) {
    const arrivals = passes.slice(offset, offset + 5)
    const outcomes = await Promise.all(arrivals.map(async code => {
      const attempts = await Promise.all([
        request('check-in' + query, { code }, admin),
        request('check-in' + query, { code }, admin),
      ])
      return attempts.map(response => response.status).sort()
    }))
    for (const statuses of outcomes) assert.deepEqual(statuses, [200, 409])
  }

  const report = await request('organizer/report', null, organizerKey)
  assert.equal(report.status, 200)
  assert.match(await report.text(), /\r\n60,45,15,/)
  t.diagnostic('60 unique passes, 45 recorded arrivals, 45 rejected repeat scans, 15 expected attendees.')
})
