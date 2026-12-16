const el = id => document.getElementById(id)
const video = el('video')
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d', { willReadFrequently: true })
function readStored(storage, key) {
  try { return JSON.parse(storage.getItem(key)) } catch { return null }
}
function saveStored(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(value))
  } catch { /* The current page still works when storage is disabled. */ }
}
const adminSessionKey = 'checkin-admin-session'
const organizerSessionKey = 'checkin-organizer-session'
const passStorageKey = id => 'checkin-pass-' + id

let adminMode = 'unknown'
let adminKey = readStored(sessionStorage, adminSessionKey) || ''
let organizerKey = readStored(sessionStorage, organizerSessionKey) || ''
let organizerEvent = null
let editingEvent = false
let adminEvents = []
let adminChangingEvent = false
let adminEvent = ''
let deskVersion = 0
let events = []
const passes = new Map()
const eventQuery = id => '?event=' + encodeURIComponent(id)
let roster = []
let busy = false
let cameraPending = false
let frame = 0
let lastScan = 0
let visibleCode = ''
let visibleAt = 0

function feedback(message, error = false) {
  el('feedback').textContent = message
  el('feedback').dataset.error = String(error)
}

function api(path, options = {}) {
  const headers = { ...options.headers }
  if (adminMode === 'local' && adminKey && /^(attendees|check-in)\?|^admin\//.test(path)) headers.Authorization = 'Bearer ' + adminKey
  return fetch('/api/' + path, { ...options, headers })
}

function renderRoster() {
  const query = el('search').value.trim().toLowerCase()
  const rows = roster.filter(person => [person.name, person.team, person.email]
    .some(field => field.toLowerCase().includes(query)))
  el('attendees').replaceChildren(...rows.map(person => {
    const row = document.createElement('li')
    const details = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = person.name
    const team = document.createElement('small')
    team.textContent = [person.team, person.email].filter(Boolean).join(' · ')
    details.append(name, team)
    const badge = document.createElement('span')
    badge.className = person.checked_in_at ? 'badge arrived' : 'badge'
    badge.textContent = person.checked_in_at ? 'Checked in' : 'Expected'
    const actions = document.createElement('div')
    actions.className = 'roster-actions'
    const pass = document.createElement('button')
    pass.type = 'button'
    pass.textContent = 'Download pass'
    pass.setAttribute('aria-label', 'Download pass for ' + person.name)
    pass.addEventListener('click', () => void downloadAdminPass(person.code, pass))
    actions.append(badge, pass)
    row.append(details, actions)
    return row
  }))
  if (!rows.length) {
    const empty = document.createElement('li')
    empty.textContent = roster.length ? 'No attendees found.' : 'No one has registered yet.'
    el('attendees').append(empty)
  }
}

function lockDesk() {
  adminKey = ''
  saveStored(sessionStorage, adminSessionKey, null)
  clearReplacementKey()
  clearPoster(el('admin-poster'))
  adminEvents = []
  deskVersion++
  stopCamera()
  roster = []
  renderRoster()
  el('desk').hidden = true
  el('access').hidden = adminMode !== 'local'
  el('password-access').hidden = adminMode !== 'password'
  el('connection').hidden = true
  el('code').value = ''
  el('search').value = ''
  feedback('')
}

async function refresh() {
  const version = deskVersion
  try {
    const response = await api('attendees' + eventQuery(adminEvent))
    if (version !== deskVersion) return false
    if (response.status === 401) {
      lockDesk()
      return false
    }
    if (!response.ok) throw new Error('Roster unavailable')
    const data = await response.json()
    if (version !== deskVersion) return false
    const rosterChanged = JSON.stringify(roster) !== JSON.stringify(data.attendees)
    roster = data.attendees
    const arrived = roster.filter(person => person.checked_in_at).length
    el('total').textContent = roster.length
    el('arrived').textContent = arrived
    el('pending').textContent = roster.length - arrived
    el('access').hidden = true
    el('password-access').hidden = true
    el('desk').hidden = false
    el('connection').hidden = true
    if (rosterChanged || !el('attendees').children.length) renderRoster()
    return true
  } catch {
    if (version !== deskVersion) return false
    el('connection').hidden = false
    el('connection').textContent = 'Could not refresh attendance. Retrying shortly.'
    return false
  }
}

async function submitCode(value) {
  const code = value.trim()
  const version = deskVersion
  if (!code || busy || !adminEvent || el('scanner-panel').hidden) return
  busy = true
  try {
    const response = await api('check-in' + eventQuery(adminEvent), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    const result = await response.json()
    if (version !== deskVersion) return
    feedback(result.message, !response.ok)
    if (response.ok) el('code').value = ''
    await refresh()
  } catch {
    if (version === deskVersion) feedback('Connection failed. Try the pass again.', true)
  } finally {
    busy = false
  }
}

function decode(source, width, height) {
  const scale = Math.min(1, 1000 / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  return window.jsQR(pixels.data, canvas.width, canvas.height)?.data
}

function scanFrame(time) {
  if (video.readyState >= 2 && time - lastScan >= 140) {
    lastScan = time
    const code = decode(video, video.videoWidth, video.videoHeight)
    if (code) {
      if (!busy && code !== visibleCode) {
        visibleCode = code
        void submitCode(code)
      }
      if (code === visibleCode) visibleAt = time
    } else if (time - visibleAt > 550) {
      visibleCode = ''
    }
  }
  frame = requestAnimationFrame(scanFrame)
}

function stopCamera() {
  cancelAnimationFrame(frame)
  visibleCode = ''
  video.srcObject?.getTracks().forEach(track => track.stop())
  video.srcObject = null
  video.hidden = true
  el('scan-placeholder').hidden = false
  el('camera').textContent = 'Start camera'
}

el('camera').addEventListener('click', async () => {
  if (cameraPending) return
  if (video.srcObject) return stopCamera()
  if (!navigator.mediaDevices?.getUserMedia) {
    return feedback('Camera needs HTTPS or localhost. Upload a QR or enter its code.', true)
  }
  cameraPending = true
  const version = deskVersion
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
    })
    if (version !== deskVersion || el('desk').hidden || el('check-in').hidden || el('scanner-panel').hidden) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    video.srcObject = stream
    video.hidden = false
    el('scan-placeholder').hidden = true
    el('camera').textContent = 'Stop camera'
    await video.play()
    feedback('Point the camera at a pass, then move it away before scanning the next one.')
    frame = requestAnimationFrame(scanFrame)
  } catch {
    stopCamera()
    feedback('Camera unavailable. Upload a QR or enter its code.', true)
  } finally {
    cameraPending = false
  }
})

