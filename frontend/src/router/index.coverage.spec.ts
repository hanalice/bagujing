/**
 * E152：router 守卫（管理员路由 / 已登录访问登录页）与路由表（docs/test_cases.md §4.11，UT-FE-COV-38）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/monitoring', () => ({
  captureApiError: vi.fn(),
  captureApiTiming: vi.fn(),
  captureAiEvent: vi.fn(),
  captureUiError: vi.fn(),
}))

import router from '@/router'

describe('router index coverage (E152)', () => {
  let removeAdminRoute: (() => void) | null = null

  beforeEach(async () => {
    localStorage.clear()
    setActivePinia(createPinia())
    // 先以游客身份落到公开页，避免残留上一用例的路由状态
    await router.push('/login')
    removeAdminRoute = router.addRoute({
      path: '/admin-only',
      name: 'admin-only',
      meta: { requiresAdmin: true },
      component: { render: () => null },
    })
  })

  afterEach(() => {
    removeAdminRoute?.()
    removeAdminRoute = null
  })

  /** 以指定资料登录：写 localStorage 后重建 pinia，使 user store 读取到 token/profile。 */
  const loginAs = (profile: Record<string, unknown>) => {
    localStorage.setItem('token', 'tk')
    localStorage.setItem('user_profile', JSON.stringify(profile))
    setActivePinia(createPinia())
  }

  it('UT-FE-COV-38: router 守卫：已登录非管理员访问 requiresAdmin 路由被重定向', async () => {
    loginAs({ username: 'alice', role: 'user', status: 'active' })
    await router.push('/admin-only')
    expect(router.currentRoute.value.name).toBe('category-list')
  })

  it('UT-FE-COV-38: router 守卫：已登录访问 /login、/register 重定向到 category-list', async () => {
    loginAs({ username: 'alice', role: 'user', status: 'active' })

    await router.push('/settings')
    expect(router.currentRoute.value.name).toBe('settings')
    await router.push('/login')
    expect(router.currentRoute.value.name).toBe('category-list')

    await router.push('/settings')
    await router.push('/register')
    expect(router.currentRoute.value.name).toBe('category-list')
  })

  it('UT-FE-COV-38: router 守卫：管理员访问 requiresAdmin 路由放行', async () => {
    loginAs({ username: 'root', role: 'admin', status: 'active' })
    await router.push('/admin-only')
    expect(router.currentRoute.value.name).toBe('admin-only')
    expect(router.currentRoute.value.path).toBe('/admin-only')
  })

  it('UT-FE-COV-38: router 路由表含 8 个页面且各路由组件可动态加载', async () => {
    // 与表格不符：AiAssistant 路由的 name 为 ai-assistant（path 为 /assistant），不是 assistant
    const names = [
      'category-list',
      'problem-detail',
      'demo-virtual-list',
      'ai-assistant',
      'admin-audit',
      'settings',
      'login',
      'register',
    ]
    const records = router.getRoutes()
    for (const name of names) {
      const record = records.find((r) => r.name === name)
      expect(record, `路由 ${name} 应存在`).toBeTruthy()
      const comp = record!.components!.default as unknown
      // 已被前序导航访问过的路由，vue-router 会把懒加载函数替换为已解析的组件对象
      if (typeof comp === 'function' && !('__vccOpts' in (comp as object))) {
        await expect((comp as () => Promise<unknown>)()).resolves.toBeTruthy()
      } else {
        expect(comp).toBeTruthy()
      }
    }
    expect(router.hasRoute('assistant')).toBe(false)
  })
})
