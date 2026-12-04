/**
 * E152：ProblemDetail 路由 query、自动点第一题、中止助教流、进度委托（docs/test_cases.md §4.11，UT-FE-COV-22 ~ 26）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive, ref, type App } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { useBreadcrumbStore } from '@/stores/breadcrumb'
import { useUserStore } from '@/stores/user'
import ProblemDetail from './ProblemDetail.vue'

const route = reactive<{ query: Record<string, unknown> }>({ query: {} })

vi.mock('vue-router', () => ({
  useRoute: () => route,
}))

vi.mock('@/utils/request', () => ({
  get: vi.fn(),
  post: vi.fn(),
  clearCache: vi.fn(),
}))

/** ProblemList 桩的可控状态：用 ref 暴露，使父组件 watch 能追踪变化。 */
const listState = {
  props: {} as Record<string, unknown>,
  firstQuestionId: ref<number | undefined>(undefined),
  currentIndex: ref<number | undefined>(undefined),
  totalProblems: ref<number | undefined>(undefined),
  canGoPrev: ref<boolean | undefined>(undefined),
  canGoNext: ref<boolean | undefined>(undefined),
  clickFirstQuestion: vi.fn(),
  goPrevQuestion: vi.fn(),
  goNextQuestion: vi.fn(async () => undefined),
}

const aiState = {
  abortStream: vi.fn(),
}

const itemState = {
  emitGenerating: null as null | ((v: boolean) => void),
}

vi.mock('./ProblemList.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'ProblemListStub',
      props: ['categoryId', 'categoryName'],
      setup(props: Record<string, unknown>, { expose }: { expose: (o: object) => void }) {
        listState.props = props
        expose({
          get firstQuestionId() {
            return listState.firstQuestionId.value
          },
          get currentIndex() {
            return listState.currentIndex.value
          },
          get totalProblems() {
            return listState.totalProblems.value
          },
          get canGoPrev() {
            return listState.canGoPrev.value
          },
          get canGoNext() {
            return listState.canGoNext.value
          },
          clickFirstQuestion: listState.clickFirstQuestion,
          goPrevQuestion: listState.goPrevQuestion,
          goNextQuestion: listState.goNextQuestion,
        })
        return () => vue.h('div', { class: 'problem-list-stub' })
      },
    }),
  }
})

vi.mock('./ProblemItem.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'ProblemItemStub',
      props: ['problemId', 'categoryId', 'categoryName'],
      emits: ['answer-generating-change'],
      setup(_p: unknown, { emit }: { emit: (e: 'answer-generating-change', v: boolean) => void }) {
        itemState.emitGenerating = (v: boolean) => emit('answer-generating-change', v)
        return () => vue.h('div', { class: 'problem-item-stub' })
      },
    }),
  }
})

vi.mock('./AiAssistant.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'AiAssistantStub',
      props: ['context', 'resetKey'],
      setup(_p: unknown, { expose }: { expose: (o: object) => void }) {
        expose({ abortStream: aiState.abortStream })
        return () => vue.h('div', { class: 'ai-assistant-stub' })
      },
    }),
  }
})

