/**
 * E152：SettingsView 登录态 / 管理员审批 / 拉取失败 / 偏好同步（docs/test_cases.md §4.11，UT-FE-COV-27 ~ 31）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, type App } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { useUserStore } from '@/stores/user'
import SettingsView from './SettingsView.vue'

vi.mock('@/utils/request', () => ({
  get: vi.fn(),
  post: vi.fn(),
  clearCache: vi.fn(),
}))

vi.mock('@/router', () => ({
  default: { push: vi.fn() },
}))

import { get, post } from '@/utils/request'

/** RouterLink 桩：渲染为带 href 的 <a>，便于断言目标。 */
const RouterLinkStub = defineComponent({
  name: 'RouterLink',
  props: { to: { type: String, required: true } },
  setup(props, { slots }) {
    return () => h('a', { href: props.to }, slots.default?.())
  },
})

const flush = async () => {
  await new Promise((r) => setTimeout(r, 0))
  await nextTick()
}

describe('SettingsView coverage (E152)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    localStorage.clear()
    vi.mocked(get).mockReset()
    vi.mocked(post).mockReset()
  })

  afterEach(() => {
    app?.unmount()
    app = null
    host?.remove()
    host = null
    vi.restoreAllMocks()
  })

  /** 预置登录态：写入 token 与 profile 后再创建 pinia（user store 从 localStorage 初始化）。 */
  const seedAuth = (profile: Record<string, unknown> | null) => {
    if (profile) {
      localStorage.setItem('token', 'tk')
      localStorage.setItem('user_profile', JSON.stringify(profile))
    }
  }

  /** 挂载并按需 spy userStore 的动作；返回根节点、store 与 spy。 */
  const mountView = async () => {
    const pinia: Pinia = createPinia()
    setActivePinia(pinia)
    const userStore = useUserStore(pinia)
    const settingsStore = useSettingsStore(pinia)
    const fetchProfile = vi.spyOn(userStore, 'fetchProfile').mockResolvedValue(undefined as never)
    const logout = vi.spyOn(userStore, 'logout').mockImplementation(() => {})
    const syncPreferences = vi.spyOn(userStore, 'syncPreferences').mockResolvedValue(undefined as never)

    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(SettingsView)
    app.use(pinia)
    app.component('RouterLink', RouterLinkStub)
    app.mount(host)
    await flush()
    const state = (app as any)._instance.setupState as Record<string, any>
    return { root: host, state, userStore, settingsStore, fetchProfile, logout, syncPreferences }
  }

  const calledUrls = () => vi.mocked(get).mock.calls.map((c) => c[0])

  it('UT-FE-COV-27: SettingsView 未登录态', async () => {
    vi.mocked(get).mockResolvedValue(['算法', '网络'] as never)
    const { root, fetchProfile, state } = await mountView()

    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('/category-groups')
    expect(calledUrls()).not.toContain('/admin/pending-users')
    expect(fetchProfile).not.toHaveBeenCalled()
    expect(state.dynamicCategories).toEqual(['算法', '网络'])

    const links = Array.from(root.querySelectorAll('a'))
    const signIn = links.find((a) => (a.textContent || '').trim() === 'Sign In')
    const register = links.find((a) => (a.textContent || '').trim() === 'Register')
    expect(signIn?.getAttribute('href')).toBe('/login')
    expect(register?.getAttribute('href')).toBe('/register')
    expect(root.textContent).not.toContain('Admin')
    expect(root.textContent).not.toContain('Status:')
    // 偏好按钮来自分组接口
    expect(root.textContent).toContain('算法')
    expect(root.textContent).toContain('网络')
  })

  it('UT-FE-COV-28: SettingsView 已登录非管理员', async () => {
    seedAuth({ username: 'alice', role: 'user', status: 'active' })
    vi.mocked(get).mockResolvedValue([] as never)
    const { root, fetchProfile, logout } = await mountView()

    expect(fetchProfile).toHaveBeenCalledTimes(1)
    expect(calledUrls()).not.toContain('/admin/pending-users')
    expect(root.textContent).toContain('alice')
    expect(root.textContent).toContain('Status: active')
    expect(root.textContent).not.toContain('Admin')
    // 登录态不展示 Sign In / Register
    expect(Array.from(root.querySelectorAll('a')).length).toBe(0)

    const logoutBtn = root.querySelector('.i-carbon-logout')!.closest('button') as HTMLButtonElement
    logoutBtn.click()
    expect(logout).toHaveBeenCalledTimes(1)
  })

  it('UT-FE-COV-29: SettingsView 管理员待审批与审批', async () => {
    seedAuth({ username: 'root', role: 'admin', status: 'active' })
    let pendingCalls = 0
    vi.mocked(get).mockImplementation((async (url: string) => {
      if (url === '/admin/pending-users') {
        pendingCalls += 1
        return pendingCalls === 1 ? [{ id: 5, username: 'bob', created_at: '2026-12-01T00:00:00Z' }] : []
      }
      return []
    }) as never)
    vi.mocked(post).mockResolvedValue({} as never)

    const { root, state } = await mountView()
    expect(calledUrls().filter((u) => u === '/admin/pending-users').length).toBe(1)
    expect(root.textContent).toContain('bob')
    expect(root.textContent).toContain('Admin')
    expect(root.textContent).toContain('1 PENDING')

    const approveBtn = Array.from(root.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === 'APPROVE',
    ) as HTMLButtonElement
    approveBtn.click()
    await flush()

    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('/admin/approve-user', { userId: 5 })
    expect(calledUrls().filter((u) => u === '/admin/pending-users').length).toBe(2)
    expect(root.textContent).not.toContain('bob')
    expect(root.textContent).toContain('All clear!')
    expect(state.isAdminLoading).toBe(false)
  })

  it('UT-FE-COV-29: SettingsView 审批失败仅记录错误且不刷新列表', async () => {
    seedAuth({ username: 'root', role: 'admin', status: 'active' })
    vi.mocked(get).mockImplementation((async (url: string) =>
      url === '/admin/pending-users' ? [{ id: 5, username: 'bob', created_at: '2026-12-01T00:00:00Z' }] : []) as never)
    const err = new Error('approve-fail')
    vi.mocked(post).mockRejectedValue(err)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { root, state } = await mountView()
    expect(calledUrls().filter((u) => u === '/admin/pending-users').length).toBe(1)

    await state.approveUser(5)
    await flush()

    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy.mock.calls[0]![0]).toBe('Failed to approve user')
    expect(errorSpy.mock.calls[0]![1]).toBe(err)
    expect(calledUrls().filter((u) => u === '/admin/pending-users').length).toBe(1)
    expect(root.textContent).toContain('bob')
  })

  it('UT-FE-COV-30: SettingsView 拉取失败不崩', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    // A：分类分组接口失败
    vi.mocked(get).mockRejectedValue(new Error('groups-down'))
    const a = await mountView()
    expect(errorSpy.mock.calls[0]![0]).toBe('Failed to fetch category groups')
    expect(a.state.dynamicCategories).toEqual([])
    expect(a.root.textContent).toContain('Settings')
    app!.unmount()
    app = null
    host!.remove()
    host = null

    // 分组接口返回空值时回落为空数组
    errorSpy.mockClear()
    vi.mocked(get).mockReset()
    vi.mocked(get).mockResolvedValue(null as never)
    const empty = await mountView()
    expect(empty.state.dynamicCategories).toEqual([])
    expect(errorSpy).not.toHaveBeenCalled()
    app!.unmount()
    app = null
    host!.remove()
    host = null

    // B：管理员待审批列表失败
    errorSpy.mockClear()
    seedAuth({ username: 'root', role: 'admin', status: 'active' })
    vi.mocked(get).mockReset()
    vi.mocked(get).mockImplementation((async (url: string) => {
      if (url === '/admin/pending-users') throw new Error('pending-down')
      return []
    }) as never)
    const b = await mountView()
    expect(errorSpy.mock.calls.map((c) => c[0])).toContain('Failed to fetch pending users')
    expect(b.state.isAdminLoading).toBe(false)
    expect(b.state.pendingUsers).toEqual([])
    expect(b.root.textContent).toContain('Admin Console')
    expect(b.root.textContent).toContain('All clear!')
  })

  it('UT-FE-COV-31: SettingsView 偏好委托与同步', async () => {
    seedAuth({ username: 'alice', role: 'user', status: 'active', permissions: ['chat_ai'] })
    vi.mocked(get).mockResolvedValue(['算法'] as never)
    const { root, state, settingsStore, syncPreferences } = await mountView()
    syncPreferences.mockClear()

    // A：切换偏好（加入 -> 移除），每次变更同步一次
    state.handleTogglePreference('算法')
    await flush()
    expect(settingsStore.selectedPreferences).toContain('算法')
    expect(syncPreferences).toHaveBeenCalledTimes(1)
    expect(syncPreferences.mock.calls[0]![0]).toMatchObject({ selectedPreferences: ['算法'] })

    state.handleTogglePreference('算法')
    await flush()
    expect(settingsStore.selectedPreferences).not.toContain('算法')
    expect(syncPreferences).toHaveBeenCalledTimes(2)
    expect(syncPreferences.mock.calls[1]![0]).toMatchObject({ selectedPreferences: [] })

    // B：清空偏好并同步
    settingsStore.togglePreference('网络')
    await flush()
    syncPreferences.mockClear()
    state.handleClearPreferences()
    await flush()
    expect(settingsStore.selectedPreferences).toEqual([])
    expect(syncPreferences).toHaveBeenCalledTimes(1)

    // 页面按钮同样走委托：点击偏好 chip 与 All Categories
    const chip = Array.from(root.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === '算法',
    ) as HTMLButtonElement
    chip.click()
    await flush()
    expect(settingsStore.selectedPreferences).toEqual(['算法'])
    const all = Array.from(root.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === 'All Categories',
    ) as HTMLButtonElement
    all.click()
    await flush()
    expect(settingsStore.selectedPreferences).toEqual([])

    // 有 chat_ai 权限时可见 AI 开关，点击切换 aiAssistant
    expect(root.textContent).toContain('General Settings')
    const before = settingsStore.aiAssistant
    const aiToggle = root.querySelector('.i-carbon-chat')!.closest('div.p-6')!.querySelector('button') as HTMLButtonElement
    aiToggle.click()
    await flush()
    expect(settingsStore.aiAssistant).toBe(!before)
  })

  it('UT-FE-COV-31: SettingsView 未登录改 settingsStore 不同步', async () => {
    vi.mocked(get).mockResolvedValue([] as never)
    const { state, settingsStore, syncPreferences } = await mountView()

    // C：未登录
    state.handleTogglePreference('算法')
    settingsStore.togglePreference('网络')
    await flush()
    expect(settingsStore.selectedPreferences).toEqual(['算法', '网络'])
    expect(syncPreferences).toHaveBeenCalledTimes(0)
  })
})
