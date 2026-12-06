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

const defaultEventId = 'campus-hackathon'
const publicEvent = (row, defaultName) => row.id === defaultEventId && defaultName
  ? { ...row, name: defaultName }
  : row

async function keyHash(key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export async function handleApi(request, { query, isAdmin, event }) {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method
  const eventId = url.searchParams.get('event') || defaultEventId
  if (method === 'GET' && path === '/api/event') {
    return json(200, { event })
  }
  if (method === 'GET' && path === '/api/events') {
    const events = await query.all('SELECT id, name, event_date FROM events ORDER BY event_date IS NULL, event_date, name, id')
    return json(200, { events: events.map(row => publicEvent(row, event)) })
  }
  if (method === 'POST' && path === '/api/events') {
    const body = await readBody(request)
    const name = field(body?.name)
    const eventDate = field(body?.eventDate)
    if (!name || name.length > 100 || !validDate(eventDate)) {
      return json(400, { message: 'Enter an event name and a valid event date.' })
    }
    const id = crypto.randomUUID()
    const organizerKey = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
    const hash = await keyHash(organizerKey)
    await query.first(`
      INSERT INTO events (id, name, event_date, organizer_key_hash)
      VALUES (?, ?, ?, ?) RETURNING id
    `, id, name, eventDate, hash)
    return json(201, { event: { id, name, event_date: eventDate }, organizerKey })
  }
  if (method === 'GET' && path === '/api/organizer/counts') {
    const access = request.headers.get('Authorization') || ''
    if (!/^Bearer [0-9a-f]{64}$/.test(access)) return json(401, { message: 'Enter your organizer key.' })
    const totals = await query.first(`
      SELECT e.id, e.name, e.event_date, COUNT(r.code) AS registered,
             COUNT(r.checked_in_at) AS checkedIn
      FROM events e LEFT JOIN registrations r ON r.event_id = e.id
      WHERE e.organizer_key_hash = ?
      GROUP BY e.id, e.name, e.event_date
    `, await keyHash(access.slice(7)))
    if (!totals) return json(401, { message: 'This organizer key is invalid.' })
    return json(200, totals)
  }

  if (method === 'POST' && path === '/api/register') {
    const body = await readBody(request)
    const name = field(body?.name)
    const email = field(body?.email).toLowerCase()
    const team = field(body?.team)
    if (!name || name.length > 100 || email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || team.length > 100) {
      return json(400, { message: 'Enter your name and a valid email address. Team name is optional.' })
    }
    if (!await query.first('SELECT id FROM events WHERE id = ?', eventId)) {
      return json(404, { message: 'This event could not be found.' })
    }
    const code = crypto.randomUUID()
    const qr = svg.render(QRCode.create(code, { errorCorrectionLevel: 'M' }), { width: 240, margin: 4 })
    const registered = await query.first(`
      INSERT INTO registrations (code, event_id, name, email, team, registered_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (event_id, email) DO NOTHING RETURNING code
    `, code, eventId, name, email, team, new Date().toISOString())
    if (!registered) return json(409, { message: 'This email is already registered for this event. Use your saved pass or contact the organizer.' })
    return json(201, { code, qr })
  }

  if (!isAdmin) return json(401, { message: 'Admin access is required.' })

  if (method === 'GET' && path === '/api/attendees') {
    const attendees = await query.all(`
      SELECT ${columns} FROM registrations WHERE event_id = ? ORDER BY checked_in_at DESC, name, code
    `, eventId)
    return json(200, { attendees })
  }

  if (method === 'POST' && path === '/api/check-in') {
    const code = field((await readBody(request))?.code).toLowerCase()
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(code)) {
      return json(400, { message: 'Scan or enter a valid registration pass.' })
    }
    const attendee = await query.first(`
      UPDATE registrations SET checked_in_at = ? WHERE code = ? AND event_id = ?
        AND checked_in_at IS NULL RETURNING name
    `, new Date().toISOString(), code, eventId)
    if (attendee) return json(200, { message: attendee.name + ' checked in.' })
    const existing = await query.first('SELECT name FROM registrations WHERE code = ? AND event_id = ?', code, eventId)
    if (existing) return json(409, { message: existing.name + ' is already checked in.' })
    return json(404, { message: 'No registration for this event matches that pass.' })
  }

  return json(404, { message: 'Page not found.' })
}
