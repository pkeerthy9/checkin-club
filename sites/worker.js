import { handleApi } from '../api.js'
import assets from 'check-in-assets'
import { adminAuth, hasAdminSession } from './admin-auth.js'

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
      const authResponse = await adminAuth(request, env)
      if (authResponse) return authResponse
      const isAdmin = await hasAdminSession(request, env)
      if (isAdmin && request.method !== 'GET' && request.headers.get('Origin') !== new URL(request.url).origin) {
        return Response.json({ message: 'Invalid request origin.' }, { status: 403 })
      }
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
