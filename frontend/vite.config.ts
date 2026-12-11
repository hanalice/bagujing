import { fileURLToPath, URL } from 'node:url'

import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import UnoCSS from 'unocss/vite'

import basicSsl from '@vitejs/plugin-basic-ssl'
import { transformRumIndexHtml } from './src/monitoring/rum-index-html'

/**
 * S331：Vite 内置 %ENV% 替换后，若 VITE_RUM_ENDPOINT 空/仅空白则整段移除 RUM 脚本，
 * 避免产物仍含 sdk.rum.aliyuncs.com。与 transformRumIndexHtml 门控语义一致。
 */
function rumEndpointGatePlugin(mode: string, envDir: string): Plugin {
  const env = loadEnv(mode, envDir, 'VITE_')
  return {
    name: 's331-rum-endpoint-gate',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return transformRumIndexHtml(html, {
          endpoint: env.VITE_RUM_ENDPOINT,
          mode,
        })
      },
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isProd = mode === 'production'
  const envDir = fileURLToPath(new URL('.', import.meta.url))

  return {
    plugins: [
      rumEndpointGatePlugin(mode, envDir),
      vue(),
      !isProd && vueDevTools(),
      UnoCSS(),
      basicSsl(),
    ].filter(Boolean),
    define: {
      __VUE_OPTIONS_API__: false,
      __VUE_PROD_DEVTOOLS__: false,
      __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '0.1.0'),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    build: {
      sourcemap: !isProd,
    },
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:3000', // remote API
          changeOrigin: true,
          // remove the /api prefix before sending to target
          rewrite: (path) => path.replace(/^\/api/, '/api'),
          // set secure: false if target uses self-signed https
          secure: false,
        },
      },
    },
  }
})
