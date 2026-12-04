/**
 * E152：request requestId 回退 / GET 缓存键 / 请求拦截器出错上报（docs/test_cases.md §4.11，UT-FE-COV-44、45）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'

vi.mock('@/monitoring', () => ({
  captureApiError: vi.fn(),
  captureApiTiming: vi.fn(),
}))

import { captureApiError, captureApiTiming } from '@/monitoring'
import service, { clearCache, createRequestId, del, get, post, request, update } from '@/utils/request'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 记录每次真正落到网络层的请求（方法 + URL），并返回成功业务体。 */
const installAdapter = (body: unknown = { code: 0, message: 'ok', data: { ok: true } }) => {
  const calls: Array<{ method: string; url: string }> = []
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    calls.push({ method: String(config.method), url: String(config.url) })
    return { data: body, status: 200, statusText: 'OK', headers: {}, config }
  }
  service.defaults.adapter = adapter
  return calls
}

describe('request coverage (E152)', () => {
  beforeEach(() => {
    localStorage.clear()
    clearCache()
    vi.clearAllMocks()
  })

  afterEach(() => {
    delete (service.defaults as { adapter?: AxiosAdapter }).adapter
    clearCache()
    vi.unstubAllGlobals()
  })

  it('UT-FE-COV-44: request：requestId 回退（无 crypto.randomUUID）', () => {
    // 有 randomUUID 时优先使用
    const native = vi.fn(() => 'native-uuid')
    vi.stubGlobal('crypto', { randomUUID: native })
    expect(createRequestId()).toBe('native-uuid')
    expect(native).toHaveBeenCalledTimes(1)

    // A：randomUUID 置为 undefined 走回退
    vi.stubGlobal('crypto', { randomUUID: undefined })
    const ids = new Set<string>()
    for (let i = 0; i < 20; i += 1) {
      const id = createRequestId()
      expect(id).toMatch(UUID_V4)
      ids.add(id)
    }
    expect(ids.size).toBeGreaterThan(1)
  })

  it('UT-FE-COV-44: request：GET 缓存键按 user_profile 命名空间且三种前置均命中', async () => {
    const cases: Array<{ label: string; profile: string | null }> = [
      { label: '合法 JSON', profile: JSON.stringify({ username: 'u1' }) },
      { label: '非法 JSON', profile: '{not-json' },
      { label: '无该键', profile: null },
      { label: '合法 JSON 但无 username', profile: JSON.stringify({ id: 1 }) },
    ]
    for (const { label, profile } of cases) {
      clearCache()
      localStorage.clear()
      if (profile !== null) localStorage.setItem('user_profile', profile)
      const calls = installAdapter()
      const first = await get('/probe', { a: 1 }, { cache: true })
      const second = await get('/probe', { a: 1 }, { cache: true })
      expect(first, label).toEqual({ ok: true })
      expect(second, label).toEqual({ ok: true })
      expect(calls.length, `${label}：第二次相同请求应命中缓存`).toBe(1)

      // 不同 params 不共用缓存
      await get('/probe', { a: 2 })
      expect(calls.length, label).toBe(2)
    }

    // 非法 JSON / 无 username 归入 guest：写入 guest 缓存后切换为 u1，同 URL 不命中
    clearCache()
    localStorage.clear()
    const calls = installAdapter()
    await get('/shared', { p: 1 })
    expect(calls.length).toBe(1)
    localStorage.setItem('user_profile', '{bad')
    await get('/shared', { p: 1 })
    expect(calls.length).toBe(1) // 非法 JSON 仍是 guest，命中
    localStorage.setItem('user_profile', JSON.stringify({ username: 'u1' }))
    await get('/shared', { p: 1 })
    expect(calls.length).toBe(2) // u1 命名空间未命中 guest 缓存
    await get('/shared', { p: 1 })
    expect(calls.length).toBe(2)
  })

  it('UT-FE-COV-44: request：cache 为数字时 TTL 到期后重新请求', async () => {
    const calls = installAdapter()
    await get('/ttl', undefined, { cache: 1 })
    await new Promise((r) => setTimeout(r, 15))
    await get('/ttl', undefined, { cache: 1 })
    expect(calls.length).toBe(2)

    // cache:false 每次都发请求
    await get('/nocache', undefined, { cache: false })
    await get('/nocache', undefined, { cache: false })
    expect(calls.filter((c) => c.url === '/nocache').length).toBe(2)
  })

  it('UT-FE-COV-44: request：post/del/update 不命中缓存且方法正确', async () => {
    const calls = installAdapter()

    await post('/w', { a: 1 })
    await post('/w', { a: 1 })
    await del('/w', { id: 1 })
    await del('/w', { id: 1 })
    await update('/w', { a: 1 })
    await update('/w', { a: 1 })
    // 直接以 request 传入 cache:true + 非 GET 方法，同样绕过缓存
    await request({ url: '/w', method: 'POST', cache: true })
    await request({ url: '/w', method: 'POST', cache: true })

    expect(calls.length).toBe(8)
    expect(calls.map((c) => c.method.toUpperCase())).toEqual([
      'POST',
      'POST',
      'DELETE',
      'DELETE',
      'PUT',
      'PUT',
      'POST',
      'POST',
    ])
  })

  it('UT-FE-COV-44: request：响应拦截器上报耗时、业务错误并透传 data', async () => {
    installAdapter({ code: 0, message: 'ok', data: { v: 1 } })
    await expect(get('/ok-timing', undefined, { cache: false })).resolves.toEqual({ v: 1 })
    expect(captureApiTiming).toHaveBeenCalledTimes(1)
    expect(vi.mocked(captureApiTiming).mock.calls[0]![0]).toMatchObject({ ok: true, status: 200, url: '/ok-timing' })
    expect(captureApiError).not.toHaveBeenCalled()

    installAdapter({ code: 1001, message: 'biz-fail', data: null })
    await expect(get('/biz', undefined, { cache: false })).rejects.toThrow('biz-fail')
    expect(captureApiError).toHaveBeenCalledTimes(1)
    expect(vi.mocked(captureApiError).mock.calls[0]![1]).toMatchObject({ message: 'business_error', ok: false })

    // code !== 0 且无 message：兜底文案 Error
    installAdapter({ code: 1, data: null })
    await expect(get('/biz2', undefined, { cache: false })).rejects.toThrow('Error')
  })

  it('UT-FE-COV-44: request：请求拦截器注入 x-request-id 与 Bearer token', async () => {
    localStorage.setItem('token', 'tk-1')
    let seen: Record<string, unknown> = {}
    service.defaults.adapter = async (config) => {
      seen = { ...(config.headers as unknown as Record<string, unknown>) }
      return { data: { code: 0, data: 1 }, status: 200, statusText: 'OK', headers: {}, config }
    }
    await get('/hdr', undefined, { cache: false })
    expect(seen['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
    expect(seen['Authorization']).toBe('Bearer tk-1')
  })

  it('UT-FE-COV-45: request：请求拦截器出错上报并 reject', async () => {
    const handlers = (service.interceptors.request as unknown as {
      handlers: Array<{ fulfilled?: unknown; rejected?: (e: unknown) => Promise<never> } | null>
    }).handlers
    const rejected = handlers.find((h) => h && typeof h.rejected === 'function')!.rejected!

    const err = new Error('req-fail')
    const result = rejected(err)
    await expect(result).rejects.toBe(err)

    expect(captureApiError).toHaveBeenCalledTimes(1)
    expect(vi.mocked(captureApiError).mock.calls[0]![0]).toBe(err)
    expect(vi.mocked(captureApiError).mock.calls[0]![1]).toMatchObject({ message: 'request_interceptor_error' })
  })
})
