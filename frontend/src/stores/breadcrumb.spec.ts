/**
 * E151：breadcrumb store 上下文读写（docs/test_cases.md §4.10）
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useBreadcrumbStore } from './breadcrumb'

describe('useBreadcrumbStore (E151)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('UT-FE-COV-04: setCategoryContext / setProblemContext / clear', () => {
    const store = useBreadcrumbStore()
    store.setCategoryContext({ categoryId: 7, categoryName: '网络' })
    expect(store.categoryId).toBe(7)
    expect(store.categoryName).toBe('网络')

    store.setProblemContext({ problemId: 42 })
    expect(store.problemId).toBe(42)

    store.clear()
    expect(store.categoryId).toBeUndefined()
    expect(store.categoryName).toBeUndefined()
    expect(store.problemId).toBeUndefined()
  })
})
