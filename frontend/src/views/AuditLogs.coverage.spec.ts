/**
 * E152：AuditLogs 挂载/翻页/过滤/失败/详情（docs/test_cases.md §4.11，UT-FE-COV-17 ~ 21）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import AuditLogs from './AuditLogs.vue'

vi.mock('@/utils/request', () => ({
  get: vi.fn(),
}))

import { get } from '@/utils/request'

type LogRow = Record<string, unknown>

/** 构造一条审计日志；仅 client_id 等展示字段可区分，request_id 只在详情弹窗展示。 */
const makeLog = (id: number, extra: LogRow = {}): LogRow => ({
  id,
  request_id: `req-${id === 1 ? 'a' : id === 2 ? 'b' : id}`,
  client_id: `client-${id}`,
  user_identifier: null,
  action_type: 'chat',
  action_name: `action-${id}`,
  page_path: `/page/${id}`,
  page_title: null,
  payload_preview: `payload-${id}`,
  prompt_tokens: 1,
  completion_tokens: 2,
  total_tokens: 3,
  status_code: 200,
  decision: 'allow',
  reason: '',
  duration_ms: 12,
  client_ip_hash: `hash-${id}`,
  user_agent: 'UA',
  created_at: '2026-12-01T08:00:00Z',
  ...extra,
})

/** 等待宏任务，使挂载后的异步请求与响应式更新全部落地。 */
const flush = async () => {
  await new Promise((r) => setTimeout(r, 0))
  await nextTick()
}

describe('AuditLogs coverage (E152)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    vi.mocked(get).mockReset()
  })

  afterEach(() => {
    app?.unmount()
    app = null
    host?.remove()
    host = null
    vi.restoreAllMocks()
  })

  /** 挂载组件并返回根节点与组件实例的 setupState（仅用于读写内部状态）。 */
  const mountView = async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(AuditLogs)
    app.mount(host)
    await flush()
    const state = (app as any)._instance.setupState as Record<string, any>
    return { root: host, state }
  }

  /** 最近一次 get 调用的 params。 */
const lastParams = () => {
  const calls = vi.mocked(get).mock.calls
  return calls[calls.length - 1]![1]
}

