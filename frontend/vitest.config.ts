import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

/**
 * axios 1.20 的 Node HTTP 适配器会静态 import https-proxy-agent；该包不在 V2 升级前闭包内，
 * lockfile 不得新增。浏览器生产构建由 axios browser 字段把 http.js 映射到 null.js。
 * Vitest 按 Node 解析会加载 http.js，因此仅在测试解析层提供空桩，避免 MODULE_NOT_FOUND。
 */
function stubAxiosNodeProxyAgent() {
  const stubId = '\0stub-https-proxy-agent'
  return {
    name: 'stub-https-proxy-agent',
    enforce: 'pre' as const,
    resolveId(id: string) {
      if (id === 'https-proxy-agent') return stubId
      return undefined
    },
    load(id: string) {
      if (id === stubId) {
        return 'export default class HttpsProxyAgent { constructor(_opts) {} }'
      }
      return undefined
    },
  }
}

export default defineConfig({
  plugins: [stubAxiosNodeProxyAgent(), vue()],
  // 让 Vite 转换 axios，插件才能拦截 Node 适配器对 https-proxy-agent 的静态 import
  ssr: {
    noExternal: ['axios'],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    server: {
      deps: {
        inline: ['axios'],
      },
    },
    include: ['src/**/*.{test,spec}.{ts,js}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
    // 默认在 GitHub Actions 会追加 github-actions reporter，把「Vitest Test Report」写入 Job Summary；
    // 本仓库 Summary 只保留 qa-report.sh 生成的报告，因此钉死 default。
    reporters: ['default'],
    // E14：行覆盖率只统计 frontend/src，不含 e2e / Playwright
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx,vue,js}'],
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/e2e/**',
        '**/*.{test,spec}.{ts,js}',
      ],
      // E16：lcov 供 PR 新增行覆盖率门禁（scripts/check-diff-coverage.js）读取
      reporter: ['text', 'text-summary', 'lcov'],
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
