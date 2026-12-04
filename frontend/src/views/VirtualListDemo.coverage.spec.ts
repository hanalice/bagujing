/**
 * E152：VirtualListDemo 窗口/滚动/回收槽/行组件（docs/test_cases.md §4.11，UT-FE-COV-32 ~ 35）
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, type App } from 'vue'
import VirtualListDemo from './VirtualListDemo.vue'
import VirtualListDemoRow from '@/components/VirtualListDemoRow.vue'

describe('VirtualListDemo coverage (E152)', () => {
  let app: App | null = null
  let host: HTMLElement | null = null

  afterEach(() => {
    app?.unmount()
    app = null
    host?.remove()
    host = null
  })

  const mountDemo = async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    app = createApp(VirtualListDemo)
    app.mount(host)
    await nextTick()
    const state = (app as any)._instance.setupState as Record<string, any>
    const scrollEl = host.querySelector('[aria-label="Virtual list scroll area"]') as HTMLElement
    return { root: host, state, scrollEl }
  }

  /** 设置滚动位置并触发 scroll 事件，等待重渲染。 */
  const scrollTo = async (scrollEl: HTMLElement, top: number) => {
    scrollEl.scrollTop = top
    scrollEl.dispatchEvent(new Event('scroll'))
    await nextTick()
  }

  /** 从行组件文本中取渲染出的 item id 列表（文本形如 `id: 94 · slot: -1`）。 */
  const renderedIds = (root: HTMLElement) =>
    Array.from(root.querySelectorAll('.h-14')).map((row) => {
      const m = /id:\s*(\d+)/.exec(row.textContent || '')
      return m ? Number(m[1]) : NaN
    })

  const buttonByText = (root: HTMLElement, text: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === text) as HTMLButtonElement

  it('UT-FE-COV-32: VirtualListDemo 默认窗口', async () => {
    const { root, state } = await mountDemo()

    expect(state.mode).toBe('slice-id-key')
    expect(state.totalCount).toBe(10000)
    expect(state.itemHeight).toBe(56)
    expect(state.viewportHeight).toBe(520)
    expect(state.buffer).toBe(6)
    expect(state.visibleCount).toBe(10)
    expect(state.startIndex).toBe(0)
    expect(state.endIndex).toBe(22)
    expect(state.totalHeight).toBe(560000)

    expect(root.querySelectorAll('.h-14').length).toBe(22)
    expect(root.textContent).toMatch(/rendered nodes:\s*22/)
    expect(root.querySelector('.h-14')!.textContent).toContain('Item #0')
    // 挂载时 22 行各上报一次 mounted
    expect(state.mounts).toBe(22)
  })

  it('UT-FE-COV-33: VirtualListDemo 滚动与跳转', async () => {
    const { root, state, scrollEl } = await mountDemo()

    await scrollTo(scrollEl, 5600)
    expect(state.startIndex).toBe(94)
    expect(state.endIndex).toBe(116)
    expect(renderedIds(root)).toEqual(Array.from({ length: 22 }, (_, i) => 94 + i))

    await state.scrollToMiddle()
    expect(scrollEl.scrollTop).toBe(280000)
    expect(state.startIndex).toBe(4994)

    await state.scrollToTop()
    expect(scrollEl.scrollTop).toBe(0)
    expect(state.startIndex).toBe(0)

    // 页面按钮同样可驱动
    buttonByText(root, 'Scroll middle').click()
    await nextTick()
    await nextTick()
    expect(state.startIndex).toBe(4994)
    buttonByText(root, 'Scroll top').click()
    await nextTick()
    await nextTick()
    expect(state.startIndex).toBe(0)

    // 滚到最底：endIndex 钳到 totalCount，不越界
    await scrollTo(scrollEl, (10000 - 5) * 56)
    expect(state.endIndex).toBe(10000)
    expect(Math.max(...renderedIds(root))).toBe(9999)
    await scrollTo(scrollEl, 10000 * 56 * 2)
    // 越界滚动（浏览器会钳制，jsdom 不会）：endIndex 仍不超过 totalCount，且不渲染越界行
    expect(state.endIndex).toBe(10000)
    expect(renderedIds(root).every((id) => id < 10000)).toBe(true)
  })

  it('UT-FE-COV-33: VirtualListDemo 无滚动容器时跳转为空操作', async () => {
    const { state } = await mountDemo()
    state.scrollEl = null
    await expect(state.scrollToTop()).resolves.toBeUndefined()
    await expect(state.scrollToMiddle()).resolves.toBeUndefined()
    state.onScroll()
    expect(state.scrollTop).toBe(0)
  })

  it('UT-FE-COV-34: VirtualListDemo 回收槽模式与计数器', async () => {
    const { root, state, scrollEl } = await mountDemo()

    const radio = root.querySelector('input[value="recycle-slot-key"]') as HTMLInputElement
    radio.checked = true
    radio.dispatchEvent(new Event('change'))
    // 切换模式的处理函数同步清零计数器（随后重渲染产生的新挂载会重新累计）
    expect(state.mode).toBe('recycle-slot-key')
    expect(state.mounts).toBe(0)
    expect(state.unmounts).toBe(0)
    expect(state.rebounds).toBe(0)
    await nextTick()

    expect(state.slotCount).toBe(22)
    expect(state.effectiveSlotCount).toBe(22)
    expect(root.querySelectorAll('.h-14').length).toBe(22)

    // 回收槽模式滚动：同一批行组件换 item，触发 rebound
    state.rebounds = 0
    await scrollTo(scrollEl, (9989 + 6) * 56)
    expect(state.startIndex).toBe(9989)
    // 组件内 remaining 是 effectiveSlotCount 的局部变量，这里按 totalCount - startIndex 等价断言
    expect(state.totalCount - state.startIndex).toBe(11)
    expect(state.effectiveSlotCount).toBe(11)
    expect(state.slotItemAt(0).id).toBe(9989)
    expect(state.slotItemAt(10).id).toBe(9999)
    expect(state.slotItemAt(11)).toBeNull()
    expect(state.slotItemAt(-100000)).toBeNull()
    expect(renderedIds(root)).toEqual(Array.from({ length: 11 }, (_, i) => 9989 + i))
    expect(state.rebounds).toBeGreaterThan(0)

    buttonByText(root, 'Reset counters').click()
    await nextTick()
    expect(state.mounts).toBe(0)
    expect(state.unmounts).toBe(0)
    expect(state.rebounds).toBe(0)

    // 切回 slice 模式同样清零
    const sliceRadio = root.querySelector('input[value="slice-id-key"]') as HTMLInputElement
    sliceRadio.dispatchEvent(new Event('change'))
    expect(state.mode).toBe('slice-id-key')
    expect(state.mounts).toBe(0)
  })

  it('UT-FE-COV-35: VirtualListDemoRow 事件与展示', async () => {
    const onMounted = vi.fn()
    const onUnmounted = vi.fn()
    const onRebound = vi.fn()
    const state = reactive<{ item: { id: number; label: string } | null }>({
      item: { id: 1, label: 'Item #1' },
    })
    const Host = defineComponent({
      setup() {
        return () =>
          h(VirtualListDemoRow, {
            item: state.item,
            slotIndex: 3,
            onMounted,
            onUnmounted,
            onRebound,
          })
      },
    })

    const el = document.createElement('div')
    document.body.appendChild(el)
    const rowApp = createApp(Host)
    rowApp.mount(el)
    await nextTick()

    expect(onMounted).toHaveBeenCalledTimes(1)
    expect(el.textContent).toContain('Item #1')
    expect(el.textContent).toContain('slot: 3')

    state.item = { id: 2, label: 'Item #2' }
    await nextTick()
    expect(onRebound).toHaveBeenCalledTimes(1)
    expect(onRebound).toHaveBeenCalledWith({ fromId: 1, toId: 2, slotIndex: 3 })
    expect(el.textContent).toContain('Item #2')

    // 变为 null：不发 rebound，展示占位 —
    state.item = null
    await nextTick()
    expect(onRebound).toHaveBeenCalledTimes(1)
    expect(el.textContent).toContain('—')
    expect(el.textContent).not.toContain('Item #2')

    // 从 null 回到有值同样不发 rebound（fromId 为 null）
    state.item = { id: 9, label: 'Item #9' }
    await nextTick()
    expect(onRebound).toHaveBeenCalledTimes(1)

    expect(onUnmounted).not.toHaveBeenCalled()
    rowApp.unmount()
    el.remove()
    expect(onUnmounted).toHaveBeenCalledTimes(1)
  })
})