const findButton = (root: HTMLElement, text: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === text) as
      | HTMLButtonElement
      | undefined

  it('UT-FE-COV-17: AuditLogs 挂载拉首屏', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    vi.mocked(get).mockImplementationOnce(
      () => new Promise((r) => (resolveFirst = r as (v: unknown) => void)) as Promise<never>,
    )
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(AuditLogs)
    app.mount(host)
    await nextTick()

    // 请求进行中：刷新按钮禁用
    expect(findButton(host, '刷新')!.disabled).toBe(true)

    resolveFirst({ logs: [makeLog(1), makeLog(2)], total: 2 })
    await flush()

    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('/admin/audit-logs', {
      limit: '20',
      offset: '0',
      clientId: '',
      decision: '',
    })
    // 与表格不符：列表行不展示 request_id（仅详情弹窗展示），这里以行内可见的 client_id / action 断言
    expect(host.querySelectorAll('tbody tr').length).toBe(2)
    expect(host.textContent).toContain('client-1')
    expect(host.textContent).toContain('client-2')
    expect(host.textContent).toContain('action-1')
    expect(findButton(host, '刷新')!.disabled).toBe(false)
  })

  it('UT-FE-COV-18: AuditLogs 翻页边界', async () => {
    vi.mocked(get).mockResolvedValue({ logs: [makeLog(1)], total: 45 } as never)
    const { root, state } = await mountView()
    expect(get).toHaveBeenCalledTimes(1)

    const offsets = () => vi.mocked(get).mock.calls.map((c) => (c[1] as Record<string, string>).offset)

    findButton(root, 'Next')!.click()
    await flush()
    findButton(root, 'Next')!.click()
    await flush()
    expect(offsets()).toEqual(['0', '20', '40'])
    expect(state.offset).toBe(40)

    // 第三次下一页：40+20>=45，按钮禁用且 nextPage 不再发请求
    expect(findButton(root, 'Next')!.disabled).toBe(true)
    findButton(root, 'Next')!.click()
    state.nextPage()
    await flush()
    expect(get).toHaveBeenCalledTimes(3)
    expect(state.offset).toBe(40)

    findButton(root, 'Previous')!.click()
    await flush()
    expect(offsets()[3]).toBe('20')
    findButton(root, 'Previous')!.click()
    await flush()
    expect(offsets()[4]).toBe('0')
    expect(get).toHaveBeenCalledTimes(5)

    // offset===0：上一页禁用且不发请求
    expect(findButton(root, 'Previous')!.disabled).toBe(true)
    findButton(root, 'Previous')!.click()
    state.prevPage()
    await flush()
    expect(get).toHaveBeenCalledTimes(5)
    expect(state.offset).toBe(0)
  })

  it('UT-FE-COV-19: AuditLogs 改过滤条件回到第一页', async () => {
    vi.mocked(get).mockResolvedValue({ logs: [makeLog(1)], total: 45 } as never)
    const { root, state } = await mountView()

    findButton(root, 'Next')!.click()
    await flush()
    expect(state.offset).toBe(20)
    const before = vi.mocked(get).mock.calls.length

    const input = root.querySelector('input') as HTMLInputElement
    input.value = 'c1'
    input.dispatchEvent(new Event('input'))
    await flush()
    expect(vi.mocked(get).mock.calls.length).toBe(before + 1)
    expect(lastParams()).toEqual({
      limit: '20',
      offset: '0',
      clientId: 'c1',
      decision: '',
    })
    expect(state.offset).toBe(0)

    // 再翻一页，验证 decision 变更同样回到第一页
    findButton(root, 'Next')!.click()
    await flush()
    expect(state.offset).toBe(20)

    const select = root.querySelector('select') as HTMLSelectElement
    select.value = 'reject'
    select.dispatchEvent(new Event('change'))
    await flush()
    expect(lastParams()).toEqual({
      limit: '20',
      offset: '0',
      clientId: 'c1',
      decision: 'reject',
    })
    expect(state.offset).toBe(0)
  })

  it('UT-FE-COV-20: AuditLogs 拉取失败收口', async () => {
    const err = new Error('boom')
    vi.mocked(get).mockRejectedValue(err)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { root, state } = await mountView()

    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy.mock.calls[0]![0]).toBe('Failed to fetch audit logs:')
    expect(errorSpy.mock.calls[0]![1]).toBe(err)
    expect(state.isLoading).toBe(false)
    expect(findButton(root, '刷新')!.disabled).toBe(false)
    expect(state.logs).toEqual([])
    expect(root.textContent).toContain('No audit logs found.')
  })

  it('UT-FE-COV-21: AuditLogs 打开详情与时间格式化', async () => {
    const log = makeLog(1, { created_at: '2026-12-01T08:00:00Z', reason: '', payload_preview: null })
    vi.mocked(get).mockResolvedValue({ logs: [log], total: 1 } as never)
    const { root, state } = await mountView()

    expect(state.showModal).toBe(false)
    expect(root.textContent).toContain(new Date('2026-12-01T08:00:00Z').toLocaleString())

    findButton(root, 'Details')!.click()
    await nextTick()

    expect(state.showModal).toBe(true)
    expect(state.selectedLog).toEqual(log)
    expect(root.textContent).toContain('Interaction Details')
    expect(root.textContent).toContain('req-a')
    // 空 reason / 空 payload 的兜底文案
    expect(root.textContent).toContain('(No preview available)')

    // 关闭按钮收起弹窗
    findButton(root, 'Close')!.click()
    await nextTick()
    expect(state.showModal).toBe(false)
    expect(root.textContent).not.toContain('Interaction Details')
  })
})