el('upload').addEventListener('change', async event => {
  const version = deskVersion
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  stopCamera()
  try {
    if (file.size > 10_000_000) return feedback('Choose an image under 10 MB.', true)
    const url = URL.createObjectURL(file)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      if (version !== deskVersion) return
      const code = decode(image, image.naturalWidth, image.naturalHeight)
      if (code) await submitCode(code)
      else feedback('No readable QR code found in that image.', true)
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    feedback('Could not read that image.', true)
  }
})

el('manual').addEventListener('submit', event => {
  event.preventDefault()
  void submitCode(el('code').value)
})
el('search').addEventListener('input', renderRoster)
function showAdminKey(show) {
  el('key').type = show ? 'text' : 'password'
  el('toggle-admin-key').textContent = show ? 'Hide key' : 'Show key'
  el('toggle-admin-key').setAttribute('aria-pressed', String(show))
}

el('toggle-admin-key').addEventListener('click', () => showAdminKey(el('key').type === 'password'))
el('access').addEventListener('submit', async event => {
  event.preventDefault()
  const unlock = el('admin-unlock')
  if (unlock.disabled) return
  const message = el('access-message')
  adminKey = el('key').value.trim()
  deskVersion++
  message.textContent = ''
  el('connection').hidden = true
  unlock.disabled = true
  unlock.textContent = 'Checking key…'
  try {
    if (await loadAdminEvents() && await refresh()) {
      if (el('remember-admin').checked) saveStored(sessionStorage, adminSessionKey, adminKey)
      el('key').value = ''
      showAdminKey(false)
      el('event').focus()
    } else if (!message.textContent && el('connection').hidden) {
      message.textContent = 'That key didn’t match. Use the same key saved as ADMIN_KEY in the Worker’s Production secrets.'
    }
  } finally {
    unlock.disabled = false
    unlock.textContent = 'Unlock desk'
  }
})

el('lock-desk').addEventListener('click', async () => {
  const button = el('lock-desk')
  button.disabled = true
  try {
    if (adminMode === 'password') {
      const response = await fetch('/auth/logout', { method: 'POST' })
      if (!response.ok) throw new Error('Could not sign out')
    }
    lockDesk()
    el(adminMode === 'password' ? 'admin-username' : 'key').focus()
  } catch {
    el('connection').hidden = false
    el('connection').textContent = 'Could not sign out. Try again.'
  } finally {
    button.disabled = false
  }
})

