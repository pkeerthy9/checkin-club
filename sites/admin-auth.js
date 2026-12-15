const origin = 'https://checkin-club.checkinclub-apps.workers.dev'
const sessionCookie = '__Host-checkin-admin'
const encoder = new TextEncoder()
const lifetime = 8 * 60 * 60
const attemptWindow = 15 * 60
const attemptLimit = 8
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))

function configured(env) {
  return typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= 16 && env.ADMIN_PASSWORD.length <= 128
}

function cookie(request, name) {
  return (request.headers.get('Cookie') || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='))?.slice(name.length + 1) || ''
}

function setCookie(value, maxAge) {
  return sessionCookie + '=' + value + '; Path=/; Max-Age=' + maxAge + '; Secure; HttpOnly; SameSite=Strict'
}

const json = (data, status = 200, headers = {}) => Response.json(data, {
  status, headers: { ...headers, 'Cache-Control': 'no-store' },
})

async function signingKey(env, usage) {
  return crypto.subtle.importKey('raw', encoder.encode(env.ADMIN_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, [usage])
}
async function sign(env, value) {
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env, 'sign'), encoder.encode(value))))
}

export async function hasAdminSession(request, env) {
  if (!configured(env) || new URL(request.url).origin !== origin) return false
  const session = cookie(request, sessionCookie)
  if (!/^\d{10}\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(session)) return false
  const [expires, nonce, signature] = session.split('.')
  const now = Math.floor(Date.now() / 1000)
  if (+expires <= now || +expires > now + lifetime) return false
  const bytes = Uint8Array.from(signature.match(/../g), byte => Number.parseInt(byte, 16))
  return crypto.subtle.verify('HMAC', await signingKey(env, 'verify'), bytes, encoder.encode('checkin-admin:' + expires + '.' + nonce))
}

async function readLogin(request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let size = 0
  let content = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 2048) {
      await reader.cancel()
      return null
    }
    content += decoder.decode(value, { stream: true })
  }
  try { return JSON.parse(content + decoder.decode()) } catch { return null }
}

async function checkPassword(expected, supplied) {
  const [left, right] = await Promise.all([expected, supplied].map(async value =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))),
  ))
  let difference = 0
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i]
  return difference === 0
}

export async function adminAuth(request, env) {
  const url = new URL(request.url)
  if (url.pathname === '/api/admin/session' && request.method === 'GET') {
    return json({ mode: 'password', configured: configured(env) && url.origin === origin, signedIn: await hasAdminSession(request, env) })
  }
  if (url.pathname === '/admin-key-setup' && request.method === 'GET') {
    return new Response(null, { status: 303, headers: { Location: '/#check-in', 'Cache-Control': 'no-store' } })
  }
  if (!['/auth/login', '/auth/logout'].includes(url.pathname) || request.method !== 'POST') return null
  if (request.headers.get('Origin') !== origin || url.origin !== origin) return json({ message: 'Invalid request origin.' }, 403)
  if (url.pathname === '/auth/logout') {
    return new Response(null, { status: 204, headers: { 'Set-Cookie': setCookie('', 0), 'Cache-Control': 'no-store' } })
  }
  if (!configured(env)) return json({ message: 'The site owner needs to add the ADMIN_PASSWORD secret in Cloudflare.' }, 503)

  const submitted = await readLogin(request)
  if (typeof submitted?.username !== 'string' || typeof submitted?.password !== 'string' ||
      submitted.username.length > 64 || submitted.password.length > 128) {
    return json({ message: 'Enter your username and password.' }, 400)
  }

  const now = Math.floor(Date.now() / 1000)
  const client = await sign(env, 'checkin-login-client:' + (request.headers.get('CF-Connecting-IP') || 'unknown'))
  const [, counted] = await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_login_attempts WHERE expires_at <= ?').bind(now),
    env.DB.prepare(`
      INSERT INTO admin_login_attempts (client, attempts, expires_at) VALUES (?, 1, ?)
      ON CONFLICT (client) DO UPDATE SET attempts = MIN(attempts + 1, ?)
      RETURNING attempts, expires_at
    `).bind(client, now + attemptWindow, attemptLimit + 1),
  ])
  const attempt = counted.results[0]
  if (attempt.attempts > attemptLimit) {
    return json({ message: 'Too many sign-in attempts. Wait 15 minutes and try again.' }, 429, {
      'Retry-After': String(attempt.expires_at - now),
    })
  }

  const correct = await checkPassword(env.ADMIN_PASSWORD, submitted.password)
  if (!correct || submitted.username.trim() !== 'admin') return json({ message: 'The username or password did not match.' }, 401)
  await env.DB.prepare('DELETE FROM admin_login_attempts WHERE client = ?').bind(client).run()
  const payload = (now + lifetime) + '.' + random()
  const signature = await sign(env, 'checkin-admin:' + payload)
  return json({ signedIn: true }, 200, { 'Set-Cookie': setCookie(payload + '.' + signature, lifetime) })
}
