/**
 * S335：题目解析页非答案 v-html 与答案区白名单对齐。
 * 用例 ID 见 docs/test_cases.md §4.16。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import DOMPurify from 'dompurify'
import { ALLOWED_ATTR, ALLOWED_TAGS } from '@/utils/rich-text-allowlist'
import { legacyAnswerToSafeHtml, structuredFieldToSafeHtml } from '@/utils/answer-rich-text'
import type { Problem } from '@/api/problemItem'
import ProblemItem from './ProblemItem.vue'

vi.mock('@/api/problemItem', async () => {
  const actual = await vi.importActual<typeof import('@/api/problemItem')>('@/api/problemItem')
  return {
    ...actual,
    getProblemById: vi.fn(),
    generateProblemAnswer: vi.fn(),
  }
})

import { getProblemById, generateProblemAnswer } from '@/api/problemItem'

const vueSourcePath = join(dirname(fileURLToPath(import.meta.url)), 'ProblemItem.vue')

function sameSet(actual: readonly string[], expected: readonly string[]) {
  return actual.length === expected.length && expected.every((item) => actual.includes(item))
}

function baseProblem(overrides: Partial<Problem> & Record<string, unknown> = {}): Problem {
  return {
    time: '2026-01-01',
    url: '',
    id: 42,
    name: '题目标题',
    briefName: '简题',
    options: null,
    type: 1,
    keyPoints: ['标签A'],
    years: null,
    level: 1,
    freq: 0.1,
    categoryId: '1',
    answer: '{"summary":"结论","keyPoints":["k"],"nextStep":"n"}',
    analysis: '',
    moreAsk: '',
    mindmap: '',
    companies: [],
    summary: '结论',
    nextStep: 'n',
    ...overrides,
  }
}

describe('S335 非答案 v-html 白名单', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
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
  })

  async function mountWithProblem(data: Problem) {
    vi.mocked(getProblemById).mockResolvedValue(data)
    vi.mocked(generateProblemAnswer).mockResolvedValue({
      id: Number(data.id),
      answer: data.answer || '',
      cached: true,
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(ProblemItem, { problemId: Number(data.id) })
    app.use(createPinia())
    app.mount(host)
    await vi.waitFor(() => {
      expect(host!.querySelector('.problem-detail')).toBeTruthy()
    })
    return host!
  }

  async function openTab(label: string) {
    const button = [...host!.querySelectorAll('button')].find((el) => el.textContent?.includes(label))
    expect(button).toBeTruthy()
    button!.click()
    await nextTick()
  }

  it('UT-FE-FIELD-HTML-01: script 与 javascript: 不进标题/分析/追问 DOM', async () => {
    await mountWithProblem(baseProblem({
      name: '<b>题名</b><script>window.__s335=1</script>',
      analysis: '<p>分析正文</p><a href="javascript:alert(1)">点</a>',
      moreAsk: '<p>追问正文</p><script>bad()</script>',
    }))

    expect((window as unknown as { __s335?: number }).__s335).toBeUndefined()
    expect(host!.querySelector('h2 script')).toBeNull()
    expect(host!.querySelector('h2')?.textContent).toContain('题名')
    expect(host!.innerHTML).not.toMatch(/javascript:/i)

    await openTab('分析')
    expect(host!.textContent).toContain('分析正文')
    expect(host!.querySelector('script')).toBeNull()
    expect(host!.innerHTML).not.toMatch(/javascript:/i)

    await openTab('追问')
    expect(host!.textContent).toContain('追问正文')
    expect(host!.querySelector('script')).toBeNull()
  })

  it('UT-FE-FIELD-HTML-02: img 与 iframe 不保留', async () => {
    await mountWithProblem(baseProblem({
      name: '题<img src=x><iframe src="https://evil.test"></iframe>',
      analysis: '<p>分析</p><img src=x onerror="1"><iframe src="https://evil.test"></iframe>',
      moreAsk: '<p>追问</p><img src=y>',
    }))

    expect(host!.querySelector('h2 img, h2 iframe')).toBeNull()
    await openTab('分析')
    expect(host!.querySelector('img, iframe')).toBeNull()
    expect(host!.textContent).toContain('分析')
    await openTab('追问')
    expect(host!.querySelector('img, iframe')).toBeNull()
    expect(host!.textContent).toContain('追问')
  })

  it('UT-FE-FIELD-HTML-03: 非答案消毒配置与答案区白名单全等', async () => {
    const sanitizeSpy = vi.spyOn(DOMPurify, 'sanitize')
    await mountWithProblem(baseProblem({
      name: '<b>题名</b>',
      analysis: '<p>分析正文</p>',
      moreAsk: '<p>追问正文</p>',
    }))

    const configs = sanitizeSpy.mock.calls
      .filter((args) => typeof args[0] === 'string' && /题名|分析正文|追问正文/.test(args[0]))
      .map((args) => args[1] as { ALLOWED_TAGS?: string[]; ALLOWED_ATTR?: string[] } | undefined)

    expect(configs.length).toBeGreaterThanOrEqual(3)
    for (const config of configs) {
      expect(config?.ALLOWED_TAGS).toBeTruthy()
      expect(sameSet(config!.ALLOWED_TAGS!, [...ALLOWED_TAGS])).toBe(true)
      expect(sameSet(config!.ALLOWED_ATTR!, [...ALLOWED_ATTR])).toBe(true)
      expect(config!.ALLOWED_TAGS).not.toContain('img')
      expect(config!.ALLOWED_TAGS).not.toContain('iframe')
    }

    const source = readFileSync(vueSourcePath, 'utf8')
    expect(source).toMatch(/analysis:\s*sanitizeRichHtml\(/)
    expect(source).toMatch(/v-html="problem\?\.analysis"/)
    expect(source).toMatch(/v-html="problem\?\.moreAsk"/)
    expect(source).toMatch(/v-html="problem\?\.name/)
    sanitizeSpy.mockRestore()
  })

  it('UT-FE-FIELD-HTML-04: 答案三字段与 legacy 管线行为不变', () => {
    const legacy = legacyAnswerToSafeHtml('<p>旧解析</p><script>1</script><img src=x>')
    expect(legacy).toContain('旧解析')
    expect(legacy).toContain('<p>')
    expect(legacy).not.toMatch(/<script/i)
    expect(legacy).not.toMatch(/<img/i)

    const structured = structuredFieldToSafeHtml('**粗**')
    expect(structured).toMatch(/<(strong|b)>粗<\/(strong|b)>/)
    expect(structured).not.toMatch(/<script/i)

    const source = readFileSync(vueSourcePath, 'utf8')
    expect(source).toContain('structuredFieldToSafeHtml')
    expect(source).toContain('legacyAnswerToSafeHtml')
    expect(source).not.toMatch(/v-html\s*=\s*"problem\?\.answer"/)
  })
})
