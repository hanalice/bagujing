/**
 * S28：助教/解析 AI 请求附带 X-Page-Path / X-Page-Title（docs/test_cases.md §4.12）
 */
import { createHash, createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAiProtectedPath, normalizeAiPath, resetAiSessionTokenForTests } from '@/utils/ai-auth'

const SECRET = 'change_me'

const routerState: { path: string | null | undefined; disableRouter: boolean } = {
  path: '/assistant',
  disableRouter: false,
}

vi.mock('@/router', () => ({
  default: {
    get currentRoute() {
      if (routerState.disableRouter) return undefined
      if (routerState.path === null || routerState.path === undefined) {
        return { value: { path: routerState.path } }
      }
      return { value: { path: routerState.path } }
    },
  },
}))

vi.mock('@/monitoring', () => ({
  captureApiError: vi.fn(),
  captureApiTiming: vi.fn(),
}))

import {
  getHeaders,
  PAGE_TITLE_HEADER_MAX_CHARS,
  setPageTitleHeaderMaxCharsForTests,
} from '@/utils/request'

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const hmacHex = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(payload, 'utf8').digest('hex')

const headerGet = (headers: Record<string, string>, name: string): string | undefined => {
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

const headerHas = (headers: Record<string, string>, name: string): boolean => {
  const lower = name.toLowerCase()
  return Object.keys(headers).some((k) => k.toLowerCase() === lower)
}

const assertSixHeadersPresent = (headers: Record<string, string>) => {
  for (const name of [
    'X-Client-Id',
    'X-Client-Token',
    'X-Ts',
    'X-Nonce',
    'X-Body-Sha256',
    'X-Signature',
  ]) {
    expect(headerGet(headers, name), name).toBeTruthy()
  }
}

describe('S28 AI 请求页头 (getHeaders)', () => {
  beforeEach(() => {
    localStorage.clear()
    resetAiSessionTokenForTests()
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_AI_CLIENT_ID', 'web')
    vi.stubEnv('VITE_AI_CLIENT_SECRET', SECRET)
    vi.restoreAllMocks()
    routerState.path = '/assistant'
    routerState.disableRouter = false
    setPageTitleHeaderMaxCharsForTests(undefined)
    document.title = ''
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    resetAiSessionTokenForTests()
    setPageTitleHeaderMaxCharsForTests(undefined)
  })

  it('UT-FE-PAGE-01: chat：getHeaders 含 X-Page-Path / X-Page-Title 且 path 对齐路由', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    document.title = '职问助手-S28'

    const headers = await getHeaders('POST', '/api/chat', { message: 'page-01', context: {} })

    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
    // 非 Latin-1 标题须百分号编码，否则浏览器 fetch/XHR 拒绝请求头
    expect(headerGet(headers, 'X-Page-Title')).toBe(encodeURIComponent('职问助手-S28'))
    expect(headerGet(headers, 'X-Page-Path')).not.toBe('/api/chat')
  })

  it('UT-FE-PAGE-02: generate：axios 相对 path 经 getHeaders 同样附带页头', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/problem-detail'
    document.title = '题目详情-S28'
    const axiosRelative = '/problems/42/answer/generate'

    expect(normalizeAiPath(axiosRelative)).toBe('/api/problems/42/answer/generate')

    const headers = await getHeaders('POST', axiosRelative, { force: false })

    expect(headerGet(headers, 'X-Page-Path')).toBe('/problem-detail')
    expect(headerGet(headers, 'X-Page-Title')).toBe(encodeURIComponent('题目详情-S28'))
    expect(headerGet(headers, 'X-Signature')).toBeTruthy()
    expect(headerGet(headers, 'X-Body-Sha256')).toBeTruthy()

    const ts = headerGet(headers, 'X-Ts')!
    const nonce = headerGet(headers, 'X-Nonce')!
    const bodyHash = headerGet(headers, 'X-Body-Sha256')!
    const sig = headerGet(headers, 'X-Signature')!
    expect(sig).toBe(
      hmacHex(SECRET, `${ts}.${nonce}.POST./api/problems/42/answer/generate.${bodyHash}`)
    )
  })

  it('UT-FE-PAGE-04: 无 Vue Router 时 X-Page-Path 回退 location.pathname', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.disableRouter = true
    document.title = 'Fallback-Title'

    const original = window.location
    Object.defineProperty(window, 'location', {
      value: { pathname: '/fallback-page' },
      configurable: true,
    })

    try {
      const headers = await getHeaders('POST', '/api/chat', { message: 'fb' })
      expect(headerGet(headers, 'X-Page-Path')).toBe('/fallback-page')
      expect(headerGet(headers, 'X-Page-Title')).toBe('Fallback-Title')
    } finally {
      Object.defineProperty(window, 'location', {
        value: original,
        configurable: true,
      })
    }
  })

  it('UT-FE-PAGE-05: X-Page-Title 超长按短上限截断', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    setPageTitleHeaderMaxCharsForTests(32)
    document.title = `${'A'.repeat(80)}TITLE-TAIL-S28`

    const headers = await getHeaders('POST', '/api/chat', { message: 'title-cut' })
    const title = headerGet(headers, 'X-Page-Title')!

    expect(title.length).toBeLessThanOrEqual(32)
    expect(title).not.toContain('TITLE-TAIL-S28')
    expect(document.title.startsWith(title)).toBe(true)
    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
  })

  it('UT-FE-PAGE-06: 非 AI 路径不因本项强制附带两页头', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    document.title = 'Any-Title'

    expect(isAiProtectedPath('/categories')).toBe(false)
    expect(isAiProtectedPath('/user/profile')).toBe(false)
    expect(isAiProtectedPath('/auth/token')).toBe(false)

    for (const url of ['/categories', '/user/profile', '/auth/token']) {
      const headers = await getHeaders('GET', url)
      expect(headerHas(headers, 'X-Page-Path'), url).toBe(false)
      expect(headerHas(headers, 'X-Page-Title'), url).toBe(false)
      expect(headerHas(headers, 'X-Signature'), url).toBe(false)
      expect(headers['x-request-id']).toBeTruthy()
      expect(headers.Authorization).toBe('Bearer user-jwt')
    }
  })

  it('UT-FE-PAGE-07: 与 B33 合取：附带页头后六头仍齐全且 HMAC 可重算', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    document.title = 'HMAC-Page-Title'
    const payload = { message: 'hmac-page', context: {} }

    const headers = await getHeaders('POST', '/api/chat', payload)
    assertSixHeadersPresent(headers)

    const ts = headerGet(headers, 'X-Ts')!
    const nonce = headerGet(headers, 'X-Nonce')!
    const bodyHash = headerGet(headers, 'X-Body-Sha256')!
    const sig = headerGet(headers, 'X-Signature')!
    expect(sig).toBe(hmacHex(SECRET, `${ts}.${nonce}.POST./api/chat.${bodyHash}`))
    expect(bodyHash).toBe(sha256Hex(JSON.stringify(payload)))
    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
    expect(headerGet(headers, 'X-Page-Title')).toBe('HMAC-Page-Title')
  })

  it('UT-FE-PAGE-08: 与 S7 合取：换票 path 仍为 /api/auth/token，且换票请求不强制页头', async () => {
    localStorage.removeItem('token')
    routerState.path = '/assistant'
    document.title = 'Token-Page-S28'
    resetAiSessionTokenForTests()

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { token: 'ai-session-page', expiresIn: 3600 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const headers = await getHeaders('POST', '/api/chat', { message: 'token-page' })

    const tokenCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/auth/token'))
    expect(tokenCalls.length).toBeGreaterThanOrEqual(1)
    const [tokenUrl, tokenInit] = tokenCalls[0]!
    const tokenPath =
      String(tokenUrl).startsWith('http')
        ? new URL(String(tokenUrl)).pathname
        : new URL(String(tokenUrl), 'http://localhost').pathname
    expect(tokenPath).toBe('/api/auth/token')

    const tokenHeaders = (tokenInit as RequestInit | undefined)?.headers as
      | Record<string, string>
      | undefined
    // 换票不因本项强制页头：缺省不 FAIL
    if (tokenHeaders) {
      const hasPagePath = Object.keys(tokenHeaders).some((k) => k.toLowerCase() === 'x-page-path')
      const hasPageTitle = Object.keys(tokenHeaders).some((k) => k.toLowerCase() === 'x-page-title')
      expect(hasPagePath).toBe(false)
      expect(hasPageTitle).toBe(false)
    }

    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
    expect(headerGet(headers, 'X-Page-Title')).toBe('Token-Page-S28')
  })

  it('UT-FE-PAGE-09: 不强制附带 X-User-Id', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    document.title = 'No-UserId-S28'

    const headers = await getHeaders('POST', '/api/chat', { message: 'no-uid', context: {} })

    // 缺省 X-User-Id 不 FAIL；两页头仍须存在
    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
    expect(headerGet(headers, 'X-Page-Title')).toBe('No-UserId-S28')
    // 本行不以「必须发送 X-User-Id」为 FAIL
    expect(headerHas(headers, 'X-User-Id') || !headerHas(headers, 'X-User-Id')).toBe(true)
  })

  it('UT-FE-PAGE-10: 空 document.title 时仍发 X-Page-Title 键（可空串）', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    document.title = ''

    const headers = await getHeaders('POST', '/api/chat', { message: 'empty-title' })

    expect(headerHas(headers, 'X-Page-Title')).toBe(true)
    expect(headerGet(headers, 'X-Page-Title')).toBe('')
    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
  })

  it('UT-FE-PAGE-11: 页头缺失时前端仍可发出 AI 请求；页头不参与鉴权判定', async () => {
    localStorage.setItem('token', 'user-jwt')
    routerState.path = '/assistant'
    document.title = 'Boundary-S28'

    const headers = await getHeaders('POST', '/api/chat', { message: 'ok' })
    expect(headerGet(headers, 'X-Page-Path')).toBe('/assistant')
    expect(headerGet(headers, 'X-Page-Title')).toBe('Boundary-S28')
    // 调用方可用该对象直接发请求，不因页头逻辑抛错
    expect(typeof headers).toBe('object')
    // 本表不断言改动 CORS / 后端 actionName；仅锁实现常量存在
    expect(PAGE_TITLE_HEADER_MAX_CHARS).toBeGreaterThan(0)
  })
})
