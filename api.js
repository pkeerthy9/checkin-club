import QRCode from 'qrcode/lib/core/qrcode.js'
import svg from 'qrcode/lib/renderer/svg-tag.js'

const json = (status, body) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

async function readBody(request, limit = 12288) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let body = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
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

const eventColumns = 'id, name, event_date, event_time, time_zone, venue, description, contact, status, registration_open, deleted_at, poster_version'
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
const eventOrder = 'ORDER BY deleted_at IS NOT NULL, event_date IS NULL, event_date, name, id'
const posterLimit = 256 * 1024
const eventBodyLimit = 360000

function eventPoster(value) {
  if (value === undefined || value === null) return value
  if (typeof value !== 'string' || value.length > 349528 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return false
  const payload = atob(value)
  if (payload.length < 20 || payload.length > posterLimit ||
      payload.slice(0, 4) !== 'RIFF' ||
      !['WEBPVP8 ', 'WEBPVP8L', 'WEBPVP8X'].includes(payload.slice(8, 16))) return false
  const length = (payload.charCodeAt(4) | payload.charCodeAt(5) << 8 |
    payload.charCodeAt(6) << 16 | payload.charCodeAt(7) << 24) >>> 0
  return length === payload.length - 8 ? value : false
}

function posterResponse(record) {
  if (!record?.poster) return json(404, { message: 'Poster unavailable.' })
  return new Response(Uint8Array.from(atob(record.poster), byte => byte.charCodeAt(0)), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

const posterError = () => json(400, { message: 'Choose a valid poster image and try again.' })

const reviewFields = ['name', 'event_date', 'event_time', 'time_zone', 'venue', 'description', 'contact']
const reviewColumns = alias => `
  ${alias}.review_version, json_remove(${alias}.review_draft, '$.poster') AS draft_details,
  CASE WHEN json_type(${alias}.review_draft, '$.poster') IS NULL THEN ${alias}.poster IS NOT NULL
    ELSE json_type(${alias}.review_draft, '$.poster') = 'text' END AS draft_has_poster
`
function withReview(row) {
  const { draft_details, draft_has_poster, ...event } = row
  if (!draft_details) return event
  return { ...event, draft: { ...JSON.parse(draft_details), has_poster: draft_has_poster } }
}

async function reviewEvent(query, eventId, body) {
  const row = await query.first(
    'SELECT review_draft, review_version FROM events WHERE id = ? AND deleted_at IS NULL', eventId,
  )
  const stale = () => json(409, { message: 'The submission has changed. Refresh the review before continuing.' })
  if (!row || (row.review_draft && body.version !== row.review_version)) return stale()
  if (body.status === 'discarded') {
    if (!row.review_draft) return stale()
    const discarded = await query.first(`
      UPDATE events SET review_draft = NULL, review_version = review_version + 1
      WHERE id = ? AND review_version = ? AND deleted_at IS NULL RETURNING id
    `, eventId, row.review_version)
    return discarded ? json(200, { message: 'Pending edits discarded. The current listing was kept.' }) : stale()
  }
  const draft = row.review_draft && JSON.parse(row.review_draft)
  const updated = draft ? await query.first(`
    UPDATE events SET name = ?, event_date = ?, event_time = ?, time_zone = ?, venue = ?,
      description = ?, contact = ?, poster = CASE WHEN ? THEN ? ELSE poster END,
      poster_version = poster_version + ?, status = 'published', review_draft = NULL,
      review_version = review_version + 1
    WHERE id = ? AND review_version = ? AND deleted_at IS NULL RETURNING id
  `, ...reviewFields.map(field => draft[field]), Number(Object.hasOwn(draft, 'poster')),
  draft.poster ?? null, Number(Object.hasOwn(draft, 'poster')), eventId, row.review_version)
    : await query.first(`
      UPDATE events SET status = 'published' WHERE id = ? AND review_version = ? AND deleted_at IS NULL RETURNING id
    `, eventId, row.review_version)
  return updated ? json(200, { message: draft ? 'Changes approved and published.' : 'Event published.' }) : stale()
}

export async function handleApi(request, { query, isAdmin, event }) {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method
  const eventId = url.searchParams.get('event') || defaultEventId
  if (method === 'GET' && path === '/api/event') return json(200, { event: event || 'Campus Hackathon' })

  if (method === 'GET' && path === '/api/events') {
    const events = await query.all(`
      SELECT ${eventColumns}, poster IS NOT NULL AS has_poster FROM events
      WHERE status = 'published' AND deleted_at IS NULL ${eventOrder}
    `)
    return json(200, { events: events.map(row => publicEvent(row, event)) })
  }

  if (method === 'GET' && path === '/api/poster') {
    return posterResponse(await query.first(
      "SELECT poster FROM events WHERE id = ? AND status = 'published' AND deleted_at IS NULL", eventId,
    ))
  }

  if (method === 'POST' && path === '/api/events') {
    const body = await readBody(request, eventBodyLimit)
    const details = eventDetails(body)
    const organizerProof = body?.organizerProof
    if (organizerProof !== undefined && (typeof organizerProof !== 'string' || organizerProof.length > 500)) {
      return json(400, { message: 'Keep organizer verification details within 500 characters.' })
    }
    const plan = body?.plan === undefined ? 'free' : body.plan
    if (!['free', 'managed', 'live'].includes(plan)) return json(400, { message: 'Choose a valid organizer plan.' })
    const poster = eventPoster(body?.poster)
    if (poster === false) return posterError()
    if (!details) return json(400, { message: eventInstructions })
    const id = crypto.randomUUID()
    const organizerKey = newKey()
    const created = await query.first(`
      INSERT INTO events (id, name, event_date, event_time, time_zone, venue,
        description, contact, organizer_key_hash, poster, organizer_plan, organizer_proof, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending') RETURNING ${eventColumns}
    `, id, ...details, await keyHash(organizerKey), poster ?? null, plan, organizerProof?.trim() || null)
    return json(201, { event: created, organizerKey })
  }

  if (['/api/organizer/counts', '/api/organizer/report', '/api/organizer/event', '/api/organizer/poster'].includes(path)) {
    const hash = await organizerHash(request)
    if (!hash) return json(401, { message: 'Enter your organizer key.' })
    if (method === 'GET' && path === '/api/organizer/poster') {
      return posterResponse(await query.first(`
        SELECT CASE WHEN json_type(review_draft, '$.poster') IS NULL THEN poster
          ELSE json_extract(review_draft, '$.poster') END AS poster
        FROM events WHERE organizer_key_hash = ?
      `, hash))
    }
    if (method === 'GET' && ['/api/organizer/counts', '/api/organizer/report'].includes(path)) {
      const totals = await query.first(`
        SELECT ${eventColumns.split(', ').map(column => 'e.' + column).join(', ')},
               e.poster IS NOT NULL AS has_poster, ${reviewColumns('e')}, COUNT(r.code) AS registered, COUNT(r.checked_in_at) AS checkedIn
        FROM events e LEFT JOIN registrations r ON r.event_id = e.id
        WHERE e.organizer_key_hash = ? GROUP BY e.id
      `, hash)
      if (!totals) return json(401, { message: 'This organizer key is invalid.' })
      if (path === '/api/organizer/report') {
        const csv = [
          ['Registered', 'Checked in', 'Still expected', 'Generated at (UTC)'],
          [totals.registered, totals.checkedIn, totals.registered - totals.checkedIn, new Date().toISOString()],
        ].map(row => row.join(',')).join('\r\n') + '\r\n'
        return new Response(csv, { headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="attendance-' + totals.id + '.csv"',
          'Cache-Control': 'no-store',
        } })
      }
      return json(200, withReview(totals))
    }
    if (method === 'POST' && path === '/api/organizer/event') {
      const body = await readBody(request, eventBodyLimit)
      const owned = await query.first('SELECT id, deleted_at, review_draft, review_version FROM events WHERE organizer_key_hash = ?', hash)
      if (!owned) return json(401, { message: 'This organizer key is invalid.' })
      if (owned.deleted_at) return json(409, { message: 'This event has been deleted.' })
      if (body?.deleteEvent === true) {
        const deleted = await query.first(`
          UPDATE events SET deleted_at = ? WHERE organizer_key_hash = ? AND deleted_at IS NULL RETURNING id
        `, new Date().toISOString(), hash)
        return deleted ? json(200, { message: 'Event deleted. The site admin can restore it.' })
          : json(409, { message: 'The event has changed. Refresh and try again.' })
      }
      if (typeof body?.registrationOpen === 'boolean') {
        const updated = await query.first(`
          UPDATE events SET registration_open = ? WHERE organizer_key_hash = ? AND deleted_at IS NULL RETURNING id
        `, Number(body.registrationOpen), hash)
        return updated ? json(200, { message: body.registrationOpen ? 'Registration reopened.' : 'Registration closed.' })
          : json(401, { message: 'This organizer key is invalid.' })
      }
      const details = eventDetails(body)
      const poster = eventPoster(body?.poster)
      if (!details) return json(400, { message: eventInstructions })
      if (poster === false) return posterError()
      const oldDraft = owned.review_draft && JSON.parse(owned.review_draft)
      const draft = Object.fromEntries(reviewFields.map((name, index) => [name, details[index]]))
      if (poster !== undefined) draft.poster = poster
      else if (oldDraft && Object.hasOwn(oldDraft, 'poster')) draft.poster = oldDraft.poster
      const updated = await query.first(`
        UPDATE events SET review_draft = ?, review_version = review_version + 1
        WHERE organizer_key_hash = ? AND review_version = ? AND deleted_at IS NULL RETURNING id
      `, JSON.stringify(draft), hash, owned.review_version)
      return updated ? json(200, { message: 'Changes submitted for admin review.' })
        : json(409, { message: 'The submission has changed. Refresh and try again.' })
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
      SELECT ?, id, ?, ?, ?, ? FROM events WHERE id = ? AND status = 'published' AND deleted_at IS NULL AND registration_open = 1
      ON CONFLICT (event_id, email) DO NOTHING RETURNING code
    `, code, name, email, team, new Date().toISOString(), eventId)
    if (registered) return json(201, passFor(code))
    const listing = await query.first('SELECT status, registration_open, deleted_at FROM events WHERE id = ?', eventId)
    if (!listing || listing.status !== 'published' || listing.deleted_at) return json(404, { message: 'This event is unavailable.' })
    if (!listing.registration_open) return json(409, { message: 'Registration is closed for this event.' })
    return json(409, { message: 'This email is already registered. Ask the event contact or site admin for a copy of your pass.' })
  }

  if (!isAdmin) return json(401, { message: 'Admin access is required.' })

  if (method === 'GET' && path === '/api/admin/events') {
    const events = await query.all(`SELECT ${eventColumns}, organizer_plan, organizer_proof, organizer_key_hash IS NOT NULL AS has_organizer, poster IS NOT NULL AS has_poster,
      ${reviewColumns('e')} FROM events e ${eventOrder}`)
    return json(200, { events: events.map(row => withReview(publicEvent(row, event))) })
  }

  if (method === 'GET' && path === '/api/admin/poster') {
    return posterResponse(await query.first(`
      SELECT CASE WHEN ? AND json_type(review_draft, '$.poster') IS NOT NULL
        THEN json_extract(review_draft, '$.poster') ELSE poster END AS poster
      FROM events WHERE id = ?
    `, Number(url.searchParams.get('draft') === '1'), eventId))
  }

  if (method === 'POST' && path === '/api/admin/moderation') {
    const body = await readBody(request)
    const status = field(body?.status)
    if (status === 'published' || status === 'discarded') return reviewEvent(query, eventId, body)
    const actions = new Map([
      ['hidden', ["UPDATE events SET status = 'hidden' WHERE id = ? AND deleted_at IS NULL RETURNING id", 'Event hidden from the public list.']],
      ['deleted', ['UPDATE events SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL RETURNING id', 'Event deleted. You can restore it here.']],
      ['restored', ["UPDATE events SET deleted_at = NULL, status = 'hidden' WHERE id = ? AND deleted_at IS NOT NULL RETURNING id", 'Event restored as hidden. Approve it to publish again.']],
    ])
    const action = actions.get(status)
    if (!action) return json(400, { message: 'Choose a valid event action.' })
    const [sql, message] = action
    const args = status === 'deleted' ? [new Date().toISOString(), eventId] : [eventId]
    const updated = await query.first(sql, ...args)
    return updated ? json(200, { message }) : json(409, { message: 'The event has changed. Refresh and try again.' })
  }

  if (method === 'POST' && path === '/api/admin/organizer-key') {
    const key = newKey()
    const updated = await query.first(`
      UPDATE events SET organizer_key_hash = ? WHERE id = ? AND deleted_at IS NULL RETURNING id
    `, await keyHash(key), eventId)
    if (!updated) return json(404, { message: 'This event is unavailable.' })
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
        AND checked_in_at IS NULL
        AND EXISTS (SELECT 1 FROM events WHERE id = ? AND deleted_at IS NULL)
      RETURNING name
    `, new Date().toISOString(), code, eventId, eventId)
    if (attendee) return json(200, { message: attendee.name + ' checked in.' })
    const eventState = await query.first('SELECT deleted_at FROM events WHERE id = ?', eventId)
    if (eventState?.deleted_at) return json(409, { message: 'Check-in is closed for this deleted event.' })
    const existing = await query.first('SELECT name FROM registrations WHERE code = ? AND event_id = ?', code, eventId)
    if (existing) return json(409, { message: existing.name + ' is already checked in.' })
    return json(404, { message: 'No registration for this event matches that pass.' })
  }

  return json(404, { message: 'Page not found.' })
}
