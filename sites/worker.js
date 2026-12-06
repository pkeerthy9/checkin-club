import { handleApi } from '../api.js'
import assets from 'check-in-assets'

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
    const email = request.headers.get('oai-authenticated-user-email')?.toLowerCase()
    const userId = request.headers.get('oai-authenticated-user-id')
    const isAdmin = Boolean(userId && email && email === env.ADMIN_EMAIL?.toLowerCase())
    const query = {
      first: (sql, ...values) => env.DB.prepare(sql).bind(...values).first(),
      all: async (sql, ...values) => (await env.DB.prepare(sql).bind(...values).all()).results,
    }
    try {
      return await handleApi(request, { query, isAdmin, event: env.EVENT_NAME || 'Campus Hackathon', hosted: true })
    } catch (error) {
      console.error(error)
      return Response.json({ message: 'Server error. Try again.' }, {
        status: 500,
        headers: { 'Cache-Control': 'no-store' },
      })
    }
  },
}
