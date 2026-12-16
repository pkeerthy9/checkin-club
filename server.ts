import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { readFile, mkdir, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { timingSafeEqual } from 'node:crypto'
import { handleApi } from './api.js'

const directory = process.env.DATA_DIR || 'data'
const adminKey = process.env.ADMIN_KEY || process.env.STAFF_KEY
if (!adminKey || adminKey.length < 24) {
  throw new Error('Set ADMIN_KEY to a private random value of at least 24 characters.')
}
const expected = Buffer.from('Bearer ' + adminKey)
await mkdir(directory, { recursive: true })
const db = new DatabaseSync(directory + '/event.db')
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
const migrations = (await readdir('db')).filter(file => /^\d+_.*\.sql$/.test(file)).sort()
for (const file of migrations) {
  const version = Number(file.split('_', 1)[0])
  const sql = await readFile('db/' + file, 'utf8')
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!db.prepare('SELECT version FROM schema_migrations WHERE version = ?').get(version)) {
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(version)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
const query = {
  first: (sql: string, ...args: string[]) => db.prepare(sql).get(...args),
  all: (sql: string, ...args: string[]) => db.prepare(sql).all(...args),
}
const files = new Map([
  ['/', ['public/index.html', 'text/html']],
  ['/demo', ['public/demo.html', 'text/html']],
  ['/demo.js', ['public/demo.js', 'text/javascript']],
  ['/demo-pass.svg', ['public/demo-pass.svg', 'image/svg+xml']],
  ['/style.css', ['public/style.css', 'text/css']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/help.js', ['public/help.js', 'text/javascript']],
  ['/jsQR.js', ['node_modules/jsqr/dist/jsQR.js', 'text/javascript']],
])
const port = Number(process.env.PORT || 3000)
const host = process.env.CHECKIN_HOST || '0.0.0.0'
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  try {
    const path = req.url?.split('?')[0] || '/'
    const asset = files.get(path)
    if (req.method === 'GET' && asset) {
      const [file, type] = asset
      const content = await readFile(file)
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
      return res.end(content)
    }
    const supplied = Buffer.from(req.headers.authorization || '')
    const request = new Request(new URL(req.url || '/', 'http://localhost'), {
      method: req.method,
      headers: req.headers as Record<string, string>,
      ...(req.method === 'POST' ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
    })
    const response = await handleApi(request, {
      query,
      isAdmin: expected.length === supplied.length && timingSafeEqual(expected, supplied),
      event: process.env.EVENT_NAME,
    })
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    console.error(error)
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ message: 'Server error. Try again.' }))
  }
})
server.listen(port, host, () => console.log('Check-in desk listening on port ' + (server.address() as AddressInfo).port))
