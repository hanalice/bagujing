/**
 * E152：BasicLayout 面包屑与 tabbar 高亮（docs/test_cases.md §4.11，UT-FE-COV-39）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, type App } from 'vue'
import { RouterView } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import { useBreadcrumbStore } from '@/stores/breadcrumb'
import { formatBreadcrumbCategoryName } from '@/utils/breadcrumb'

vi.mock('@/monitoring', () => ({
  captureApiError: vi.fn(),
  captureApiTiming: vi.fn(),
  captureAiEvent: vi.fn(),
  captureUiError: vi.fn(),
}))

// 子页面替换为空壳，避免 BasicLayout 内的真实页面发请求或清空 breadcrumb
vi.mock('@/views/CategoryList.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/ProblemDetail.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/SettingsView.vue', () => ({ default: { render: () => null } }))

import router from '@/router'

// 根组件为 RouterView：由真实路由表渲染 BasicLayout（布局路由），其内部 RouterView 渲染子页面
const Root = defineComponent({ setup: () => () => h(RouterView) })

describe('BasicLayout coverage (E152)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('token', 'tk')
  })

  afterEach(() => {
    app?.unmount()
    app = null
    host?.remove()
    host = null
  })

  /** 挂载布局并导航到指定路由，返回根节点与 breadcrumb store。 */
  const mountAt = async (location: Parameters<typeof router.push>[0]) => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await router.push('/settings')
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(Root)
    app.use(pinia)
    app.use(router)
    await router.push(location)
    await router.isReady()
    app.mount(host)
    await nextTick()
    await nextTick()
    return { root: host, breadcrumb: useBreadcrumbStore(pinia) }
  }

  const tab = (root: HTMLElement, href: string) =>
    root.querySelector(`nav[aria-label="Tabbar"] a[href="${href}"]`) as HTMLAnchorElement

  it('UT-FE-COV-39: BasicLayout problem-detail 渲染面包屑，分类文案经截断且可点击', async () => {
    const { root, breadcrumb } = await mountAt({ name: 'problem-detail' })
    breadcrumb.setCategoryContext({ categoryId: 7, categoryName: '一二三四五六七' })
    await nextTick()

    const nav = root.querySelector('nav[aria-label="Breadcrumb"]')!
    expect(nav).toBeTruthy()
    const links = Array.from(nav.querySelectorAll('a'))
    expect(links.length).toBe(2)
    expect(links[0]!.textContent).toContain('首页')
    const expected = formatBreadcrumbCategoryName('一二三四五六七', 2, 2)
    expect(expected).toBe('一二…六七')
    expect(links[1]!.textContent!.trim()).toBe(expected)
    expect(links[1]!.getAttribute('href')).toContain('/problem-detail')
    expect(nav.querySelector('.cursor-not-allowed')).toBeNull()
    // 分割页不使用外层内边距滚动
    expect(root.querySelector('main')!.className).toContain('overflow-hidden')
  })

  it('UT-FE-COV-39: BasicLayout settings 无顶部 header 且 Settings tab 高亮', async () => {
    const { root } = await mountAt({ name: 'settings' })

    expect(root.querySelector('header')).toBeNull()
    expect(tab(root, '/settings').className).toContain('text-blue-500')
    expect(tab(root, '/settings').className).not.toContain('text-gray-400')
    expect(tab(root, '/').className).not.toMatch(/(^|\s)text-blue-500/)
    expect(root.querySelector('main')!.className).toContain('overflow-y-auto')
  })

  it('UT-FE-COV-39: BasicLayout category-list 高亮 Home 且不展示面包屑', async () => {
    const { root } = await mountAt({ name: 'category-list' })

    expect(root.querySelector('header')).toBeTruthy()
    expect(root.querySelector('nav[aria-label="Breadcrumb"]')).toBeNull()
    expect(tab(root, '/').className).toContain('text-blue-500')
    expect(tab(root, '/settings').className).not.toMatch(/(^|\s)text-blue-500/)
  })

  it('UT-FE-COV-39: BasicLayout 分类名为空时文案为「分类」且不可点击', async () => {
    const { root, breadcrumb } = await mountAt({ name: 'problem-detail' })
    breadcrumb.setCategoryContext({ categoryId: 7, categoryName: '' })
    await nextTick()

    const nav = root.querySelector('nav[aria-label="Breadcrumb"]')!
    expect(nav.querySelectorAll('a').length).toBe(1) // 只有「首页」
    const disabled = nav.querySelector('span.cursor-not-allowed')!
    expect(disabled).toBeTruthy()
    expect(disabled.textContent!.trim()).toBe('分类')

    // 仅空白字符同样视作空名；有 id 无名称仍不可点击
    breadcrumb.setCategoryContext({ categoryId: 7, categoryName: '   ' })
    await nextTick()
    expect(nav.querySelector('span.cursor-not-allowed')!.textContent!.trim()).toBe('分类')
    expect(nav.querySelectorAll('a').length).toBe(1)
  })
})
