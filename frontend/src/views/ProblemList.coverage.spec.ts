/**
 * E151：ProblemList 加载/过滤/翻题暴露接口（docs/test_cases.md §4.10）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, unref, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useBreadcrumbStore } from '@/stores/breadcrumb'
import ProblemList from './ProblemList.vue'

vi.mock('@/api/problemList', () => ({
  getProblems: vi.fn(),
  getProblemCompanies: vi.fn(),
  getProblemKeyPoints: vi.fn(),
}))

import { getProblemCompanies, getProblemKeyPoints, getProblems } from '@/api/problemList'

type Exposed = {
  clickFirstQuestion: () => void
  goPrevQuestion: () => void
  goNextQuestion: () => Promise<void>
  firstQuestionId?: number
  currentIndex?: number
  totalProblems?: number
  canGoPrev?: boolean
  canGoNext?: boolean
}

describe('ProblemList coverage (E151)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    vi.mocked(getProblemCompanies).mockResolvedValue(['字节'])
    vi.mocked(getProblemKeyPoints).mockResolvedValue(['哈希', '树', '图'])
    vi.mocked(getProblems).mockResolvedValue({
      list: [
        {
          categoryId: 1,
          id: 101,
          type: 1,
          briefName: '题一',
          count: 1,
          level: 1,
          freq: 0.2,
          keyPoints: ['哈希', '树', '图'],
          companies: ['字节'],
        },
        {
          categoryId: 1,
          id: 102,
          type: 1,
          briefName: '题二',
          count: 1,
          level: 2,
          freq: 0.5,
          keyPoints: ['树'],
          companies: [],
        },
      ],
      total: 2,
      pageSize: 10,
      nextCursor: null,
    })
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
    vi.unstubAllGlobals()
  })

  async function mountList(categoryId = 1, categoryName = '网络') {
    host = document.createElement('div')
    document.body.appendChild(host)
    const pinia = createPinia()
    app = createApp(ProblemList, { categoryId, categoryName })
    app.use(pinia)
    app.mount(host)
    await nextTick()
    await Promise.resolve()
    await nextTick()
    return { host, pinia }
  }

  it('UT-FE-COV-11: 挂载后请求列表与筛选项，并渲染题目', async () => {
    const { host: root } = await mountList()
    expect(getProblems).toHaveBeenCalled()
    expect(getProblemCompanies).toHaveBeenCalled()
    expect(getProblemKeyPoints).toHaveBeenCalled()
    expect(root.textContent).toContain('题一')
    expect(root.textContent).toContain('题二')
    expect(root.textContent).toContain('+1')
  })

  it('UT-FE-COV-12: 点击题目写入 breadcrumb；翻题与 clickFirstQuestion', async () => {
    const { host: root, pinia } = await mountList()
    const store = useBreadcrumbStore(pinia)
    const buttons = Array.from(root.querySelectorAll('button')).filter((b) =>
      (b.textContent || '').includes('题二'),
    )
    expect(buttons.length).toBeGreaterThan(0)
    buttons[0]!.click()
    await nextTick()
    expect(store.problemId).toBe(102)

    const inst = app!._instance!.exposed as Exposed
    inst.clickFirstQuestion()
    await nextTick()
    expect(store.problemId).toBe(101)

    inst.goNextQuestion()
    await nextTick()
    expect(store.problemId).toBe(102)
    inst.goPrevQuestion()
    await nextTick()
    expect(store.problemId).toBe(101)
    expect(unref(inst.totalProblems as never)).toBe(2)
    expect(unref(inst.canGoPrev as never)).toBe(false)
    expect(unref(inst.canGoNext as never)).toBe(true)
  })

  it('UT-FE-COV-13: 切换难度会重新拉列表；接口失败时 hasMore 收口', async () => {
    const { host: root } = await mountList()
    const before = vi.mocked(getProblems).mock.calls.length
    const hardBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('困难'))
    expect(hardBtn).toBeTruthy()
    hardBtn!.click()
    await nextTick()
    await Promise.resolve()
    expect(vi.mocked(getProblems).mock.calls.length).toBeGreaterThan(before)

    vi.mocked(getProblems).mockRejectedValueOnce(new Error('boom'))
    const midBtn = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('中等'))
    midBtn!.click()
    await nextTick()
    await Promise.resolve()
    await nextTick()
    expect(root.textContent).toMatch(/没有更多了|加载中/)
  })
})
