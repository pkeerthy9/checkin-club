import { handleApi } from '../api.js'
import assets from 'check-in-assets'

async function hasAdminKey(request, expected) {
  const header = request.headers.get('Authorization') || ''
  if (!/^[0-9a-f]{64}$/.test(expected || '') || !/^Bearer [0-9a-f]{64}$/.test(header)) return false
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(header.slice(7)))
  const bytes = new Uint8Array(hash)
  let difference = 0
  for (let i = 0; i < bytes.length; i++) {
    difference |= bytes[i] ^ Number.parseInt(expected.slice(i * 2, i * 2 + 2), 16)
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
      const isAdmin = await hasAdminKey(request, env.ADMIN_KEY_SHA256)
      return await handleApi(request, { query, isAdmin, event: env.EVENT_NAME || 'Campus Hackathon' })
    } catch (error) {
      console.error(error)
      return Response.json({ message: 'Server error. Try again.' }, {
        status: 500,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
  },
}
