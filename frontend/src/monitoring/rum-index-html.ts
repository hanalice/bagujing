/**
 * S331：对 index.html 内联 RUM 片段做 `%VITE_RUM_ENDPOINT%` / `%MODE%` 替换，
 * 并在 endpoint 空/仅空白时整段移除 SDK 脚本（产物不得含 sdk.rum.aliyuncs.com）。
 * 供 Vitest 与 Vite transformIndexHtml 共用；不以本模块替代 HTML 源码占位。
 */

const RUM_SDK_MARKER = 'sdk.rum.aliyuncs.com'

/** 匹配内联阿里云 RUM IIFE 所在的 `<script>` 块（含 SDK URL）。 */
const RUM_INLINE_SCRIPT_RE =
  /<script>\s*!\(function\(c,b,d,a\)\{[\s\S]*?sdk\.rum\.aliyuncs\.com[\s\S]*?<\/script>\s*/g

export type RumIndexHtmlTransformOptions = {
  /** 原始 endpoint（未 trim）；仅空白与空串均视为禁用 */
  endpoint?: string | null
  /** Vite MODE；production → RUM env prod，其余 → local（由源码三元在替换 %MODE% 后体现） */
  mode?: string | null
}

/**
 * 模拟 Vite HTML env 替换 + S331 空 endpoint 门控，返回变换后的 HTML 字符串。
 */
export function transformRumIndexHtml(
  html: string,
  opts: RumIndexHtmlTransformOptions = {},
): string {
  const rawEndpoint = opts.endpoint == null ? '' : String(opts.endpoint)
  const trimmed = rawEndpoint.trim()
  const mode = opts.mode == null ? '' : String(opts.mode)

  let out = html
    .replaceAll('%VITE_RUM_ENDPOINT%', trimmed)
    .replaceAll('%MODE%', mode)

  if (!trimmed) {
    out = out.replace(RUM_INLINE_SCRIPT_RE, '')
  }

  return out
}

/** 产物是否仍含阿里云 RUM SDK 主机名（门控断言用）。 */
export function htmlContainsRumSdk(html: string): boolean {
  return html.includes(RUM_SDK_MARKER)
}

/**
 * 只读暴露 `import.meta.env.VITE_RUM_ENDPOINT`，供后续 E17 扫描对齐；
 * 不以本封装替代 index.html 门控。
 */
export function getViteRumEndpoint(): string {
  return String(import.meta.env.VITE_RUM_ENDPOINT ?? '')
}
