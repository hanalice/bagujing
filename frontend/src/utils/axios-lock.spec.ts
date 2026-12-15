/**
 * V2：前端 axios 升至 1.20.0 后的锁文件与 request 实例回归。
 * 用例 ID 与 docs/test_cases.md §4.15 对齐。不联网、不跑 npm install。
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'

vi.mock('@/monitoring', () => ({
  captureApiError: vi.fn(),
  captureApiTiming: vi.fn(),
}))

const routerPush = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined)
const routerState = { path: '/settings' }

vi.mock('@/router', () => ({
  default: {
    get currentRoute() {
      return { value: { path: routerState.path, name: routerState.path.slice(1) || 'home' } }
    },
    push: (...args: unknown[]) => routerPush(...args),
    replace: vi.fn(async () => undefined),
  },
}))

import service, { clearCache } from '@/utils/request'

const SRC_DIR = dirname(fileURLToPath(import.meta.url))
const FRONTEND_ROOT = join(SRC_DIR, '../..')
const REPO_ROOT = join(FRONTEND_ROOT, '..')
const LOCK_PATH = join(FRONTEND_ROOT, 'package-lock.json')
const PKG_PATH = join(FRONTEND_ROOT, 'package.json')
const AXIOS_PKG_PATH = join(FRONTEND_ROOT, 'node_modules/axios/package.json')
const AXIOS_HTTP_ADAPTER = join(FRONTEND_ROOT, 'node_modules/axios/lib/adapters/http.js')
const REQUEST_TS = join(FRONTEND_ROOT, 'src/utils/request.ts')
const AI_AUTH_TS = join(FRONTEND_ROOT, 'src/utils/ai-auth.ts')
const QA_YML = join(REPO_ROOT, '.github/workflows/qa.yml')
const VULN_YML = join(REPO_ROOT, '.github/workflows/vulnerability-report.yml')
const QA_REPORT_SH = join(REPO_ROOT, 'scripts/qa-report.sh')
const THIS_FILE = fileURLToPath(import.meta.url)

const CLOSURE_NAMES = [
  'asynckit',
  'call-bind-apply-helpers',
  'combined-stream',
  'delayed-stream',
  'dunder-proto',
  'es-define-property',
  'es-errors',
  'es-object-atoms',
  'es-set-tostringtag',
  'follow-redirects',
  'form-data',
  'function-bind',
  'get-intrinsic',
  'get-proto',
  'gopd',
  'has-symbols',
  'has-tostringtag',
  'hasown',
  'math-intrinsics',
  'mime-db',
  'mime-types',
  'proxy-from-env',
]

type LockPkg = {
  name?: string
  version?: string
  resolved?: string
  integrity?: string
  dependencies?: Record<string, string>
}

/** 读取前端 lockfile packages。 */
const readLockPackages = (): Record<string, LockPkg> => {
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as { packages: Record<string, LockPkg> }
  return lock.packages
}

/** 解析 semver 主版本。 */
const majorOf = (version: string) => Number(String(version).split('.')[0])

/** 判断 1.20.0 是否落在 1.x range 内。 */
const rangeFitsAxios1200 = (range: string) => {
  expect(range).toBeTruthy()
  expect(range).not.toMatch(/^(\^2|~2|>=\s*2\b)/)
  expect(range).toMatch(/^(\^1\.|~1\.|1\.x|1$|1\.)/)
  const lower = range.match(/(\d+)\.(\d+)\.(\d+)/)
  if (lower) {
    expect(Number(lower[1])).toBe(1)
    const lowerNum = Number(lower[1]) * 1_000_000 + Number(lower[2]) * 1_000 + Number(lower[3])
    expect(lowerNum).toBeLessThanOrEqual(1_020_000)
  }
  return true
}

