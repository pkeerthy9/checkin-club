const origin = 'https://checkin-club.checkinclub-apps.workers.dev'
const callbackUrl = origin + '/auth/github/callback'
const adminId = 238799950
const stateCookie = '__Host-checkin-oauth'
const sessionCookie = '__Host-checkin-admin'
const encoder = new TextEncoder()
const lifetime = 8 * 60 * 60
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))

function configured(env) {
  return Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET)
}

function cookie(request, name) {
  const header = request.headers.get('Cookie') || ''
  return header.split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='))?.slice(name.length + 1) || ''
}

function setCookie(name, value, maxAge, sameSite = 'Lax') {
  return name + '=' + value + '; Path=/; Max-Age=' + maxAge + '; Secure; HttpOnly; SameSite=' + sameSite
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  for (const value of cookies) headers.append('Set-Cookie', value)
  return new Response(null, { status: 303, headers })
}

const returnToAdmin = status => '/?admin_login=' + status + '#check-in'
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })

async function signingKey(env, usage) {
  return crypto.subtle.importKey('raw', encoder.encode(env.GITHUB_CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [usage])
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

export async function adminAuth(request, env) {
  const url = new URL(request.url)
  if (url.pathname === '/api/admin/session' && request.method === 'GET') {
    return json({ mode: 'github', configured: configured(env) && url.origin === origin, signedIn: await hasAdminSession(request, env) })
  }
  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    if (request.headers.get('Origin') !== origin || url.origin !== origin) return json({ message: 'Invalid origin.' }, 403)
    return new Response(null, { status: 204, headers: {
      'Set-Cookie': setCookie(sessionCookie, '', 0, 'Strict'), 'Cache-Control': 'no-store',
    } })
  }
  if (url.pathname === '/admin-key-setup' && request.method === 'GET') return redirect('/#check-in')
  if (request.method !== 'GET' || !['/auth/github', '/auth/github/callback'].includes(url.pathname)) return null
  if (!configured(env) || url.origin !== origin) return redirect(returnToAdmin('setup'))
  if (url.pathname === '/auth/github') {
    const state = random()
    const verifier = random()
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier)))
    const challenge = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    const signIn = new URL('https://github.com/login/oauth/authorize')
    signIn.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: callbackUrl,
      state, code_challenge: challenge, code_challenge_method: 'S256' })
    return redirect(signIn.href, [setCookie(stateCookie, state + '.' + verifier, 600)])
  }

  const cleared = setCookie(stateCookie, '', 0)
  const [state, verifier] = cookie(request, stateCookie).split('.')
  const code = url.searchParams.get('code')
  if (!state || !verifier || state !== url.searchParams.get('state') || !code) {
    return redirect(returnToAdmin('retry'), [cleared])
  }
  try {
    const exchange = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
        code, code_verifier: verifier, redirect_uri: callbackUrl }),
    })
    const token = (await exchange.json()).access_token
    if (!exchange.ok || typeof token !== 'string' || !token) return redirect(returnToAdmin('retry'), [cleared])
    const profile = await fetch('https://api.github.com/user', {
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'User-Agent': 'CheckIn-Club' },
    })
    if (!profile.ok) return redirect(returnToAdmin('retry'), [cleared])
    if ((await profile.json()).id !== adminId) return redirect(returnToAdmin('denied'), [cleared])

    const payload = (Math.floor(Date.now() / 1000) + lifetime) + '.' + random()
    const signature = hex(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env, 'sign'),
      encoder.encode('checkin-admin:' + payload))))
    return redirect('/#check-in', [cleared, setCookie(sessionCookie, payload + '.' + signature, lifetime)])
  } catch {
    return redirect(returnToAdmin('retry'), [cleared])
  }
}
