/**
 * E151：settings store 字体/偏好持久化（docs/test_cases.md §4.10）
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from './settings'

describe('useSettingsStore (E151)', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.classList.add('dark')
    document.documentElement.style.fontSize = ''
    setActivePinia(createPinia())
  })

  it('UT-FE-COV-05: 初始化去掉残留 dark，并按用户读写 localStorage', () => {
    localStorage.setItem(
      'settings:alice',
      JSON.stringify({ fontSize: 18, aiAssistant: false, selectedPreferences: ['后端'] }),
    )
    const store = useSettingsStore()
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    store.initializeForUser('alice')
    expect(store.fontSize).toBe(18)
    expect(store.aiAssistant).toBe(false)
    expect(store.selectedPreferences).toEqual(['后端'])
    expect(document.documentElement.style.fontSize).toBe('18px')
  })

  it('UT-FE-COV-06: toggle/setFontSize/clearPreferences 会落盘', () => {
    const store = useSettingsStore()
    store.initializeForUser('bob')
    store.toggleAiAssistant()
    store.togglePreference('前端')
    store.togglePreference('前端') // 再点一次取消
    store.togglePreference('算法')
    store.setFontSize(30) // clamp 到 22
    expect(store.fontSize).toBe(22)
    expect(store.aiAssistant).toBe(false)
    expect(store.selectedPreferences).toEqual(['算法'])

    store.clearPreferences()
    expect(store.selectedPreferences).toEqual([])
    store.resetAll()
    expect(store.fontSize).toBe(16)
    expect(store.aiAssistant).toBe(true)
  })

  it('UT-FE-COV-07: clear 重置并解除用户绑定', () => {
    const store = useSettingsStore()
    store.initializeForUser('carol')
    store.setFontSize(20)
    store.clear()
    expect(store.fontSize).toBe(16)
    expect(store.aiAssistant).toBe(true)
    store.setFontSize(18)
    expect(localStorage.getItem('settings:carol')).toBeNull()
  })
})
