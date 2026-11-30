/**
 * E151：面包屑截断工具（docs/test_cases.md §4.10 UT-FE-COV-*）
 */
import { describe, expect, it } from 'vitest'
import { formatBreadcrumbCategoryName } from './breadcrumb'

describe('formatBreadcrumbCategoryName (E151)', () => {
  it('UT-FE-COV-01: 空串与空白返回空', () => {
    expect(formatBreadcrumbCategoryName('')).toBe('')
    expect(formatBreadcrumbCategoryName('   ')).toBe('')
  })

  it('UT-FE-COV-02: 短名称原样返回', () => {
    expect(formatBreadcrumbCategoryName('算法')).toBe('算法')
    expect(formatBreadcrumbCategoryName('ABCD')).toBe('ABCD')
  })

  it('UT-FE-COV-03: 超长名称按 head…tail 截断', () => {
    expect(formatBreadcrumbCategoryName('前端工程化实践指南', 2, 2)).toBe('前端…指南')
  })
})
