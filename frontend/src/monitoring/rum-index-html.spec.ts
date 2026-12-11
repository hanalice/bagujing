/**
 * S331：RUM index.html 占位注入与空 endpoint 门控（docs/test_cases.md §4.13）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getViteRumEndpoint } from './rum-env'
import { htmlContainsRumSdk, transformRumIndexHtml } from './rum-index-html'

const FRONTEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const INDEX_HTML_PATH = path.join(FRONTEND_ROOT, 'index.html')

/** 夹具 endpoint（占位，非现网）。 */
const FIXTURE_ENDPOINT = 'https://rum.example.test/v2'

/** 只读仓库 index.html 全文。 */
function readIndexHtmlSource(): string {
  return fs.readFileSync(INDEX_HTML_PATH, 'utf8')
}

describe('S331 RUM index.html 注入与门控', () => {
  it("UT-FE-RUM-01: 源码无字面 env: 'prod'", () => {
    const src = readIndexHtmlSource()
    expect(src).not.toMatch(/env:\s*'prod'/)
    expect(src).not.toMatch(/env:\s*"prod"/)
    // 配置赋值须依赖 %MODE% 映射，而非常量 prod
    expect(src).toMatch(/%MODE%/)
    expect(src).toMatch(/env:\s*'%MODE%'\s*===\s*'production'\s*\?\s*'prod'\s*:\s*'local'/)
  })

  it('UT-FE-RUM-02: 源码含 %VITE_RUM_ENDPOINT%', () => {
    const src = readIndexHtmlSource()
    expect(src).toContain('%VITE_RUM_ENDPOINT%')
    expect(src).toMatch(/endpoint:\s*'%VITE_RUM_ENDPOINT%'/)
    // 不得写死含 log.aliyuncs.com/rum 的完整现网 URL
    expect(src).not.toMatch(/log\.aliyuncs\.com\/rum/)
  })

  it('UT-FE-RUM-03: 源码含 %MODE% 且用于 env 映射', () => {
    const src = readIndexHtmlSource()
    expect(src).toContain('%MODE%')
    expect(src).toMatch(/env:\s*'%MODE%'\s*===\s*'production'\s*\?\s*'prod'\s*:\s*'local'/)
    expect(src).not.toMatch(/env:\s*'prod'/)
  })

  it('UT-FE-RUM-04: 空 endpoint 变换后 HTML 不含 RUM SDK URL', () => {
    const src = readIndexHtmlSource()
    const out = transformRumIndexHtml(src, { endpoint: '', mode: 'development' })
    expect(htmlContainsRumSdk(out)).toBe(false)
    expect(out).not.toContain('sdk.rum.aliyuncs.com')
    // 未定义等价空
    const outUndef = transformRumIndexHtml(src, { endpoint: undefined, mode: 'development' })
    expect(outUndef).not.toContain('sdk.rum.aliyuncs.com')
  })

  it('UT-FE-RUM-05: 仅空白 endpoint 变换后亦不含 RUM SDK URL', () => {
    const src = readIndexHtmlSource()
    const outSpaces = transformRumIndexHtml(src, { endpoint: '   ', mode: 'development' })
    expect(outSpaces).not.toContain('sdk.rum.aliyuncs.com')
    const outTab = transformRumIndexHtml(src, { endpoint: '\t', mode: 'test' })
    expect(outTab).not.toContain('sdk.rum.aliyuncs.com')
  })

  it('UT-FE-RUM-06: 有 endpoint + mode=production：出现 SDK 且 env 为 prod', () => {
    const src = readIndexHtmlSource()
    const out = transformRumIndexHtml(src, {
      endpoint: FIXTURE_ENDPOINT,
      mode: 'production',
    })
    expect(out).toContain('sdk.rum.aliyuncs.com')
    expect(out).toContain(FIXTURE_ENDPOINT)
    expect(out).not.toContain('%VITE_RUM_ENDPOINT%')
    // 替换后三元等价于 prod，或字面 env: 'prod'
    expect(out).toMatch(
      /env:\s*'prod'|env:\s*"prod"|env:\s*'production'\s*===\s*'production'\s*\?\s*'prod'\s*:\s*'local'/,
    )
  })

  it('UT-FE-RUM-07: 有 endpoint + 非 production mode：出现 SDK 且 env 为 local', () => {
    const src = readIndexHtmlSource()
    for (const mode of ['development', 'test'] as const) {
      const out = transformRumIndexHtml(src, {
        endpoint: FIXTURE_ENDPOINT,
        mode,
      })
      expect(out).toContain('sdk.rum.aliyuncs.com')
      expect(out).toContain(FIXTURE_ENDPOINT)
      expect(out).toMatch(
        new RegExp(
          `env:\\s*'${mode}'\\s*===\\s*'production'\\s*\\?\\s*'prod'\\s*:\\s*'local'|env:\\s*'local'|env:\\s*"local"`,
        ),
      )
      // 不得落成写死的 production→prod 字面（非 production mode）
      expect(out).not.toMatch(/env:\s*'prod'/)
      expect(out).not.toMatch(/env:\s*"prod"/)
    }
  })

  it('只读封装 getViteRumEndpoint 可访问 import.meta.env.VITE_RUM_ENDPOINT', () => {
    // 触达访问形，供 E17 扫描；返回值为字符串（可能为空）
    const value = getViteRumEndpoint()
    expect(typeof value).toBe('string')
  })
})