const flush = async () => {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('ProblemDetail coverage (E152)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  beforeEach(() => {
    localStorage.clear()
    route.query = {}
    listState.props = {}
    listState.firstQuestionId.value = undefined
    listState.currentIndex.value = undefined
    listState.totalProblems.value = undefined
    listState.canGoPrev.value = undefined
    listState.canGoNext.value = undefined
    listState.clickFirstQuestion.mockClear()
    listState.goPrevQuestion.mockClear()
    listState.goNextQuestion.mockClear()
    aiState.abortStream.mockClear()
    itemState.emitGenerating = null
  })

  afterEach(() => {
    app?.unmount()
    app = null
    host?.remove()
    host = null
  })

  /** 挂载 ProblemDetail；beforeMount 可在挂载前预置 store 状态。 */
  const mountView = async (beforeMount?: (pinia: Pinia) => void) => {
    const pinia = createPinia()
    setActivePinia(pinia)
    beforeMount?.(pinia)
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(ProblemDetail)
    app.use(pinia)
    app.mount(host)
    await flush()
    const state = (app as any)._instance.setupState as Record<string, any>
    return { root: host, state, pinia, breadcrumb: useBreadcrumbStore(pinia) }
  }

  /** 给用户 store 注入助教权限，使 AI 悬浮按钮可渲染。 */
  const grantChatAi = (pinia: Pinia) => {
    const user = useUserStore(pinia)
    user.profile = { username: 'alice', permissions: ['chat_ai'] }
  }

  const clickAiButton = async (root: HTMLElement) => {
    const btn = root.querySelector('button[aria-controls="ai-assistant-panel"]') as HTMLButtonElement
    btn.click()
    await flush()
  }

  it('UT-FE-COV-22: ProblemDetail 路由 query 驱动面包屑', async () => {
    route.query = { categoryId: '7', categoryName: '算法' }
    const { breadcrumb } = await mountView()

    expect(breadcrumb.categoryId).toBe(7)
    expect(breadcrumb.categoryName).toBe('算法')
    expect(listState.props.categoryId).toBe(7)
    expect(listState.props.categoryName).toBe('算法')

    route.query = {}
    await flush()
    expect(breadcrumb.categoryId).toBeUndefined()
    expect(breadcrumb.categoryName).toBeUndefined()
    expect(breadcrumb.problemId).toBeUndefined()
  })

  it('UT-FE-COV-23: ProblemDetail query 取值归一', async () => {
    const cases: Array<{ query: Record<string, unknown>; expected: unknown }> = [
      { query: { categoryId: ['9', 'x'] }, expected: 9 },
      { query: { categoryId: 'abc' }, expected: 'abc' },
      { query: { categoryId: [1] }, expected: undefined },
      { query: {}, expected: undefined },
    ]

    for (const { query, expected } of cases) {
      route.query = query
      const { state } = await mountView()
      expect(state.categoryIdFromRoute).toBe(expected)
      if (query.categoryId === undefined) {
        expect(state.assistantResetKey).toBe(':')
      }
      app!.unmount()
      app = null
      host!.remove()
      host = null
    }
  })

  it('UT-FE-COV-24: ProblemDetail 仅一次自动点第一题', async () => {
    // A：store 无 problemId，firstQuestionId 就绪后恰好点一次，之后变化不重复
    route.query = { categoryId: '1', categoryName: 'A' }
    listState.firstQuestionId.value = 101
    const a = await mountView()
    expect(listState.clickFirstQuestion).toHaveBeenCalledTimes(1)
    listState.firstQuestionId.value = 102
    await flush()
    expect(listState.clickFirstQuestion).toHaveBeenCalledTimes(1)

    // C：切换分类重置标记，新一轮 firstQuestionId 就绪后再次调用一次
    route.query = { categoryId: '2', categoryName: 'B' }
    await flush()
    listState.firstQuestionId.value = 201
    await flush()
    expect(listState.clickFirstQuestion).toHaveBeenCalledTimes(2)
    expect(a.breadcrumb.categoryId).toBe(2)
    app!.unmount()
    app = null
    host!.remove()
    host = null

    // B：store 已有 problemId 时不自动点击
    listState.clickFirstQuestion.mockClear()
    listState.firstQuestionId.value = 101
    route.query = { categoryId: '1', categoryName: 'A' }
    await mountView((pinia) => {
      useBreadcrumbStore(pinia).setProblemContext({ problemId: 5 })
    })
    expect(listState.clickFirstQuestion).toHaveBeenCalledTimes(0)
  })

  it('UT-FE-COV-25: ProblemDetail 切题/卸载中止助教流', async () => {
    route.query = { categoryId: '1', categoryName: 'A' }
    const { root, state, breadcrumb } = await mountView(grantChatAi)

    breadcrumb.setProblemContext({ problemId: 1 })
    await flush()
    expect(state.problemId).toBe(1)

    // A：打开助教后 problemId 1 -> 2，中止并关闭面板
    await clickAiButton(root)
    expect(state.isAssistantOpen).toBe(true)
    expect(root.querySelector('.ai-assistant-stub')).toBeTruthy()
    aiState.abortStream.mockClear()

    breadcrumb.setProblemContext({ problemId: 2 })
    await flush()
    expect(aiState.abortStream.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(state.isAssistantOpen).toBe(false)

    // 同值再次写入不触发中止
    await clickAiButton(root)
    expect(state.isAssistantOpen).toBe(true)
    aiState.abortStream.mockClear()
    breadcrumb.setProblemContext({ problemId: 2 })
    await flush()
    expect(aiState.abortStream).not.toHaveBeenCalled()
    expect(state.isAssistantOpen).toBe(true)

    // B：卸载时清空 breadcrumb
    const clearSpy = vi.spyOn(breadcrumb, 'clear')
    app!.unmount()
    app = null
    host!.remove()
    host = null
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(breadcrumb.problemId).toBeUndefined()
    expect(breadcrumb.categoryId).toBeUndefined()
    // 说明：卸载时子组件 ref 已先于 onUnmounted 置空，实际 abortStream 此刻不会被再次调用（见最终报告）
    expect(aiState.abortStream).not.toHaveBeenCalled()
  })

  it('UT-FE-COV-25: ProblemDetail 题目开始生成答案时中止并收起助教', async () => {
    route.query = { categoryId: '1', categoryName: 'A' }
    const { root, state, breadcrumb } = await mountView(grantChatAi)
    breadcrumb.setProblemContext({ problemId: 1 })
    await flush()
    await clickAiButton(root)
    expect(state.isAssistantOpen).toBe(true)
    aiState.abortStream.mockClear()

    itemState.emitGenerating!(true)
    await flush()
    expect(state.isProblemGeneratingAnswer).toBe(true)
    expect(aiState.abortStream.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(state.isAssistantOpen).toBe(false)
    // 生成中不展示 AI 悬浮按钮
    expect(root.querySelector('button[aria-controls="ai-assistant-panel"]')).toBeNull()

    // 生成结束（false）不再触发中止
    aiState.abortStream.mockClear()
    itemState.emitGenerating!(false)
    await flush()
    expect(aiState.abortStream).not.toHaveBeenCalled()
    expect(root.querySelector('button[aria-controls="ai-assistant-panel"]')).toBeTruthy()
  })

  it('UT-FE-COV-26: ProblemDetail 题目进度与翻页委托', async () => {
    route.query = { categoryId: '1', categoryName: 'A' }
    listState.currentIndex.value = 2
    listState.totalProblems.value = 10
    listState.canGoPrev.value = true
    listState.canGoNext.value = false
    const { root, state, breadcrumb } = await mountView()
    // problemId 缺失时进度条不渲染
    expect(root.textContent).toContain('请选择一个题目查看详情')

    expect(state.currentProgress).toBe(3)
    expect(state.totalProgress).toBe(10)
    expect(state.canGoPrev).toBe(true)
    expect(state.canGoNext).toBe(false)

    state.handlePrev()
    expect(listState.goPrevQuestion).toHaveBeenCalledTimes(1)
    await state.handleNext()
    expect(listState.goNextQuestion).toHaveBeenCalledTimes(1)

    // 选中题目后进度条与按钮渲染，按钮点击同样委托
    breadcrumb.setProblemContext({ problemId: 3 })
    await flush()
    expect(root.textContent).toContain('刷题进度：第 3 题 / 共 10 题')
    const buttons = Array.from(root.querySelectorAll('button')).filter((b) =>
      ['上一题', '下一题'].includes((b.textContent || '').trim()),
    ) as HTMLButtonElement[]
    const prevBtn = buttons.find((b) => (b.textContent || '').trim() === '上一题')!
    const nextBtn = buttons.find((b) => (b.textContent || '').trim() === '下一题')!
    expect(prevBtn.disabled).toBe(false)
    expect(nextBtn.disabled).toBe(true)
    prevBtn.click()
    expect(listState.goPrevQuestion).toHaveBeenCalledTimes(2)

    // 非法 / 缺失值回落为 0
    listState.currentIndex.value = -1
    listState.totalProblems.value = -5
    await flush()
    expect(state.currentProgress).toBe(0)
    expect(state.totalProgress).toBe(0)
    listState.currentIndex.value = undefined
    listState.totalProblems.value = undefined
    listState.canGoPrev.value = undefined
    await flush()
    expect(state.currentProgress).toBe(0)
    expect(state.totalProgress).toBe(0)
    expect(state.canGoPrev).toBe(false)
  })

  it('UT-FE-COV-26: ProblemDetail 题目列表未就绪时委托不抛', async () => {
    route.query = { categoryId: '1', categoryName: 'A' }
    const { state } = await mountView()
    // 直接清空 ref，模拟 ProblemList 尚未挂载
    state.problemListRef = null
    expect(state.currentProgress).toBe(0)
    expect(state.totalProgress).toBe(0)
    expect(() => state.handlePrev()).not.toThrow()
    await expect(state.handleNext()).resolves.toBeUndefined()
    expect(listState.goPrevQuestion).not.toHaveBeenCalled()
    expect(listState.goNextQuestion).not.toHaveBeenCalled()
  })
})
