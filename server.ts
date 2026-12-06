import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { timingSafeEqual } from 'node:crypto'
import QRCode from 'qrcode'

const directory = process.env.DATA_DIR || 'data'
await mkdir(directory, { recursive: true })
const db = new DatabaseSync(directory + '/event.db')
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS attendees (
    code TEXT PRIMARY KEY, name TEXT NOT NULL, team TEXT NOT NULL, checked_in_at TEXT
  ) STRICT;
`)
const seed = db.prepare('INSERT OR IGNORE INTO attendees (code, name, team) VALUES (?, ?, ?)')
if (!process.env.STAFF_KEY) {
  for (const [code, name, team] of [
    ['HD-101', 'Aarav Mehta', 'Byte Brigade'],
    ['HD-102', 'Maya Shah', 'Pixel Forge'],
    ['HD-103', 'Neha Rao', 'Runtime Rebels'],
    ['HD-104', 'Arjun Das', 'Stack Society'],
    ['HD-105', 'Isha Patel', 'Pixel Forge'],
    ['HD-106', 'Rohan Sen', 'Byte Brigade'],
  ]) seed.run(code, name, team)
}
if (process.argv[2] === '--import') {
  const rows = JSON.parse(await readFile(process.argv[3], 'utf8'))
  if (!Array.isArray(rows) || rows.some(row => !row ||
    typeof row.code !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(row.code) ||
    typeof row.name !== 'string' || !row.name.trim() || typeof row.team !== 'string')) {
    throw new Error('Expected an array of attendees with valid code, name and team fields.')
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const insert = db.prepare('INSERT INTO attendees (code, name, team) VALUES (?, ?, ?)')
    for (const row of rows) insert.run(row.code, row.name, row.team)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  db.close()
  process.exit(0)
}
const files = new Map([
  ['/', ['public/index.html', 'text/html']],
  ['/style.css', ['public/style.css', 'text/css']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/jsQR.js', ['node_modules/jsqr/dist/jsQR.js', 'text/javascript']],
])
const staffKey = process.env.STAFF_KEY
const attendees = db.prepare('SELECT * FROM attendees ORDER BY checked_in_at DESC, name')
const find = db.prepare('SELECT * FROM attendees WHERE code = ?')
const checkIn = db.prepare(`
  UPDATE attendees SET checked_in_at = ? WHERE code = ? AND checked_in_at IS NULL RETURNING *
`)
const port = Number(process.env.PORT || 3000)
createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }
  const path = req.url?.split('?')[0] || '/'
  try {
    if (req.method === 'GET' && files.has(path)) {
      const [file, type] = files.get(path)!
      const content = await readFile(file)
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
      return res.end(content)
    }
    if (staffKey) {
      const expected = Buffer.from('Bearer ' + staffKey)
      const supplied = Buffer.from(req.headers.authorization || '')
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
        return send(401, { message: 'Enter the event’s staff access key.' })
      }
    }
    if (req.method === 'GET' && path === '/api/attendees') {
      return send(200, { attendees: attendees.all(), event: process.env.EVENT_NAME || 'Campus Hackathon' })
    }
    if (req.method === 'GET' && path === '/api/sample' && !staffKey) {
      const png = await QRCode.toBuffer('HD-101', { width: 220, margin: 2 })
      res.writeHead(200, { 'Content-Type': 'image/png' })
      return res.end(png)
    }
    if (req.method === 'POST' && path === '/api/check-in') {
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 2048) return send(413, { message: 'Request is too large.' })
      }
      let code: unknown
      try { code = JSON.parse(body)?.code } catch { return send(400, { message: 'Invalid request.' }) }
      if (typeof code !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(code)) {
        return send(400, { message: 'Enter a valid pass code.' })
      }
      const attendee = checkIn.get(new Date().toISOString(), code)
      if (attendee) return send(200, { message: attendee.name + ' checked in.', attendee })
      const existing = find.get(code)
      if (existing) return send(409, { message: existing.name + ' is already checked in.' })
      return send(404, { message: 'No attendee matches that pass.' })
    }
    return send(404, { message: 'Page not found.' })
  } catch (error) {
    console.error(error)
    return send(500, { message: 'Server error. Try again.' })
  }
}).listen(port, '0.0.0.0', () => console.log('Check-in desk listening on port ' + port))
