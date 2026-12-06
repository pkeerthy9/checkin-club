import QRCode from 'qrcode/lib/core/qrcode.js'
import svg from 'qrcode/lib/renderer/svg-tag.js'

const json = (status, body) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

async function readBody(request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let body = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 4096) {
      await reader.cancel()
      return null
    }
    body += decoder.decode(value, { stream: true })
  }
  try {
    return JSON.parse(body + decoder.decode())
  } catch {
    return null
  }
}

const field = value => typeof value === 'string' ? value.trim() : ''
const columns = 'code, name, email, team, registered_at, checked_in_at'

export async function handleApi(request, { query, isAdmin, event, hosted }) {
  const path = new URL(request.url).pathname
  if (request.method === 'GET' && path === '/api/event') {
    return json(200, { event, hosted })
  }

  if (request.method === 'POST' && path === '/api/register') {
    const body = await readBody(request)
    const name = field(body?.name)
    const email = field(body?.email).toLowerCase()
    const team = field(body?.team)
    if (!name || name.length > 100 || email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || team.length > 100) {
      return json(400, { message: 'Enter your name and a valid email address. Team name is optional.' })
    }
    const code = crypto.randomUUID()
    const qr = svg.render(QRCode.create(code, { errorCorrectionLevel: 'M' }), { width: 240, margin: 4 })
    const registered = await query.first(`
      INSERT INTO registrations (code, name, email, team, registered_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO NOTHING RETURNING code
    `, code, name, email, team, new Date().toISOString())
    if (!registered) return json(409, { message: 'This email is already registered. Use your saved pass or contact the organizer.' })
    return json(201, { code, qr })
  }

  if (!isAdmin) return json(401, { message: 'Organizer access is required.' })

  if (request.method === 'GET' && path === '/api/attendees') {
    const attendees = await query.all(`
      SELECT ${columns} FROM registrations ORDER BY checked_in_at DESC, name, code
    `)
    return json(200, { attendees })
  }

  if (request.method === 'POST' && path === '/api/check-in') {
    const code = field((await readBody(request))?.code).toLowerCase()
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(code)) {
      return json(400, { message: 'Scan or enter a valid registration pass.' })
    }
    const attendee = await query.first(`
      UPDATE registrations SET checked_in_at = ? WHERE code = ? AND checked_in_at IS NULL
      RETURNING name
    `, new Date().toISOString(), code)
    if (attendee) return json(200, { message: attendee.name + ' checked in.' })
    const existing = await query.first('SELECT name FROM registrations WHERE code = ?', code)
    if (existing) return json(409, { message: existing.name + ' is already checked in.' })
    return json(404, { message: 'No registration matches that pass.' })
  }

  return json(404, { message: 'Page not found.' })
}
