/**
 * E152：user store 拉取资料 / 偏好同步 / 注册失败（docs/test_cases.md §4.11，UT-FE-COV-36、37）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useUserStore } from './user'
import { useSettingsStore } from './settings'
import { get, post } from '@/utils/request'
import router from '@/router'

vi.mock('@/utils/request', () => ({
  get: vi.fn(),
  post: vi.fn(),
  clearCache: vi.fn(),
}))

vi.mock('@/router', () => ({
  default: { push: vi.fn() },
}))

describe('user store coverage (E152)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(get).mockReset()
    vi.mocked(post).mockReset()
    setActivePinia(createPinia())
  })

  it('UT-FE-COV-36: user store 拉取资料成功与失败登出', async () => {
    const settings = useSettingsStore()
    const initSpy = vi.spyOn(settings, 'initializeForUser')
    const clearSpy = vi.spyOn(settings, 'clear')
    const store = useUserStore()

    // A：成功
    const profile = { username: 'alice', role: 'user', status: 'active' }
    vi.mocked(get).mockResolvedValueOnce(profile)
    await store.fetchProfile()
    expect(get).toHaveBeenCalledWith('/user/profile')
    expect(store.profile).toEqual(profile)
    expect(JSON.parse(localStorage.getItem('user_profile')!)).toEqual(profile)
    expect(initSpy).toHaveBeenCalledTimes(1)
    expect(initSpy).toHaveBeenCalledWith('alice')

    // 资料无 username 时不初始化设置
    initSpy.mockClear()
    vi.mocked(get).mockResolvedValueOnce({ role: 'user' })
    await store.fetchProfile()
    expect(initSpy).not.toHaveBeenCalled()

    // B：失败 -> logout
    store.token = 'tk'
    localStorage.setItem('token', 'tk')
    vi.mocked(get).mockRejectedValueOnce(new Error('401'))
    await store.fetchProfile()
    expect(store.token).toBeNull()
    expect(store.profile).toBeNull()
    expect(localStorage.getItem('token')).toBeNull()
    expect(localStorage.getItem('user_profile')).toBeNull()
    expect(clearSpy).toHaveBeenCalledTimes(1)

    // 异步 router.push('/login')
    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith('/login'))
    expect(router.push).toHaveBeenCalledTimes(1)
  })

  it('UT-FE-COV-37: user store 偏好同步与注册失败', async () => {
    const store = useUserStore()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    // C：无 token 不请求
    await store.syncPreferences({ fontSize: 18 })
    expect(post).toHaveBeenCalledTimes(0)

    // A：有 token 时同步
    store.token = 'tk'
    vi.mocked(post).mockResolvedValueOnce({})
    await store.syncPreferences({ fontSize: 18 })
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('/user/preferences', { fontSize: 18 })

    // B：失败只记录，不抛
    const err = new Error('sync-fail')
    vi.mocked(post).mockRejectedValueOnce(err)
    await expect(store.syncPreferences({ fontSize: 20 })).resolves.toBeUndefined()
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy.mock.calls[0]![0]).toBe('Failed to sync preferences:')
    expect(errorSpy.mock.calls[0]![1]).toBe(err)

    // D：注册失败且错误无 message
    vi.mocked(post).mockRejectedValueOnce({})
    const ok = await store.register('bob', 'pw')
    expect(ok).toBe(false)
    expect(store.error).toBe('Registration failed')
    expect(store.loading).toBe(false)

    // 带 message 时透传；成功返回 true 并清空 error
    vi.mocked(post).mockRejectedValueOnce(new Error('exists'))
    expect(await store.register('bob', 'pw')).toBe(false)
    expect(store.error).toBe('exists')
    vi.mocked(post).mockResolvedValueOnce({})
    expect(await store.register('bob', 'pw')).toBe(true)
    expect(store.error).toBeNull()
    expect(store.loading).toBe(false)
  })

  it('UT-FE-COV-37: user store 登录失败且错误无 message 回落默认文案', async () => {
    const store = useUserStore()
    vi.mocked(post).mockRejectedValueOnce({})
    expect(await store.login('bob', 'pw')).toBe(false)
    expect(store.error).toBe('Login failed')
    expect(store.loading).toBe(false)
    expect(store.isPending).toBe(false)
    store.profile = { status: 'pending' }
    expect(store.isPending).toBe(true)
  })
})
