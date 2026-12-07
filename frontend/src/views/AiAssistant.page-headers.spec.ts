/**
 * S28 UT-FE-PAGE-03：AiAssistant chat fetch 发出 X-Page-Path / X-Page-Title
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import AiAssistant from './AiAssistant.vue'

vi.mock('vue-router', () => ({
  useRoute: () => ({
    params: {},
    query: {},
    fullPath: '/assistant',
    path: '/assistant',
  }),
}))

vi.mock('@/router', () => ({
  default: {
    get currentRoute() {
      return { value: { path: '/assistant', name: 'ai-assistant' } }
    },
  },
}))

vi.mock('@/monitoring', () => ({
  captureAiEvent: vi.fn(),
  captureUiError: vi.fn(),
}))

const headerFromInit = (init: RequestInit | undefined, name: string): string => {
  const headers = init?.headers
  if (!headers) return ''
  if (headers instanceof Headers) {
    return headers.get(name) || headers.get(name.toLowerCase()) || ''
  }
  if (Array.isArray(headers)) {
    const hit = headers.find(([k]) => k.toLowerCase() === name.toLowerCase())
    return hit?.[1] ?? ''
  }
  const record = headers as Record<string, string>
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === name.toLowerCase()) return v
  }
  return ''
}

describe('AiAssistant page headers (S28)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    localStorage.clear()
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_AI_CLIENT_ID', 'web')
    vi.stubEnv('VITE_AI_CLIENT_SECRET', 'change_me')
    vi.restoreAllMocks()
    Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    document.title = 'AiAssistant-Title-S28'
  })

  afterEach(() => {
    if (app) {
      app.unmount()
      app = null
    }
    if (host) {
      host.remove()
      host = null
    }
    vi.unstubAllEnvs()
  })

  it('UT-FE-PAGE-03: AiAssistant chat fetch：发出头含两页头', async () => {
    localStorage.setItem('token', 'user-jwt-page')

    const sseBody = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"done"}\n\n'))
        controller.close()
      },
    })

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    )

    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(AiAssistant)
    const vm = app.mount(host) as unknown as { send: (msg?: string) => Promise<void> }

    await vm.send('page headers')
    await nextTick()

    expect(fetchMock).toHaveBeenCalled()
    const [url, init] = fetchMock.mock.calls[0]!
    const urlText = String(url)
    expect(urlText === '/api/chat' || new URL(urlText, 'http://localhost').pathname === '/api/chat').toBe(
      true
    )
    expect(String(init?.method || 'GET').toUpperCase()).toBe('POST')

    expect(headerFromInit(init, 'X-Page-Path')).toBe('/assistant')
    expect(headerFromInit(init, 'X-Page-Title')).toBe('AiAssistant-Title-S28')
  })
})