async function openAdmin() {
  try {
    const response = await api('admin/session')
    if (!['#check-in', '#how-it-works'].includes(location.hash)) return
    if (response.status === 401 || response.status === 404) {
      adminMode = 'local'
      if (adminKey) { if (await loadAdminEvents()) await refresh() }
      else lockDesk()
      return
    }
    if (!response.ok) throw new Error('Admin session unavailable')
    const session = await response.json()
    if (session.mode !== 'password') throw new Error('Unknown admin sign-in')
    if (!['#check-in', '#how-it-works'].includes(location.hash)) return
    adminMode = 'password'
    adminKey = ''
    saveStored(sessionStorage, adminSessionKey, null)
    el('lock-desk').textContent = 'Sign out'
    el('password-fields').hidden = !session.configured
    if (session.signedIn && await loadAdminEvents()) {
      await refresh()
      return
    }
    lockDesk()
    el('password-message').textContent = session.configured ? ''
      : 'Setup required: add the ADMIN_PASSWORD secret in Cloudflare to enable admin sign-in.'
  } catch {
    if (!['#check-in', '#how-it-works'].includes(location.hash)) return
    el('connection').hidden = false
    el('connection').textContent = 'Could not check your admin session. Refresh the page to try again.'
  }
}

el('password-access').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = el('password-submit')
  const message = el('password-message')
  if (submit.disabled || el('password-fields').hidden) return
  submit.disabled = true
  message.textContent = ''
  try {
    const response = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: el('admin-username').value,
        password: el('admin-password').value,
      }),
    })
    const result = await response.json()
    if (!response.ok) {
      message.textContent = result.message || 'Could not sign in.'
      return
    }
    el('admin-password').value = ''
    if (await loadAdminEvents() && await refresh()) el('event').focus()
  } catch {
    message.textContent = 'Could not reach CheckIn Club. Try again.'
  } finally {
    submit.disabled = false
  }
})

function registrationEvent() {
  return events.find(event => '#register/' + event.id === location.hash)
}

function qrFile(qr) {
  return URL.createObjectURL(new Blob([qr], { type: 'image/svg+xml' }))
}

function renderSavedPasses() {
  const ids = new Set(passes.keys())
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(passStorageKey(''))) ids.add(key.slice(passStorageKey('').length))
    }
  } catch { /* Still show passes issued in this tab. */ }

  const cards = []
  for (const id of ids) {
    const saved = passes.get(id) || readStored(localStorage, passStorageKey(id))
    if (!saved?.qr || !saved?.code || !saved.eventName) continue
    const event = events.find(event => event.id === id)
    const card = document.createElement('a')
    card.className = 'card saved-pass'
    card.href = '#register/' + encodeURIComponent(id)
    const title = document.createElement('strong')
    title.textContent = event?.name || saved.eventName
    const action = document.createElement('span')
    action.textContent = event ? 'Open pass' : 'Event unavailable'
    card.append(title, action)
    cards.push(card)
  }
  el('saved-passes').replaceChildren(...cards)
  el('saved-passes-message').textContent = cards.length ? '' : 'You don’t have any passes saved in this browser.'
}

function renderPass(event, focus = false) {
  const id = location.hash.slice('#register/'.length)
  let pass = passes.get(id)
  if (!pass) {
    const saved = readStored(localStorage, passStorageKey(id))
    if (saved?.qr && saved?.code) {
      pass = { ...saved, imageUrl: qrFile(saved.qr) }
      passes.set(id, pass)
    }
  }
  el('registration').hidden = !event?.registration_open || Boolean(pass)
  el('pass').hidden = !pass
  if (!pass) return
  if (!event) el('register-title').textContent = pass.eventName + ' · Event unavailable'
  for (const id of ['pass-download', 'pass-image', 'pass-code-line', 'pass-instructions']) el(id).hidden = !event
  el('pass-unavailable').hidden = Boolean(event)
  el('pass-image').src = pass.imageUrl
  el('pass-download').href = pass.imageUrl
  el('pass-code').textContent = pass.code
  if (focus) el('pass-title').focus()
}

el('forget-pass').addEventListener('click', () => {
  const id = location.hash.slice('#register/'.length)
  const pass = passes.get(id)
  if (pass) URL.revokeObjectURL(pass.imageUrl)
  passes.delete(id)
  saveStored(localStorage, passStorageKey(id), null)
  renderPass(registrationEvent())
})

function eventSchedule(event) {
  if (!event.event_date) return ''
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(event.event_date + 'T00:00:00Z'))
  return [date, event.event_time && event.event_time + ' ' + event.time_zone].filter(Boolean).join(' · ')
}

function publicPosterUrl(event) {
  return '/api/poster' + eventQuery(event.id) + '&v=' + event.poster_version
}

