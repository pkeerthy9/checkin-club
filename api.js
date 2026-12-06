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
    if (size > 12288) {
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

const eventColumns = 'id, name, event_date, event_time, time_zone, venue, description, contact, status, registration_open'
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const codePattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const newKey = () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
const passFor = code => ({
  code,
  qr: svg.render(QRCode.create(code, { errorCorrectionLevel: 'M' }), { width: 240, margin: 4 }),
})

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

function eventDetails(body) {
  const values = ['name', 'eventDate', 'eventTime', 'timeZone', 'venue', 'description', 'contact']
    .map(key => field(body?.[key]))
  const [name, date, time, timeZone, venue, description, contact] = values
  if (!name || name.length > 100 || !validDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
      !timeZone || timeZone.length > 80 || !venue || venue.length > 200 || !description ||
      description.length > 1200 || contact.length > 254 || !emailPattern.test(contact)) return null
  try {
    new Intl.DateTimeFormat('en', { timeZone })
  } catch {
    return null
  }
  return values
}

async function organizerHash(request) {
  const access = request.headers.get('Authorization') || ''
  return /^Bearer [0-9a-f]{64}$/.test(access) ? keyHash(access.slice(7)) : null
}

const eventInstructions = 'Enter a name, date, time, time zone, venue, description and valid public contact email.'
const eventOrder = 'ORDER BY event_date IS NULL, event_date, name, id'

export async function handleApi(request, { query, isAdmin, event }) {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method
  const eventId = url.searchParams.get('event') || defaultEventId
  if (method === 'GET' && path === '/api/event') return json(200, { event })

  if (method === 'GET' && path === '/api/events') {
    const events = await query.all(`
      SELECT ${eventColumns} FROM events WHERE status = 'published' ${eventOrder}
    `)
    return json(200, { events: events.map(row => publicEvent(row, event)) })
  }

  if (method === 'POST' && path === '/api/events') {
    const details = eventDetails(await readBody(request))
    if (!details) return json(400, { message: eventInstructions })
    const id = crypto.randomUUID()
    const organizerKey = newKey()
    const created = await query.first(`
      INSERT INTO events (id, name, event_date, event_time, time_zone, venue,
        description, contact, organizer_key_hash, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending') RETURNING ${eventColumns}
    `, id, ...details, await keyHash(organizerKey))
    return json(201, { event: created, organizerKey })
  }

  if (path === '/api/organizer/counts' || path === '/api/organizer/event') {
    const hash = await organizerHash(request)
    if (!hash) return json(401, { message: 'Enter your organizer key.' })
    if (method === 'GET' && path === '/api/organizer/counts') {
      const totals = await query.first(`
        SELECT ${eventColumns.split(', ').map(column => 'e.' + column).join(', ')},
               COUNT(r.code) AS registered, COUNT(r.checked_in_at) AS checkedIn
        FROM events e LEFT JOIN registrations r ON r.event_id = e.id
        WHERE e.organizer_key_hash = ? GROUP BY e.id
      `, hash)
      if (!totals) return json(401, { message: 'This organizer key is invalid.' })
      return json(200, totals)
    }
    if (method === 'POST' && path === '/api/organizer/event') {
      const body = await readBody(request)
      if (typeof body?.registrationOpen === 'boolean') {
        const updated = await query.first(`
          UPDATE events SET registration_open = ? WHERE organizer_key_hash = ? RETURNING id
        `, Number(body.registrationOpen), hash)
        return updated ? json(200, { message: body.registrationOpen ? 'Registration reopened.' : 'Registration closed.' })
          : json(401, { message: 'This organizer key is invalid.' })
      }
      const details = eventDetails(body)
      if (!details) return json(400, { message: eventInstructions })
      const updated = await query.first(`
        UPDATE events SET name = ?, event_date = ?, event_time = ?, time_zone = ?, venue = ?,
          description = ?, contact = ?, status = 'pending'
        WHERE organizer_key_hash = ? RETURNING id
      `, ...details, hash)
      return updated ? json(200, { message: 'Changes submitted for admin review.' })
        : json(401, { message: 'This organizer key is invalid.' })
    }
  }

  if (method === 'POST' && path === '/api/register') {
    const body = await readBody(request)
    const name = field(body?.name)
    const email = field(body?.email).toLowerCase()
    const team = field(body?.team)
    if (!name || name.length > 100 || email.length > 254 || !emailPattern.test(email) || team.length > 100) {
      return json(400, { message: 'Enter your name and a valid email address. Team name is optional.' })
    }
    const code = crypto.randomUUID()
    const registered = await query.first(`
      INSERT INTO registrations (code, event_id, name, email, team, registered_at)
      SELECT ?, id, ?, ?, ?, ? FROM events WHERE id = ? AND status = 'published' AND registration_open = 1
      ON CONFLICT (event_id, email) DO NOTHING RETURNING code
    `, code, name, email, team, new Date().toISOString(), eventId)
    if (registered) return json(201, passFor(code))
    const listing = await query.first('SELECT status, registration_open FROM events WHERE id = ?', eventId)
    if (!listing || listing.status !== 'published') return json(404, { message: 'This event is unavailable.' })
    if (!listing.registration_open) return json(409, { message: 'Registration is closed for this event.' })
    return json(409, { message: 'This email is already registered. Ask the event contact or site admin for a copy of your pass.' })
  }

  if (!isAdmin) return json(401, { message: 'Admin access is required.' })

  if (method === 'GET' && path === '/api/admin/events') {
    const events = await query.all(`SELECT ${eventColumns}, organizer_key_hash IS NOT NULL AS has_organizer FROM events ${eventOrder}`)
    return json(200, { events: events.map(row => publicEvent(row, event)) })
  }

  if (method === 'POST' && path === '/api/admin/moderation') {
    const status = field((await readBody(request))?.status)
    if (!['published', 'hidden'].includes(status)) return json(400, { message: 'Choose approve or hide.' })
    const updated = await query.first('UPDATE events SET status = ? WHERE id = ? RETURNING id', status, eventId)
    if (!updated) return json(404, { message: 'Event not found.' })
    return json(200, { message: status === 'published' ? 'Event published.' : 'Event hidden from the public list.' })
  }

  if (method === 'POST' && path === '/api/admin/organizer-key') {
    const key = newKey()
    const updated = await query.first(`
      UPDATE events SET organizer_key_hash = ? WHERE id = ? AND organizer_key_hash IS NOT NULL RETURNING id
    `, await keyHash(key), eventId)
    if (!updated) return json(404, { message: 'No organizer key is assigned to this event.' })
    return json(200, { organizerKey: key })
  }

  if (method === 'POST' && path === '/api/admin/pass') {
    const code = field((await readBody(request))?.code)
    const attendee = codePattern.test(code) && await query.first(
      'SELECT code FROM registrations WHERE event_id = ? AND code = ?', eventId, code,
    )
    return attendee ? json(200, passFor(attendee.code)) : json(404, { message: 'Pass not found for this event.' })
  }

  if (method === 'GET' && path === '/api/attendees') {
    const attendees = await query.all(`
      SELECT ${columns} FROM registrations WHERE event_id = ? ORDER BY checked_in_at DESC, name, code
    `, eventId)
    return json(200, { attendees })
  }

  if (method === 'POST' && path === '/api/check-in') {
    const code = field((await readBody(request))?.code).toLowerCase()
    if (!codePattern.test(code)) {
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
