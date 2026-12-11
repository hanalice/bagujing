/**
 * 只读暴露 `import.meta.env.VITE_RUM_ENDPOINT`，供 E17 扫描对齐。
 * 放在独立模块：vite.config.ts 会拉取 rum-index-html.ts，而 Node 工程的
 * ImportMeta 没有 env；本文件只进入应用工程。不以本封装替代 index.html 门控。
 */
export function getViteRumEndpoint(): string {
  return String(import.meta.env.VITE_RUM_ENDPOINT ?? '')
}