function clearPoster(image) {
  if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src)
  image.removeAttribute('src')
  image.removeAttribute('data-request')
  image.hidden = true
}

async function privatePoster(id, event, route, key) {
  const image = el(id)
  const request = event?.has_poster ? event.id + ':' + event.poster_version + ':' + (event.review_version ?? '') : ''
  if (request && image.dataset.request === request) return
  clearPoster(image)
  if (!request) return
  image.dataset.request = request
  image.alt = 'Poster for ' + event.name
  try {
    const response = await api(route, key ? { headers: { Authorization: 'Bearer ' + key } } : {})
    if (!response.ok) throw new Error('Poster unavailable')
    const blob = await response.blob()
    if (image.dataset.request !== request) return
    image.src = URL.createObjectURL(blob)
    image.hidden = false
  } catch {
    if (image.dataset.request === request) clearPoster(image)
  }
}

function renderEventDetails(event) {
  el('event-details').hidden = !event
  const poster = el('detail-poster')
  poster.hidden = !event?.has_poster
  if (!event) return
  if (event.has_poster) {
    poster.src = publicPosterUrl(event)
    poster.alt = 'Poster for ' + event.name
  }
  el('detail-schedule').textContent = eventSchedule(event)
  el('detail-venue').textContent = event.venue
  el('detail-description').textContent = event.description
  el('detail-contact').hidden = !event.contact
  el('detail-contact').href = 'mailto:' + encodeURIComponent(event.contact)
  el('registration-closed').hidden = Boolean(event.registration_open)
}

el('registration').addEventListener('submit', async event => {
  event.preventDefault()
  const selected = registrationEvent()
  if (!selected) return
  const form = event.currentTarget
  const button = form.querySelector('button')
  button.disabled = true
  el('registration-error').textContent = ''
  try {
    const response = await api('register' + eventQuery(selected.id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    })
    const result = await response.json()
    if (!response.ok) {
      el('registration-error').textContent = result.message
      return
    }
    const saved = { code: result.code, qr: result.qr, eventName: selected.name }
    saveStored(localStorage, passStorageKey(selected.id), saved)
    passes.set(selected.id, { ...saved, imageUrl: qrFile(result.qr) })
    form.reset()
    const current = registrationEvent()
    if (location.hash.startsWith('#register/')) renderPass(current, current?.id === selected.id)
  } catch {
    el('registration-error').textContent = 'Could not complete registration. Check your connection and try again.'
  } finally {
    button.disabled = false
  }
})

function renderEvents() {
  el('event-list').replaceChildren(...events.map(event => {
    const card = document.createElement('a')
    card.className = 'card event-card'
    card.href = '#register/' + event.id
    const icon = document.createElement('span')
    icon.className = 'event-icon'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = '</>'
    const details = document.createElement('span')
    details.className = 'event-info'
    const name = document.createElement('strong')
    name.textContent = event.name
    const date = document.createElement('small')
    date.textContent = [eventSchedule(event), event.venue].filter(Boolean).join(' · ') || 'Participant registration'
    const action = document.createElement('span')
    action.className = 'button event-action'
    action.textContent = event.registration_open ? 'View & register' : 'View event'
    details.append(name, date)
    if (event.has_poster) {
      const poster = document.createElement('img')
      poster.className = 'event-thumbnail'
      poster.src = publicPosterUrl(event)
      poster.alt = 'Poster for ' + event.name
      poster.loading = 'lazy'
      poster.decoding = 'async'
      card.classList.add('has-poster')
      card.append(poster, details, action)
    } else {
      card.append(icon, details, action)
    }
    return card
  }))
}

async function loadEvents() {
  try {
    const response = await api('events')
    if (!response.ok) throw new Error('Events unavailable')
    events = (await response.json()).events
    document.dispatchEvent(new CustomEvent('checkin:events', { detail: events }))
    renderEvents()
    el('events-message').textContent = events.length ? '' : 'No events are open for registration.'
  } catch {
    el('events-message').textContent = 'Could not load events. Refresh to try again.'
  }
}

function clearReplacementKey() {
  el('replacement-key').value = ''
  el('replacement-key').hidden = true
  el('replacement-label').hidden = true
}

function renderReviewQueue() {
  const pending = adminEvents.filter(event => !event.deleted_at && (event.status === 'pending' || event.draft))
  el('review-count').textContent = '(' + pending.length + ')'
  el('review-empty').hidden = pending.length > 0
  el('review-list').replaceChildren(...pending.map(event => {
    const row = document.createElement('li')
    const title = document.createElement('span')
    title.textContent = (event.draft?.name || event.name) + (event.status === 'pending' ? ' · New event' : ' · Edits')
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Review'
    button.setAttribute('aria-label', 'Review ' + (event.draft?.name || event.name))
    button.addEventListener('click', () => {
      const select = el('admin-event')
      select.value = event.id
      select.dispatchEvent(new Event('change'))
      el('moderation-title').focus()
    })
    row.append(title, button)
    return row
  }))
}

