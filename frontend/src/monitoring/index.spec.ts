/**
 * E152：monitoring 未配置 DSN 空转 / 初始化与采样率 / 慢请求与 URL 归一 / 错误与 AI 事件
 * （docs/test_cases.md §4.11，UT-FE-COV-40 ~ 43）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Sentry from '@sentry/vue'
import {
  captureAiEvent,
  captureApiError,
  captureApiTiming,
  captureUiError,
  initMonitoring,
  isMonitoringEnabled,
} from './index'

vi.mock('@sentry/vue', () => ({
  init: vi.fn(),
  addBreadcrumb: vi.fn(),
  captureMessage: vi.fn(),
  captureException: vi.fn(),
  browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
  replayIntegration: vi.fn(() => ({ name: 'Replay' })),
}))

const DSN = 'https://k@sentry.example/1'

describe('monitoring coverage (E152)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const initWith = (env: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string)
    vi.mocked(Sentry.init).mockClear()
    initMonitoring({ app: {} as never, router: {} as never })
    return vi.mocked(Sentry.init).mock.calls[0]?.[0] as Record<string, unknown>
  }

  it('UT-FE-COV-40: monitoring 未配置 DSN 全部空转', () => {
    vi.stubEnv('VITE_SENTRY_DSN', '')
    const err = new Error('x')

    expect(() => {
      initMonitoring({ app: {} as never, router: {} as never })
      captureApiTiming({ url: '/a', durationMs: 99999 })
      captureApiError(err, { url: '/a' })
      captureUiError(err, 'Login')
      captureAiEvent('x', 'error')
    }).not.toThrow()

    expect(isMonitoringEnabled()).toBe(false)
    expect(Sentry.init).not.toHaveBeenCalled()
    expect(Sentry.addBreadcrumb).not.toHaveBeenCalled()
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    expect(Sentry.captureException).not.toHaveBeenCalled()

    // 仅空白字符的 DSN 同样视为未配置
    vi.stubEnv('VITE_SENTRY_DSN', '   ')
    expect(isMonitoringEnabled()).toBe(false)
  })

  it('UT-FE-COV-41: monitoring 配置 DSN 后初始化与采样率夹取', () => {
    const rates: Array<[string | undefined, number]> = [
      ['5', 1],
      ['-1', 0],
      ['abc', 0.2],
    ]
    for (const [raw, expected] of rates) {
      const opts = initWith({ VITE_SENTRY_DSN: DSN, VITE_SENTRY_TRACES_SAMPLE_RATE: raw })
      expect(Sentry.init).toHaveBeenCalledTimes(1)
      expect(opts.dsn).toBe(DSN)
      expect(opts.tracesSampleRate).toBe(expected)
      expect(isMonitoringEnabled()).toBe(true)
      vi.clearAllMocks()
    }

    // 传播目标：带空白与空项的列表被 trim/过滤
    const custom = initWith({ VITE_SENTRY_DSN: DSN, VITE_TRACE_PROPAGATION_TARGETS: ' a , ,b ' })
    expect(custom.tracePropagationTargets).toEqual(['a', 'b'])
    vi.clearAllMocks()

    // 未设：使用默认 localhost,/api（空串走 || 默认值，与未设等价）
    const dflt = initWith({ VITE_SENTRY_DSN: DSN, VITE_TRACE_PROPAGATION_TARGETS: '' })
    expect(dflt.tracePropagationTargets).toEqual(['localhost', '/api'])
    expect(dflt.enableLogs).toBe(true)
    expect(Array.isArray(dflt.integrations)).toBe(true)
    expect((dflt.integrations as unknown[]).length).toBe(2)
    expect(Sentry.browserTracingIntegration).toHaveBeenCalledWith({ router: {} })
  })

  it('UT-FE-COV-42: monitoring 上报：慢请求阈值与 URL 归一（默认阈值 1500）', () => {
    vi.stubEnv('VITE_SENTRY_DSN', DSN)
    // 未设阈值：删除变量使其回落默认 1500
    delete (import.meta.env as Record<string, unknown>).VITE_MONITOR_API_SLOW_MS

    captureApiTiming({ url: '/a?x=1', method: 'post', durationMs: 1499, status: 200 })
    expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Sentry.addBreadcrumb).mock.calls[0]![0]).toMatchObject({
      category: 'http.timing',
      message: 'POST /a',
    })
    expect(Sentry.captureMessage).not.toHaveBeenCalled()

    captureApiTiming({ url: '/a?x=1', method: 'post', durationMs: 1500, status: 200 })
    expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(2)
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Sentry.captureMessage).mock.calls[0]![0]).toBe('api_slow_request')
    expect(vi.mocked(Sentry.captureMessage).mock.calls[0]![1]).toMatchObject({
      level: 'warning',
      tags: { monitor_type: 'api_timing', method: 'POST', status: '200' },
    })

    // url 缺失 -> GET /unknown；url 仅为 query 也归一为 /unknown
    captureApiTiming({ url: undefined })
    expect(vi.mocked(Sentry.addBreadcrumb).mock.calls[2]![0]).toMatchObject({ message: 'GET /unknown' })
    captureApiTiming({ url: '?only=query' })
    expect(vi.mocked(Sentry.addBreadcrumb).mock.calls[3]![0]).toMatchObject({ message: 'GET /unknown' })
    expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(4)
  })

  it('UT-FE-COV-42: monitoring 上报：慢请求阈值下限夹到 200', () => {
    vi.stubEnv('VITE_SENTRY_DSN', DSN)
    vi.stubEnv('VITE_MONITOR_API_SLOW_MS', '50')

    captureApiTiming({ url: '/a', durationMs: 199 })
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    captureApiTiming({ url: '/a', durationMs: 200 })
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Sentry.captureMessage).mock.calls[0]![0]).toBe('api_slow_request')
  })

  it('UT-FE-COV-43: monitoring 上报：错误与 AI 事件', () => {
    vi.stubEnv('VITE_SENTRY_DSN', DSN)
    const err = new Error('boom')

    captureApiError(err, { method: 'get', status: 500, url: '/b?z=1' })
    expect(Sentry.captureException).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Sentry.captureException).mock.calls[0]![0]).toBe(err)
    const apiCtx = vi.mocked(Sentry.captureException).mock.calls[0]![1] as Record<string, any>
    expect(apiCtx.tags).toEqual({ monitor_type: 'api_error', method: 'GET', status: '500' })
    expect(apiCtx.extra.url).toBe('/b')

    captureUiError(err, 'Login', { k: 1 })
    expect(Sentry.captureException).toHaveBeenCalledTimes(2)
    const uiCtx = vi.mocked(Sentry.captureException).mock.calls[1]![1] as Record<string, any>
    expect(uiCtx.tags).toEqual({ monitor_type: 'ui_error', source: 'Login' })
    expect(uiCtx.extra).toEqual({ k: 1 })

    // AI 事件：info 只记 breadcrumb；warning/error 另发 captureMessage
    captureAiEvent('x', 'info')
    expect(Sentry.captureMessage).not.toHaveBeenCalled()
    captureAiEvent('y', 'warning', { a: 1 })
    captureAiEvent('z', 'error')

    expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(3)
    const crumbs = vi.mocked(Sentry.addBreadcrumb).mock.calls.map((c) => c[0] as Record<string, unknown>)
    expect(crumbs.map((c) => c.category)).toEqual(['ai.stream', 'ai.stream', 'ai.stream'])
    expect(crumbs.map((c) => c.level)).toEqual(['info', 'warning', 'error'])
    expect(crumbs[1]!.data).toEqual({ a: 1 })

    expect(Sentry.captureMessage).toHaveBeenCalledTimes(2)
    const msgs = vi.mocked(Sentry.captureMessage).mock.calls
    expect(msgs[0]![0]).toBe('ai_y')
    expect(msgs[0]![1]).toMatchObject({ level: 'warning', tags: { monitor_type: 'ai_stream' }, extra: { a: 1 } })
    expect(msgs[1]![0]).toBe('ai_z')
    expect(msgs[1]![1]).toMatchObject({ level: 'error' })
  })
})
