/**
 * S34：全屏壳用动态视口，底栏安全区留白在 4rem 之外。
 * 桌面模拟器里 svh/lvh/dvh 一样高，这里锁源码，不靠模拟器验收。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const layoutSrc = readFileSync(join(here, 'BasicLayout.vue'), 'utf8')
const mainCss = readFileSync(join(here, '../assets/main.css'), 'utf8')

/** 取出 #app 规则体，避免命中文件里其它 height。 */
function appRule(): string {
  return mainCss.match(/#app\s*\{[^}]*\}/)?.[0] ?? ''
}

describe('S34 动态视口壳高', () => {
  it('UT-FE-VIEWPORT-01: #app 先 100vh 再 100dvh', () => {
    const block = appRule()
    const vh = block.search(/height:\s*100vh\s*;/)
    const dvh = block.search(/height:\s*100dvh\s*;/)
    expect(vh).toBeGreaterThanOrEqual(0)
    expect(dvh).toBeGreaterThan(vh)
  })

  it('UT-FE-VIEWPORT-02: md 壳高先 calc(100vh - 2rem) 再 calc(100dvh - 2rem)', () => {
    const vh = layoutSrc.indexOf('height: calc(100vh - 2rem)')
    const dvh = layoutSrc.indexOf('height: calc(100dvh - 2rem)')
    expect(vh).toBeGreaterThanOrEqual(0)
    expect(dvh).toBeGreaterThan(vh)
    expect(layoutSrc).not.toContain('md:h-[calc(100vh-2rem)]')
    expect(layoutSrc).toContain('md:my-4')
  })

  it('UT-FE-VIEWPORT-03: 底栏 4rem 在安全区 padding 之外', () => {
    expect(layoutSrc).toContain('padding-bottom: env(safe-area-inset-bottom, 0px)')
    const nav = layoutSrc.match(/<nav aria-label="Tabbar"[\s\S]*?<\/nav>/)?.[0] ?? ''
    const open = nav.match(/<nav aria-label="Tabbar"[^>]*>/)?.[0] ?? ''
    expect(open).toContain('pb-safe')
    expect(open).not.toMatch(/\bh-16\b/)
    expect(nav).toContain('class="h-16 flex items-center justify-around"')
  })
})
