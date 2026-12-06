const el = id => document.getElementById(id)
const video = el('video')
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d', { willReadFrequently: true })
let adminKey = ''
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
  if (adminKey && path !== 'register') headers.Authorization = 'Bearer ' + adminKey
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
  const checkingKey = adminKey
  try {
    const response = await api('attendees')
    if (checkingKey !== adminKey) return false
    if (response.status === 401) {
      lockDesk()
      return false
    }
    if (!response.ok) throw new Error('Roster unavailable')
    const data = await response.json()
    if (checkingKey !== adminKey) return false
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
    if (checkingKey !== adminKey) return false
    el('connection').hidden = false
    el('connection').textContent = 'Could not refresh attendance. Retrying shortly.'
    return false
  }
}

async function submitCode(value) {
  const code = value.trim()
  if (!code || busy) return
  busy = true
  try {
    const response = await api('check-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
    const result = await response.json()
    feedback(result.message, !response.ok)
    if (response.ok) el('code').value = ''
    await refresh()
  } catch {
    feedback('Connection failed. Try the pass again.', true)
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
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
    })
    if (el('desk').hidden || el('check-in').hidden) {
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

el('registration').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const button = form.querySelector('button')
  button.disabled = true
  el('registration-error').textContent = ''
  try {
    const response = await api('register', {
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
    el('pass-image').src = imageUrl
    el('pass-download').href = imageUrl
    el('pass-code').textContent = result.code
    form.reset()
    form.hidden = true
    el('pass').hidden = false
    el('pass-title').focus()
  } catch {
    el('registration-error').textContent = 'Could not complete registration. Check your connection and try again.'
  } finally {
    button.disabled = false
  }
})

function showPage(moveFocus = false) {
  const showAdmin = ['#check-in', '#how-it-works'].includes(location.hash)
  const showRegistration = location.hash === '#register'
  el('check-in').hidden = !showAdmin
  el('register').hidden = !showRegistration
  el('events').hidden = showAdmin || showRegistration

  if (showAdmin && adminKey) void refresh()
  else if (showAdmin) lockDesk()
  else stopCamera()
  if (location.hash === '#how-it-works') el('how-it-works').open = true
  if (moveFocus && location.hash !== '#how-it-works') {
    el(showAdmin ? 'event' : showRegistration ? 'register-title' : 'events-title').focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}

window.addEventListener('pagehide', stopCamera)
window.addEventListener('hashchange', () => showPage(true))
setInterval(() => {
  if (!el('check-in').hidden && !el('desk').hidden) void refresh()
}, 3000)

async function loadEvent() {
  try {
    const response = await api('event')
    const data = await response.json()
    if (!response.ok) throw new Error('Event unavailable')
    el('event-name').textContent = data.event
    el('register-title').textContent = 'Register for ' + data.event
  } catch {
    el('connection').hidden = false
    el('connection').textContent = 'Could not load event settings.'
  }
  showPage()
}

void loadEvent()