function showModeration() {
  const event = adminEvents.find(event => event.id === adminEvent)
  if (!event) return
  const details = event.draft || event
  el('moderation-details').textContent = [
    event.deleted_at ? 'Deleted' : event.status[0].toUpperCase() + event.status.slice(1),
    details.name, eventSchedule(details), details.venue, details.description, details.contact,
  ].filter(Boolean).join('\n')
  el('organizer-verification').open = event.status === 'pending'
  el('admin-organizer-proof').textContent = event.organizer_proof || 'No verification details were submitted.'
  const deleted = Boolean(event.deleted_at)
  el('draft-note').hidden = deleted || !event.draft || event.status !== 'published'
  el('approve-event').textContent = event.draft ? 'Approve edits' : 'Approve and publish'
  el('approve-event').disabled = adminChangingEvent || deleted || (event.status === 'published' && !event.draft)
  el('discard-edits').hidden = deleted || !event.draft
  el('discard-edits').disabled = adminChangingEvent
  el('hide-event').disabled = adminChangingEvent || deleted || event.status === 'hidden'
  el('reset-organizer').disabled = adminChangingEvent || deleted
  el('reset-organizer').textContent = event.has_organizer ? 'Replace organizer key' : 'Assign organizer key'
  el('admin-delete').hidden = deleted
  el('admin-delete').disabled = adminChangingEvent
  el('admin-restore').hidden = !deleted
  el('admin-restore').disabled = adminChangingEvent
  el('scanner-panel').hidden = deleted
  if (deleted) stopCamera()
  const posterEvent = { ...event, name: details.name, has_poster: details.has_poster }
  if (adminKey) void privatePoster('admin-poster', posterEvent,
    'admin/poster' + eventQuery(event.id) + (event.draft ? '&draft=1' : ''), adminKey)
}

async function loadAdminEvents() {
  const key = adminKey
  const version = deskVersion
  try {
    const response = await api('admin/events')
    if (key !== adminKey || version !== deskVersion) return false
    if (response.status === 401) {
      lockDesk()
      return false
    }
    if (response.status === 503) {
      const data = await response.json()
      if (key !== adminKey || version !== deskVersion) return false
      lockDesk()
      el('access-message').textContent = data.message
      return false
    }
    if (!response.ok) throw new Error('Admin events unavailable')
    const nextEvents = (await response.json()).events
    if (key !== adminKey || version !== deskVersion) return false
    if (JSON.stringify(nextEvents) === JSON.stringify(adminEvents)) return true
    adminEvents = nextEvents
    renderReviewQueue()
    if (!adminEvents.some(event => event.id === adminEvent)) adminEvent = adminEvents[0]?.id || ''
    el('admin-event').replaceChildren(...adminEvents.map(event => new Option(event.name + ' (' + (event.deleted_at ? 'deleted' : event.status) + ')', event.id)))
    el('admin-event').value = adminEvent
    showModeration()
    return true
  } catch {
    if (key !== adminKey || version !== deskVersion) return false
    if (el('desk').hidden) {
      el('access').hidden = adminMode !== 'local'
      el('password-access').hidden = adminMode !== 'password'
      el('connection').hidden = false
      el('connection').textContent = 'Could not load the admin desk. Try again.'
    } else {
      el('moderation-message').textContent = 'Could not refresh events.'
    }
    return false
  }
}

