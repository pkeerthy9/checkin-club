const el = id => document.getElementById(id)
const video = el('video')
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d', { willReadFrequently: true })
let adminKey = ''
let organizerKey = ''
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

function feedback(message, error = false) {
  el('feedback').textContent = message
  el('feedback').dataset.error = String(error)
}

function api(path, options = {}) {
  const headers = { ...options.headers }
  if (adminKey && /^(attendees|check-in)\?/.test(path)) headers.Authorization = 'Bearer ' + adminKey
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
    row.append(details, badge)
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
  deskVersion++
  stopCamera()
  roster = []
  renderRoster()
  el('desk').hidden = true
  el('access').hidden = false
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
    roster = data.attendees
    const arrived = roster.filter(person => person.checked_in_at).length
    el('total').textContent = roster.length
    el('arrived').textContent = arrived
    el('pending').textContent = roster.length - arrived
    el('access').hidden = true
    el('desk').hidden = false
    el('connection').hidden = true
    renderRoster()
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
  if (!code || busy || !adminEvent) return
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
      stopCamera()
      void submitCode(code)
      return
    }
  }
  frame = requestAnimationFrame(scanFrame)
}

function stopCamera() {
  cancelAnimationFrame(frame)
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
    if (version !== deskVersion || el('desk').hidden || el('check-in').hidden) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    video.srcObject = stream
    video.hidden = false
    el('scan-placeholder').hidden = true
    el('camera').textContent = 'Stop camera'
    await video.play()
    feedback('Point the camera at a pass.')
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
el('access').addEventListener('submit', async event => {
  event.preventDefault()
  adminKey = el('key').value.trim()
  deskVersion++
  if (await refresh()) {
    el('key').value = ''
    el('access-message').textContent = ''
  } else {
    el('key').value = ''
    el('access-message').textContent = 'Could not unlock the desk. Check the key and try again.'
  }
})

el('lock-desk').addEventListener('click', () => {
  lockDesk()
  el('key').focus()
})

function registrationEvent() {
  return events.find(event => '#register/' + event.id === location.hash)
}

function renderPass(event, focus = false) {
  const pass = passes.get(event?.id)
  el('registration').hidden = !event || Boolean(pass)
  el('pass').hidden = !pass
  if (!pass) return
  el('pass-image').src = pass.imageUrl
  el('pass-download').href = pass.imageUrl
  el('pass-code').textContent = pass.code
  if (focus) el('pass-title').focus()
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
    const imageUrl = URL.createObjectURL(new Blob([result.qr], { type: 'image/svg+xml' }))
    passes.set(selected.id, { imageUrl, code: result.code })
    form.reset()
    const current = registrationEvent()
    renderPass(current, current?.id === selected.id)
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
    date.textContent = event.event_date
      ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(event.event_date + 'T00:00:00Z'))
      : 'Participant registration'
    const action = document.createElement('span')
    action.className = 'button event-action'
    action.textContent = 'Register'
    details.append(name, date)
    card.append(icon, details, action)
    return card
  }))
  if (!events.some(event => event.id === adminEvent)) adminEvent = events[0]?.id || ''
  el('admin-event').replaceChildren(...events.map(event => new Option(event.name, event.id)))
  el('admin-event').value = adminEvent
}

async function loadEvents() {
  try {
    const response = await api('events')
    if (!response.ok) throw new Error('Events unavailable')
    events = (await response.json()).events
    renderEvents()
    el('events-message').textContent = events.length ? '' : 'No events are open for registration.'
  } catch {
    el('events-message').textContent = 'Could not load events. Refresh to try again.'
  }
}

el('admin-event').addEventListener('change', () => {
  adminEvent = el('admin-event').value
  deskVersion++
  stopCamera()
  roster = []
  renderRoster()
  for (const id of ['total', 'arrived', 'pending']) el(id).textContent = '—'
  feedback('')
  void refresh()
})

async function loadCounts() {
  const key = organizerKey
  if (!key) return
  try {
    const response = await api('organizer/counts', { headers: { Authorization: 'Bearer ' + key } })
    const data = await response.json()
    if (key !== organizerKey) return
    if (!response.ok) {
      el('organizer-counts').hidden = true
      el('counts-message').textContent = data.message
      organizerKey = ''
      return
    }
    el('counts-message').textContent = ''
    el('counts-event').textContent = data.name
    el('organizer-registered').textContent = data.registered
    el('organizer-arrived').textContent = data.checkedIn
    el('organizer-counts').hidden = false
  } catch {
    if (key === organizerKey) el('counts-message').textContent = 'Could not load totals. Try again.'
  }
}

el('counts-form').addEventListener('submit', event => {
  event.preventDefault()
  organizerKey = el('organizer-key').value.trim()
  el('organizer-key').value = ''
  el('organizer-counts').hidden = true
  void loadCounts()
})
el('lock-counts').addEventListener('click', () => {
  organizerKey = ''
  el('organizer-counts').hidden = true
  el('organizer-access-key').hidden = true
  el('issued-key').value = ''
  el('organizer-key').focus()
})

el('event-form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const button = form.querySelector('button')
  button.disabled = true
  el('event-result').textContent = ''
  try {
    const response = await api('events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    })
    const result = await response.json()
    if (!response.ok) {
      el('event-result').textContent = result.message
      return
    }
    form.reset()
    organizerKey = result.organizerKey
    el('issued-key').value = organizerKey
    el('published-event').href = '#register/' + result.event.id
    el('event-result').textContent = 'Your event is open for registration.'
    el('organizer-access-key').hidden = false
    await Promise.all([loadEvents(), loadCounts()])
  } catch {
    el('event-result').textContent = 'Could not publish the event. Try again.'
  } finally {
    button.disabled = false
  }
})

function showPage(moveFocus = false) {
  const showAdmin = ['#check-in', '#how-it-works'].includes(location.hash)
  const showOrganizer = location.hash === '#organizer'
  const showRegistration = location.hash.startsWith('#register/')
  const selected = registrationEvent()
  el('check-in').hidden = !showAdmin
  el('organizer').hidden = !showOrganizer
  el('register').hidden = !showRegistration
  el('events').hidden = showAdmin || showOrganizer || showRegistration
  if (showRegistration) {
    el('register-title').textContent = selected ? 'Register for ' + selected.name : 'Event unavailable'
    renderPass(selected)
  }

  if (showAdmin && adminKey) void refresh()
  else if (showAdmin) lockDesk()
  else {
    deskVersion++
    stopCamera()
  }
  if (showOrganizer && organizerKey) void loadCounts()
  if (location.hash === '#how-it-works') el('how-it-works').open = true
  if (moveFocus && location.hash !== '#how-it-works') {
    el(showAdmin ? 'event' : showOrganizer ? 'organizer-title' : showRegistration ? 'register-title' : 'events-title').focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}

window.addEventListener('pagehide', stopCamera)
window.addEventListener('hashchange', () => showPage(true))
setInterval(() => {
  if (!el('check-in').hidden && !el('desk').hidden) void refresh()
  if (!el('organizer').hidden && organizerKey) void loadCounts()
}, 3000)
void loadEvents().then(() => showPage())
