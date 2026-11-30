/**
 * E151：API 客户端把参数交给 request.get/post（docs/test_cases.md §4.10）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as request from '@/utils/request'
import { getCategories, getCategoryGroups } from './categoryList'
import { getProblems, getProblemCompanies, getProblemKeyPoints } from './problemList'
import { createProblem, generateProblemAnswer, getProblemById } from './problemItem'

vi.mock('@/utils/request', () => ({
  get: vi.fn(),
  post: vi.fn(),
  clearCache: vi.fn(),
}))

describe('frontend API clients (E151)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('UT-FE-COV-08: categoryList 调用 get', async () => {
    vi.mocked(request.get).mockResolvedValueOnce({ list: [], total: 0, pageSize: 10 })
    vi.mocked(request.get).mockResolvedValueOnce(['组A'])
    await getCategories({ keyword: 'k' })
    await getCategoryGroups()
    expect(request.get).toHaveBeenCalledWith('/categories', { keyword: 'k' })
    expect(request.get).toHaveBeenCalledWith('/category-groups', undefined, { cache: false })
  })

  it('UT-FE-COV-09: problemList 调用 get', async () => {
    vi.mocked(request.get).mockResolvedValue({ list: [], total: 0, pageSize: 10 })
    await getProblems({ category: 1 })
    await getProblemCompanies({ category: 1 })
    await getProblemKeyPoints({ category: 1 })
    expect(request.get).toHaveBeenCalledWith('/problems', { category: 1 })
    expect(request.get).toHaveBeenCalledWith('/problem-companies', { category: 1 }, { cache: false })
    expect(request.get).toHaveBeenCalledWith('/problem-keypoints', { category: 1 }, { cache: false })
  })

  it('UT-FE-COV-10: problemItem get/post/generate', async () => {
    vi.mocked(request.get).mockResolvedValueOnce({ id: 1 })
    vi.mocked(request.post).mockResolvedValueOnce({ id: 1 })
    vi.mocked(request.post).mockResolvedValueOnce({ id: 1, answer: '{}', cached: false })
    await getProblemById(9)
    await createProblem({ id: 9, name: 'n', answer: '{}' })
    await generateProblemAnswer(9, { force: true })
    expect(request.get).toHaveBeenCalledWith('/problems/9', undefined, { cache: false })
    expect(request.post).toHaveBeenCalledWith('/problems', { data: { id: 9, name: 'n', answer: '{}' } })
    expect(request.post).toHaveBeenCalledWith(
      '/problems/9/answer/generate',
      { force: true },
      { timeout: 120000 },
    )
  })
})
