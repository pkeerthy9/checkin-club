import { handleApi } from '../api.js'
import assets from 'check-in-assets'

const keyPattern = /^[0-9a-f]{64}$/

function adminConfigured(env) {
  return keyPattern.test(env.ADMIN_KEY || env.ADMIN_KEY_SHA256 || '')
}

async function hasAdminKey(request, env) {
  const header = request.headers.get('Authorization') || ''
  if (!adminConfigured(env) || !/^Bearer [0-9a-f]{64}$/.test(header)) return false
  const supplied = header.slice(7)
  const expected = env.ADMIN_KEY || env.ADMIN_KEY_SHA256
  const candidate = env.ADMIN_KEY ? supplied : Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(supplied))),
    byte => byte.toString(16).padStart(2, '0'),
  ).join('')
  let difference = 0
  for (let i = 0; i < candidate.length; i++) {
    difference |= candidate.charCodeAt(i) ^ expected.charCodeAt(i)
  }
  return difference === 0
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    const asset = assets[path]
    if (request.method === 'GET' && Array.isArray(asset)) {
      const [content, type] = asset
      return new Response(content, {
        headers: { 'Content-Type': type + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
      })
    }
    const query = {
      first: (sql, ...values) => env.DB.prepare(sql).bind(...values).first(),
      all: async (sql, ...values) => (await env.DB.prepare(sql).bind(...values).all()).results,
    }
    try {
      if (path === '/api/admin/events' && !adminConfigured(env)) {
        return Response.json({ message: 'Admin access is not configured. Add the ADMIN_KEY secret in Cloudflare, then deploy.' }, {
          status: 503,
          headers: { 'Cache-Control': 'no-store' },
        })
      }
      const isAdmin = await hasAdminKey(request, env)
      return await handleApi(request, { query, isAdmin, event: env.EVENT_NAME })
    } catch (error) {
      console.error(error)
      return Response.json({ message: 'Server error. Try again.' }, {
        status: 500,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
  },
}
