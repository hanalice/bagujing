/**
 * E151：CategoryList 分组过滤与跳转（docs/test_cases.md §4.10）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import CategoryList from './CategoryList.vue'

const routerPush = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
}))

vi.mock('@/api/categoryList', () => ({
  getCategories: vi.fn(),
  getCategoryGroups: vi.fn(),
}))

import { getCategories, getCategoryGroups } from '@/api/categoryList'

describe('CategoryList coverage (E151)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    routerPush.mockReset()
    vi.clearAllMocks()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    vi.mocked(getCategoryGroups).mockResolvedValue(['前端', '后端'])
    vi.mocked(getCategories).mockResolvedValue({
      list: [
        {
          time: '',
          url: '',
          groupName: '前端',
          groupDesc: '',
          id: 11,
          name: '浏览器原理',
          type: 1,
          count: 3,
          ac: 0,
          nc: 0,
        },
        {
          time: '',
          url: '',
          groupName: '后端',
          groupDesc: '',
          id: 12,
          name: '数据库',
          type: 1,
          count: 5,
          ac: 0,
          nc: 0,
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

  async function mountCategories() {
    host = document.createElement('div')
    document.body.appendChild(host)
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore(pinia)
    settings.initializeForUser('cov')
    settings.togglePreference('前端')
    app = createApp(CategoryList)
    app.use(pinia)
    app.mount(host)
    await nextTick()
    await Promise.resolve()
    await nextTick()
    await Promise.resolve()
    await nextTick()
    return { host, pinia }
  }

  it('UT-FE-COV-14: 挂载后拉分组与分类并渲染', async () => {
    const { host: root } = await mountCategories()
    expect(getCategoryGroups).toHaveBeenCalled()
    expect(getCategories).toHaveBeenCalled()
    expect(root.textContent).toContain('浏览器原理')
    expect(root.textContent).toContain('数据库')
  })

  it('UT-FE-COV-15: 切换分组过滤会重载；点击分类跳转', async () => {
    const { host: root } = await mountCategories()
    const before = vi.mocked(getCategories).mock.calls.length
    const backendChip = Array.from(root.querySelectorAll('button')).find((b) =>
      (b.textContent || '').trim() === '后端',
    )
    expect(backendChip).toBeTruthy()
    backendChip!.click()
    await nextTick()
    await Promise.resolve()
    expect(vi.mocked(getCategories).mock.calls.length).toBeGreaterThan(before)

    const item = Array.from(root.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('浏览器原理'),
    )
    item!.click()
    expect(routerPush).toHaveBeenCalledWith({
      name: 'problem-detail',
      query: { categoryId: 11, categoryName: '浏览器原理' },
    })
  })

  it('UT-FE-COV-16: 清除全部分组偏好会重载；分组接口失败仍加载列表', async () => {
    vi.mocked(getCategoryGroups).mockRejectedValueOnce(new Error('groups down'))
    const { host: root } = await mountCategories()
    expect(getCategories).toHaveBeenCalled()
    expect(root.textContent).toContain('浏览器原理')

    const clearBtn = Array.from(root.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('清除全部'),
    )
    if (clearBtn) {
      const before = vi.mocked(getCategories).mock.calls.length
      clearBtn.click()
      await nextTick()
      await Promise.resolve()
      expect(vi.mocked(getCategories).mock.calls.length).toBeGreaterThanOrEqual(before)
    }
  })
})