describe('V2 axios lock 与 request 回归', () => {
  beforeEach(() => {
    localStorage.clear()
    clearCache()
    setActivePinia(createPinia())
    routerState.path = '/settings'
    routerPush.mockClear()
    delete (service.defaults as { adapter?: AxiosAdapter }).adapter
  })

  afterEach(() => {
    delete (service.defaults as { adapter?: AxiosAdapter }).adapter
    clearCache()
  })

  it('UT-FE-AXIOS-01: lockfile 安装条目版本为 1.20.0', () => {
    const axiosPkg = readLockPackages()['node_modules/axios']
    expect(axiosPkg).toBeTruthy()
    expect(axiosPkg?.version).toBe('1.20.0')
    expect(axiosPkg?.name === undefined || axiosPkg?.name === 'axios').toBe(true)
    expect(axiosPkg?.version).not.toBe('1.13.4')
  })

  it('UT-FE-AXIOS-02: 锁内不残留 axios@1.13.4 安装', () => {
    const packages = readLockPackages()
    const hits: LockPkg[] = []
    for (const [key, pkg] of Object.entries(packages)) {
      if (key === 'node_modules/axios' || key.endsWith('/node_modules/axios') || pkg?.name === 'axios') {
        hits.push(pkg)
      }
    }
    expect(hits.length).toBeGreaterThanOrEqual(1)
    for (const pkg of hits) {
      expect(pkg.version).toBe('1.20.0')
      expect(majorOf(String(pkg.version))).toBe(1)
      expect(pkg.version).not.toBe('1.13.4')
    }
  })

  it('UT-FE-AXIOS-03: resolved 指向 1.20.0 tarball', () => {
    const axiosPkg = readLockPackages()['node_modules/axios']
    expect(String(axiosPkg?.resolved || '')).toMatch(/axios-1\.20\.0\.tgz$/)
    expect(String(axiosPkg?.resolved || '')).not.toContain('axios-1.13.4.tgz')
    if (axiosPkg?.integrity !== undefined) {
      expect(typeof axiosPkg.integrity).toBe('string')
      expect(axiosPkg.integrity.length).toBeGreaterThan(0)
    }
  })

  it('UT-FE-AXIOS-04: 直接依赖仍为 1.x 且装得下 1.20.0', () => {
    const pkg = JSON.parse(readFileSync(PKG_PATH, 'utf8')) as { dependencies?: { axios?: string } }
    const packages = readLockPackages() as Record<string, LockPkg> & {
      '': { dependencies?: { axios?: string } }
    }
    const pkgRange = String(pkg.dependencies?.axios || '')
    const lockRange = String(packages['']?.dependencies?.axios || '')
    expect(rangeFitsAxios1200(pkgRange)).toBe(true)
    expect(rangeFitsAxios1200(lockRange)).toBe(true)
  })

  it('UT-FE-AXIOS-05: 运行时安装副本 version 为 1.20.0', () => {
    expect(existsSync(AXIOS_PKG_PATH), '请先按 lockfile 安装 frontend 依赖').toBe(true)
    const installed = JSON.parse(readFileSync(AXIOS_PKG_PATH, 'utf8')) as { version: string }
    expect(installed.version).toBe('1.20.0')
    expect(normalize(AXIOS_PKG_PATH).replaceAll('\\', '/')).toContain('frontend/node_modules/axios/')
    expect(readLockPackages()['node_modules/axios']?.version).toBe(installed.version)
  })

  it('UT-FE-AXIOS-06: 闭包仅升级前依赖树；不引入树外包名', () => {
    const packages = readLockPackages()
    const depKeys = Object.keys(packages['node_modules/axios']?.dependencies || {})
    const allowed = new Set([
      'follow-redirects',
      'form-data',
      'proxy-from-env',
      ...CLOSURE_NAMES,
    ])
    for (const key of depKeys) {
      expect(allowed.has(key), `axios.dependencies 出现闭包外键: ${key}`).toBe(true)
    }
    expect(depKeys).toEqual(expect.arrayContaining(['follow-redirects', 'form-data', 'proxy-from-env']))
    for (const name of CLOSURE_NAMES) {
      const found = Object.keys(packages).some(
        (key) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`),
      )
      expect(found, `闭包内 ${name} 须仍有 lockfile 条目`).toBe(true)
    }
    expect(packages['node_modules/https-proxy-agent']).toBeUndefined()
    expect(packages['node_modules/agent-base']).toBeUndefined()
  })

  it('UT-FE-AXIOS-07: 闭包外月报包版本钉死', () => {
    const packages = readLockPackages()
    expect(packages['node_modules/shell-quote']?.version).toBe('1.8.3')
    expect(packages['node_modules/dompurify']?.version).toBe('3.3.1')
    expect(packages['node_modules/undici']?.version).toBe('8.10.0')
    expect(packages['node_modules/postcss']?.version).toBe('8.5.6')
    expect(packages['node_modules/brace-expansion']?.version).toBe('2.0.2')
  })

  it('UT-FE-AXIOS-08: request.ts 仍用 axios 实例与拦截器', () => {
    const src = readFileSync(REQUEST_TS, 'utf8')
    expect(src).toMatch(/from ['"]axios['"]/)
    expect(src).toContain('axios.create(')
    expect(src).toContain('interceptors.request.use')
    expect(src).toContain('interceptors.response.use')
    expect(src).toContain('VITE_API_BASE_URL')
    expect(src).toContain("'/api'")
    expect(src).toContain('error?.response?.status === 401')
  })

  it('UT-FE-AXIOS-09: 不以改 qa.yml / 月扫工作流为 PASS', () => {
    const qa = readFileSync(QA_YML, 'utf8')
    const vuln = readFileSync(VULN_YML, 'utf8')
    expect(qa).toContain('./scripts/qa-report.sh')
    expect(qa).not.toMatch(/osv-scanner|dependency.?vulnerabilit/i)
    expect(vuln).toContain('docs/vulnerability-report.md')
    expect(vuln).toContain('osv-scanner')
  })

  it('UT-FE-AXIOS-10: 不以改业务源码 / 升闭包外包为 PASS', () => {
    const packages = readLockPackages()
    expect(packages['node_modules/axios']?.version).toBe('1.20.0')
    const requestSrc = readFileSync(REQUEST_TS, 'utf8')
    const aiAuthSrc = readFileSync(AI_AUTH_TS, 'utf8')
    const testSrc = readFileSync(THIS_FILE, 'utf8')
    expect(requestSrc).toMatch(/from ['"]axios['"]/)
    expect(aiAuthSrc).not.toMatch(/from ['"]axios['"]/)
    expect(aiAuthSrc).not.toMatch(/from ['"]undici['"]/)
    expect(aiAuthSrc).toMatch(/\bfetch\s*\(/)
    const depKeys = Object.keys(packages['node_modules/axios']?.dependencies || {})
    for (const banned of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      expect(depKeys).not.toContain(banned)
    }
    expect(testSrc).not.toMatch(/shell-quote['"]?\s*[:=]\s*['"]1\.8\.4['"]/)
    expect(testSrc).not.toMatch(/undici['"]?\s*[:=]\s*['"]8\.12\.2['"]/)
    expect(testSrc).not.toMatch(/postcss['"]?\s*[:=]\s*['"]8\.5\.12['"]/)
    expect(testSrc).not.toMatch(/dompurify['"]?\s*[:=]\s*['"]3\.3\.2['"]/)
    expect(testSrc).not.toMatch(/\bwriteFileSync\b|\bwriteFile\b/)
    expect(requestSrc).toContain('export async function getHeaders')
    expect(requestSrc).toContain("localStorage.removeItem('token')")
  })

  it('IT-FE-AXIOS-01: 升版后 axios.create 实例仍可发请求', async () => {
    expect(typeof service).toBe('function')
    expect(service.defaults.timeout).toBe(10000)
    expect(service.defaults.baseURL).toBe('/api')

    let adapterCalls = 0
    service.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      adapterCalls += 1
      return {
        data: { code: 0, data: { ok: true } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }

    await expect(service.get('/user/profile')).resolves.toEqual({ ok: true })
    expect(adapterCalls).toBe(1)
  })

  it('IT-FE-AXIOS-02: 请求拦截器在升版后仍改写发出 config', async () => {
    let captured: InternalAxiosRequestConfig | undefined
    service.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      captured = config
      return {
        data: { code: 0, data: { ok: true } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    await service.get('/categories')
    expect(captured).toBeTruthy()
    expect(captured?.headers).toBeTruthy()
    expect(typeof captured?.headers).toBe('object')
    expect(String(captured?.url || '')).toContain('/categories')
    const metadata = (captured as InternalAxiosRequestConfig & { metadata?: { startedAt?: number } })
      ?.metadata
    expect(Number.isFinite(metadata?.startedAt)).toBe(true)
  })

  it('IT-FE-AXIOS-03: 401 仍走既有清会话回归', async () => {
    localStorage.setItem('token', 'jwt-v2-axios')
    service.defaults.adapter = async (config: InternalAxiosRequestConfig) =>
      Promise.reject({
        config,
        response: {
          status: 401,
          data: { code: 401, message: 'Unauthorized' },
          headers: {},
          config,
          statusText: '',
        },
        isAxiosError: true,
        name: 'AxiosError',
        message: 'Request failed with status code 401',
        toJSON: () => ({}),
      })

    await expect(service.get('/user/profile')).rejects.toBeTruthy()
    expect(localStorage.getItem('token')).toBeNull()
  })

  it('IT-FE-AXIOS-04: 门禁脚本仍在且本项不靠改工作流使绿', () => {
    expect(existsSync(QA_REPORT_SH)).toBe(true)
    const qa = readFileSync(QA_YML, 'utf8')
    expect(qa).toContain('./scripts/qa-report.sh')
    // 合入前由日修/CI 实跑 ./scripts/qa-report.sh，退出码须为 0
  })

  it('SEC-FE-AXIOS-01: 安装版本达到 GHSA-35jp 修补线且钉在 1.20.0', () => {
    const lockVersion = String(readLockPackages()['node_modules/axios']?.version || '')
    const installedVersion = String(
      (JSON.parse(readFileSync(AXIOS_PKG_PATH, 'utf8')) as { version: string }).version,
    )
    for (const version of [lockVersion, installedVersion]) {
      expect(version).toBe('1.20.0')
      const [maj, min, pat] = version.split('.').map(Number)
      expect(maj).toBe(1)
      expect((min ?? 0) * 1000 + (pat ?? 0)).toBeGreaterThanOrEqual(16_000)
      expect(version).not.toBe('1.13.4')
    }
  })

  it('SEC-FE-AXIOS-02: Node HTTP 适配器对 proxy 使用自有属性守卫', () => {
    expect(existsSync(AXIOS_HTTP_ADAPTER)).toBe(true)
    const src = readFileSync(AXIOS_HTTP_ADAPTER, 'utf8')
    const hasOwnGuard =
      src.includes('hasOwnProp') ||
      src.includes('Object.hasOwn') ||
      src.includes('Object.prototype.hasOwnProperty.call') ||
      src.includes('getSafeProp')
    expect(hasOwnGuard).toBe(true)
    expect(src).toMatch(/own\(['"]proxy['"]\)|getSafeProp\([^)]*['"]proxy['"]\)|hasOwnProp\([^)]*['"]proxy['"]\)/)
  })

  it('SEC-FE-AXIOS-03: 边界：不升闭包外包、不改工作流、不改 401/HMAC 契约', () => {
    const packages = readLockPackages()
    const depKeys = Object.keys(packages['node_modules/axios']?.dependencies || {})
    for (const banned of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      expect(depKeys).not.toContain(banned)
    }
    expect(packages['node_modules/shell-quote']?.version).toBe('1.8.3')
    expect(packages['node_modules/dompurify']?.version).toBe('3.3.1')
    expect(packages['node_modules/undici']?.version).toBe('8.10.0')
    expect(packages['node_modules/postcss']?.version).toBe('8.5.6')
    expect(packages['node_modules/brace-expansion']?.version).toBe('2.0.2')
    const qa = readFileSync(QA_YML, 'utf8')
    expect(qa).not.toMatch(/osv-scanner|dependency.?vulnerabilit/i)
    const requestSrc = readFileSync(REQUEST_TS, 'utf8')
    expect(requestSrc).toContain('error?.response?.status === 401')
  })
})