async function adminChange(action, body) {
  if (adminChangingEvent) return
  adminChangingEvent = true
  showModeration()
  const id = adminEvent
  const version = deskVersion
  el('moderation-message').textContent = ''
  try {
    const response = await api('admin/' + action + eventQuery(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    if (version !== deskVersion) return
    if (response.status === 401) return lockDesk()
    if (!response.ok) {
      el('moderation-message').textContent = data.message
      if (response.status === 409) await loadAdminEvents()
      return
    }
    if (data.organizerKey) {
      el('replacement-key').value = data.organizerKey
      el('replacement-key').hidden = false
      el('replacement-label').hidden = false
      el('moderation-message').textContent = 'Share the key privately with the verified organizer.'
      await loadAdminEvents()
    } else {
      el('moderation-message').textContent = data.message
      await Promise.all([loadAdminEvents(), loadEvents()])
    }
  } catch {
    if (version === deskVersion) el('moderation-message').textContent = 'Could not update the event. Try again.'
  } finally {
    adminChangingEvent = false
    showModeration()
  }
}

async function downloadAdminPass(code, button) {
  const version = deskVersion
  button.disabled = true
  try {
    const response = await api('admin/pass' + eventQuery(adminEvent), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    const data = await response.json()
    if (version !== deskVersion) return
    if (!response.ok) return feedback(data.message, true)
    const link = document.createElement('a')
    link.href = qrFile(data.qr)
    link.download = 'hackathon-pass.svg'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 3000)
    feedback('Pass ready to share privately with the verified participant.')
  } catch {
    if (version === deskVersion) feedback('Could not download the pass.', true)
  } finally {
    button.disabled = false
  }
}

function reviewDecision(status) {
  const event = adminEvents.find(event => event.id === adminEvent)
  if (event) void adminChange('moderation', { status, version: event.review_version })
}
el('approve-event').addEventListener('click', () => reviewDecision('published'))
el('discard-edits').addEventListener('click', () => {
  if (window.confirm('Discard the proposed edits and keep the current listing?')) reviewDecision('discarded')
})
el('admin-delete').addEventListener('click', () => {
  if (window.confirm('Delete this event? Registration and check-in will stop. Attendance records will be kept.')) {
    void adminChange('moderation', { status: 'deleted' })
  }
})
el('admin-restore').addEventListener('click', () => void adminChange('moderation', { status: 'restored' }))
el('hide-event').addEventListener('click', () => void adminChange('moderation', { status: 'hidden' }))
el('reset-organizer').addEventListener('click', () => {
  const event = adminEvents.find(event => event.id === adminEvent)
  if (!event) return
  if (!event.has_organizer || window.confirm('Replace the chosen event’s organizer key? The previous key will stop working.')) {
    void adminChange('organizer-key', {})
  }
})

el('admin-event').addEventListener('change', () => {
  adminEvent = el('admin-event').value
  clearReplacementKey()
  el('moderation-message').textContent = ''
  showModeration()
  deskVersion++
  stopCamera()
  roster = []
  renderRoster()
  for (const id of ['total', 'arrived', 'pending']) el(id).textContent = '—'
  feedback('')
  void refresh()
})

function setOrganizerKey(key) {
  if (organizerKey !== key) clearPoster(el('organizer-poster'))
  organizerKey = key
  saveStored(sessionStorage, organizerSessionKey, key || null)
}

function showOrganizerKey() {
  el('issued-key').value = organizerKey
  el('organizer-access-key').hidden = !organizerKey
  el('download-organizer-key').href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(organizerKey)
}

async function loadCounts() {
  const key = organizerKey
  if (!key) return
  try {
    const response = await api('organizer/counts', { headers: { Authorization: 'Bearer ' + key } })
    const data = await response.json()
    if (key !== organizerKey) return
    if (!response.ok) {
      if (response.status === 401) {
        setOrganizerKey('')
        organizerEvent = null
        el('organizer-counts').hidden = true
        showOrganizerKey()
        stopEditing()
      }
      el('counts-message').textContent = data.message
      return
    }
    organizerEvent = data
    el('counts-message').textContent = ''
    el('counts-event').textContent = data.name
    el('organizer-registered').textContent = data.registered
    el('organizer-arrived').textContent = data.checkedIn
    const status = { pending: 'Waiting for admin approval', published: 'Published', hidden: 'Hidden by admin' }
    const deleted = Boolean(data.deleted_at)
    el('organizer-status').textContent = deleted ? 'Deleted · Registration and check-in closed'
      : [status[data.status], data.draft && 'Edits waiting for review',
        'Registration ' + (data.registration_open ? 'enabled' : 'closed')].filter(Boolean).join(' · ')
    for (const id of ['edit-event', 'toggle-registration', 'organizer-delete']) el(id).hidden = deleted
    if (deleted && editingEvent) stopEditing()
    const registrationLink = new URL('/#register/' + encodeURIComponent(data.id), location.origin).href
    const share = el('share-registration')
    if (el('registration-link').value !== registrationLink || deleted || data.status !== 'published') {
      el('share-message').textContent = ''
    }
    share.hidden = deleted || data.status !== 'published'
    el('registration-link').value = registrationLink
    const proposed = data.draft || data
    void privatePoster('organizer-poster', { ...data, name: proposed.name, has_poster: proposed.has_poster }, 'organizer/poster', key)
    el('published-event').href = registrationLink
    el('toggle-registration').textContent = data.registration_open ? 'Close registration' : 'Reopen registration'
    el('organizer-counts').hidden = false
  } catch {
    if (key === organizerKey) el('counts-message').textContent = 'Could not load totals. Try again.'
  }
}

function stopEditing() {
  editingEvent = false
  el('organizer-proof-field').hidden = false
  el('organizer-proof').disabled = false
  el('event-form').reset()
  clearPoster(el('poster-upload-preview'))
  el('remove-poster-label').hidden = true
  el('program-zone').value = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  el('event-form-title').textContent = 'Submit an event'
  el('event-submit').textContent = 'Submit for review'
  el('cancel-edit').hidden = true
}

el('counts-form').addEventListener('submit', event => {
  event.preventDefault()
  if (editingEvent) stopEditing()
  setOrganizerKey(el('organizer-key').value.trim())
  el('organizer-key').value = ''
  el('organizer-counts').hidden = true
  showOrganizerKey()
  void loadCounts()
})
el('copy-registration-link').addEventListener('click', async () => {
  const field = el('registration-link')
  const key = organizerKey
  const link = field.value
  try {
    await navigator.clipboard.writeText(link)
    if (key === organizerKey && field.value === link && !el('share-registration').hidden) {
      el('share-message').textContent = 'Registration link copied.'
    }
  } catch {
    if (key !== organizerKey || field.value !== link || el('share-registration').hidden) return
    field.select()
    el('share-message').textContent = 'Select and copy the registration link from the field above.'
  }
})
el('download-attendance').addEventListener('click', async event => {
  if (!organizerEvent || !organizerKey) return
  const button = event.currentTarget
  const key = organizerKey
  const id = organizerEvent.id
  button.disabled = true
  el('counts-message').textContent = ''
  try {
    const response = await api('organizer/report', { headers: { Authorization: 'Bearer ' + key } })
    if (!response.ok) throw new Error('Report unavailable')
    const blob = await response.blob()
    if (key !== organizerKey) return
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = href
    link.download = 'attendance-' + id + '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
  } catch {
    if (key === organizerKey) el('counts-message').textContent = 'Could not download the attendance report. Try again.'
  } finally {
    button.disabled = false
  }
})
el('lock-counts').addEventListener('click', () => {
  setOrganizerKey('')
  organizerEvent = null
  el('organizer-counts').hidden = true
  showOrganizerKey()
  if (editingEvent) stopEditing()
  el('organizer-key').focus()
})

el('edit-event').addEventListener('click', () => {
  if (!organizerEvent) return
  editingEvent = true
  el('organizer-proof-field').hidden = true
  el('organizer-proof').disabled = true
  const event = organizerEvent.draft || organizerEvent
  el('remove-poster-label').hidden = !event.has_poster
  el('remove-poster').checked = false
  const values = {
    name: event.name, eventDate: event.event_date, eventTime: event.event_time,
    timeZone: event.time_zone, venue: event.venue, description: event.description, contact: event.contact,
  }
  for (const [name, value] of Object.entries(values)) {
    el('event-form').elements.namedItem(name).value = value || ''
  }
  el('event-form-title').textContent = 'Edit your event'
  el('event-submit').textContent = 'Submit changes for review'
  el('cancel-edit').hidden = false
  el('event-result').textContent = ''
  el('program-name').focus()
})
el('cancel-edit').addEventListener('click', stopEditing)

async function saveOrganizerEvent(body) {
  return api('organizer/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + organizerKey },
    body: JSON.stringify(body),
  })
}

el('toggle-registration').addEventListener('click', async event => {
  if (!organizerEvent) return
  const button = event.currentTarget
  button.disabled = true
  try {
    const response = await saveOrganizerEvent({ registrationOpen: !organizerEvent.registration_open })
    const result = await response.json()
    await Promise.all([loadEvents(), loadCounts()])
    el('counts-message').textContent = result.message
  } catch {
    el('counts-message').textContent = 'Could not update registration. Try again.'
  } finally {
    button.disabled = false
  }
})

el('organizer-delete').addEventListener('click', async event => {
  if (!organizerEvent || organizerEvent.deleted_at ||
      !window.confirm('Delete your event? Registration and check-in will stop. The site admin can restore it.')) return
  const button = event.currentTarget
  button.disabled = true
  try {
    const response = await saveOrganizerEvent({ deleteEvent: true })
    const result = await response.json()
    await Promise.all([loadEvents(), loadCounts()])
    el('counts-message').textContent = result.message
  } catch {
    el('counts-message').textContent = 'Could not delete the event. Try again.'
  } finally {
    button.disabled = false
  }
})

const posterTypes = ['image/jpeg', 'image/png', 'image/webp']

function validPosterFile(file) {
  return posterTypes.includes(file.type) && file.size <= 12 * 1024 * 1024
}

el('program-poster').addEventListener('change', event => {
  const preview = el('poster-upload-preview')
  clearPoster(preview)
  const [file] = event.currentTarget.files
  if (!file) return
  if (!validPosterFile(file)) {
    event.currentTarget.value = ''
    el('event-result').textContent = 'Choose a JPG, PNG, or WebP up to 12 MB.'
    return
  }
  el('event-result').textContent = ''
  preview.src = URL.createObjectURL(file)
  preview.hidden = false
})

async function encodePoster(file) {
  if (!validPosterFile(file)) throw new Error('Choose a JPG, PNG, or WebP up to 12 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    try { await image.decode() } catch { throw new Error('That poster image could not be opened.') }
    const posterCanvas = document.createElement('canvas')
    const ctx = posterCanvas.getContext('2d')
    const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight))
    for (const reduction of [1, .8, .64, .5]) {
      posterCanvas.width = Math.max(1, Math.round(image.naturalWidth * scale * reduction))
      posterCanvas.height = Math.max(1, Math.round(image.naturalHeight * scale * reduction))
      ctx.drawImage(image, 0, 0, posterCanvas.width, posterCanvas.height)
      const data = posterCanvas.toDataURL('image/webp', .8)
      const prefix = 'data:image/webp;base64,'
      if (data.startsWith(prefix) && data.length - prefix.length <= 349524) return data.slice(prefix.length)
    }
    throw new Error('Could not resize this poster. Try a smaller image.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

el('event-form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const button = el('event-submit')
  const wasEditing = editingEvent
  button.disabled = true
  el('event-result').textContent = ''
  try {
    const body = Object.fromEntries(new FormData(form))
    const [poster] = el('program-poster').files
    try {
      if (poster) body.poster = await encodePoster(poster)
      else if (wasEditing && el('remove-poster').checked) body.poster = null
    } catch (error) {
      el('event-result').textContent = error.message
      return
    }
    const response = wasEditing ? await saveOrganizerEvent(body) : await api('events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok) {
      el('event-result').textContent = result.message
      return
    }
    stopEditing()
    if (result.organizerKey) {
      setOrganizerKey(result.organizerKey)
      showOrganizerKey()
    }
    el('event-result').textContent = wasEditing ? result.message : 'Your event is waiting for admin approval.'
    await Promise.all([loadEvents(), loadCounts()])
  } catch {
    el('event-result').textContent = 'Could not save the event. Try again.'
  } finally {
    button.disabled = false
  }
})

function showPage(moveFocus = false) {
  const showAdmin = ['#check-in', '#how-it-works'].includes(location.hash)
  const showOrganizer = location.hash === '#organizer'
  const showPasses = location.hash === '#passes'
  const showRegistration = location.hash.startsWith('#register/')
  const selected = registrationEvent()
  el('check-in').hidden = !showAdmin
  el('organizer').hidden = !showOrganizer
  el('register').hidden = !showRegistration
  el('passes').hidden = !showPasses
  el('events').hidden = showAdmin || showOrganizer || showRegistration || showPasses
  if (showPasses) renderSavedPasses()
  if (showRegistration) {
    el('register-title').textContent = selected ? 'Register for ' + selected.name : 'Event unavailable'
    renderEventDetails(selected)
    renderPass(selected)
  }

  if (showAdmin) void openAdmin()
  else {
    deskVersion++
    stopCamera()
  }
  if (showOrganizer && organizerKey) {
    showOrganizerKey()
    void loadCounts()
  }
  if (location.hash === '#how-it-works') el('how-it-works').open = true
  if (moveFocus && location.hash !== '#how-it-works') {
    el(showAdmin ? 'event' : showOrganizer ? 'organizer-title' : showRegistration ? 'register-title' : showPasses ? 'passes-title' : 'events-title').focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}

window.addEventListener('pagehide', stopCamera)
window.addEventListener('hashchange', async () => {
  const destination = location.hash
  if (destination.startsWith('#register/') && !registrationEvent()) await loadEvents()
  if (destination === location.hash) showPage(true)
})
setInterval(() => {
  if (!el('check-in').hidden && !el('desk').hidden) void refresh()
  if (!el('organizer').hidden && organizerKey) void loadCounts()
}, 3000)
el('program-zone').value = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
el('remember-admin').checked = Boolean(adminKey)
setInterval(() => {
  if (!el('check-in').hidden && !el('desk').hidden) void loadAdminEvents()
}, 15000)
void loadEvents().then(() => showPage())
