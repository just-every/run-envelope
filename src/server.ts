import { withDemo } from './modules/demo/index.mjs'
import { seedDemo } from './demo'
import { payrollDemoBindings } from './demo/bindings'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, runtimeBindings, type Bindings } from './auth.server'
import { identity, alternative } from './identity'
import { operatorAuth } from './auth.server'
import { agentResponse } from './envelope/door'
import { payrollResponse } from './envelope/http'

const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', (context) => context.json({ status: 'ok', ...deploymentHealth(context.env) }))

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default withDemo<Bindings, ExportedHandler<Bindings>>({
  async fetch(request, original, execution) {
    const asset = await staticAssetResponse(request, original)
    if (asset) return asset
    const env = await payrollDemoBindings(original)
    const agent = await agentResponse(request, runtimeBindings(env), execution)
    if (agent) return rejectedResponse(request, agent)
    const auth = await authResponse(request, env)
    if (auth) return auth
    const payroll = await payrollResponse(request, runtimeBindings(env), operatorAuth(runtimeBindings(env)))
    if (payroll) return rejectedResponse(request, payroll)
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const lobby = await lobbyResponse(request, runtimeBindings(env), identity)
    if (lobby) {
      if (request.method !== 'GET' || !lobby.ok) return lobby
      const html = (await lobby.text()).replace('</h1>', `</h1><p class="credit">${identity.tagline}<br>${alternative}</p>`)
      return new Response(html, { status: lobby.status, headers: lobby.headers })
    }
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
} satisfies ExportedHandler<Bindings>, { seed: seedDemo })
