/**
 * V2：frontend axios 升至 1.20.0（docs/test_cases.md §4.15）。
 * 只读锁文件 / 安装副本 / request.ts；stub adapter 做成功与 401 探针。
 * 禁止测码内 npm install、禁止联网。
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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
      return { value: { path: routerState.path, name: 'settings' } }
    },
    push: (...args: unknown[]) => routerPush(...args),
    replace: vi.fn(async () => undefined),
  },
}))

import service from '@/utils/request'
import { useUserStore } from '@/stores/user'

const FRONTEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const REPO_ROOT = resolve(FRONTEND_ROOT, '..')
const LOCK_PATH = join(FRONTEND_ROOT, 'package-lock.json')
const PKG_PATH = join(FRONTEND_ROOT, 'package.json')
const REQUEST_TS = join(FRONTEND_ROOT, 'src/utils/request.ts')
const AI_AUTH_TS = join(FRONTEND_ROOT, 'src/utils/ai-auth.ts')
const AXIOS_PKG = join(FRONTEND_ROOT, 'node_modules/axios/package.json')
const AXIOS_HTTP = join(FRONTEND_ROOT, 'node_modules/axios/lib/adapters/http.js')
const QA_YML = join(REPO_ROOT, '.github/workflows/qa.yml')
const VULN_YML = join(REPO_ROOT, '.github/workflows/vulnerability-report.yml')
const QA_REPORT = join(REPO_ROOT, 'scripts/qa-report.sh')

type LockPackages = Record<string, { name?: string; version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> }>

const readLock = () => JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as { packages: LockPackages & { '': { dependencies?: Record<string, string> } } }

/** 读取 lockfile 中唯一的 axios 安装条目；缺失则让当前用例失败。 */
const axiosLockEntry = () => {
  const entry = readLock().packages['node_modules/axios']
  expect(entry).toBeTruthy()
  return entry as NonNullable<typeof entry>
}

/** 从 backlog V2 任务列读取升级前闭包名。 */
const readClosureNamesFromBacklog = (): string[] => {
  const text = readFileSync(join(REPO_ROOT, 'docs/backlog.md'), 'utf8')
  const line = text.split('\n').find((row) => row.startsWith('| V2 |'))
  expect(line).toBeTruthy()
  const match = /闭包允许跟着动 ([^；]+)/.exec(String(line))
  expect(match).toBeTruthy()
  return String(match?.[1] || '')
    .split('、')
    .map((name) => name.trim())
    .filter(Boolean)
}

const parseSemver = (input: string) => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(input).trim())
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

const compareSemverText = (left: string, right: string) => {
  const a = parseSemver(left)
  const b = parseSemver(right)
  expect(a && b).toBeTruthy()
  if (!a || !b) return 0
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  return a.patch - b.patch
}

const rangeMajorIsOne = (range: string) => {
  if (/(^|[\s|])(\^2(\.|$)|\~2(\.|$)|>=\s*2|>\s*=?\s*2)/.test(range)) return false
  return /(^|[\s|])(\^1(\.|$)|\~1(\.|$)|1\.x|1\.\d)/.test(range)
}

/** 粗判常见 npm range 是否装得下 1.20.0 且不跨到 2.0.0。 */
const rangeAllows120 = (range: string) => {
  if (!rangeMajorIsOne(range)) return false
  if (range.startsWith('^1.')) {
    const floor = parseSemver(range.slice(1))
    return !!floor && compareSemverText('1.20.0', `${floor.major}.${floor.minor}.${floor.patch}`) >= 0
  }
  if (range.startsWith('~1.')) {
    const floor = parseSemver(range.slice(1))
    return !!floor && floor.minor === 20 && compareSemverText('1.20.0', `${floor.major}.${floor.minor}.${floor.patch}`) >= 0
  }
  return range === '1.20.0' || range === '1.x'
}

const axiosEntries = (packages: LockPackages) =>
  Object.entries(packages).filter(([key, pkg]) => (
    key === 'node_modules/axios'
    || key.endsWith('/node_modules/axios')
    || pkg?.name === 'axios'
  ))

const makeOkAdapter = (): AxiosAdapter => {
  return async (config: InternalAxiosRequestConfig) => ({
    data: { code: 0, data: { ok: true } },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
}

describe('V2 frontend axios 1.20.0（§4.15）', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    routerState.path = '/settings'
    routerPush.mockClear()
    delete (service.defaults as { adapter?: AxiosAdapter }).adapter
  })

  afterEach(() => {
    delete (service.defaults as { adapter?: AxiosAdapter }).adapter
  })

  it('UT-FE-AXIOS-01: lockfile 安装条目版本为 1.20.0', () => {
    const entry = axiosLockEntry()
    expect(entry.version).toBe('1.20.0')
    expect(entry.name === undefined || entry.name === 'axios').toBe(true)
    expect(entry.version).not.toBe('1.13.4')
  })

  it('UT-FE-AXIOS-02: 锁内不残留 axios@1.13.4 安装', () => {
    const hits = axiosEntries(readLock().packages)
    expect(hits.length).toBeGreaterThanOrEqual(1)
    for (const [, pkg] of hits) {
      expect(pkg.version).toBe('1.20.0')
      expect(parseSemver(String(pkg.version))?.major).toBe(1)
      expect(pkg.version).not.toBe('1.13.4')
    }
  })

  it('UT-FE-AXIOS-03: resolved 指向 1.20.0 tarball', () => {
    const entry = axiosLockEntry()
    const resolved = String(entry.resolved || '')
    expect(resolved.endsWith('axios-1.20.0.tgz')).toBe(true)
    expect(resolved.includes('axios-1.13.4.tgz')).toBe(false)
    if (entry.integrity !== undefined) {
      expect(typeof entry.integrity).toBe('string')
      expect(entry.integrity.length).toBeGreaterThan(0)
    }
  })

  it('UT-FE-AXIOS-04: 直接依赖仍为 1.x 且装得下 1.20.0', () => {
    const pkg = JSON.parse(readFileSync(PKG_PATH, 'utf8')) as { dependencies?: { axios?: string } }
    const lockRange = readLock().packages['']?.dependencies?.axios
    const pkgRange = pkg.dependencies?.axios
    expect(typeof pkgRange).toBe('string')
    expect(typeof lockRange).toBe('string')
    expect(rangeMajorIsOne(String(pkgRange))).toBe(true)
    expect(rangeMajorIsOne(String(lockRange))).toBe(true)
    expect(/\^2|>=\s*2/.test(String(pkgRange))).toBe(false)
    expect(/\^2|>=\s*2/.test(String(lockRange))).toBe(false)
    expect(rangeAllows120(String(pkgRange))).toBe(true)
    expect(rangeAllows120(String(lockRange))).toBe(true)
  })

  it('UT-FE-AXIOS-05: 运行时安装副本 version 为 1.20.0', () => {
    expect(existsSync(AXIOS_PKG), '未安装 frontend/node_modules/axios，请先按 lockfile 安装').toBe(true)
    const installed = JSON.parse(readFileSync(AXIOS_PKG, 'utf8')) as { version: string }
    expect(installed.version).toBe('1.20.0')
    expect(resolve(AXIOS_PKG).startsWith(join(FRONTEND_ROOT, 'node_modules/axios'))).toBe(true)
    expect(axiosLockEntry().version).toBe(installed.version)
  })

  it('UT-FE-AXIOS-06: 闭包仅升级前依赖树；不引入树外包名', () => {
    const lock = readLock()
    const axiosPkg = axiosLockEntry()
    const depKeys = Object.keys(axiosPkg.dependencies || {})
    const closure = readClosureNamesFromBacklog()
    const allowed = new Set(['follow-redirects', 'form-data', 'proxy-from-env', ...closure])
    for (const key of depKeys) {
      expect(allowed.has(key), `axios.dependencies 含闭包外键 ${key}`).toBe(true)
    }
    expect(depKeys.includes('follow-redirects')).toBe(true)
    expect(depKeys.includes('form-data')).toBe(true)
    expect(depKeys.includes('proxy-from-env')).toBe(true)
    expect(depKeys.includes('https-proxy-agent')).toBe(false)
    expect(depKeys.includes('agent-base')).toBe(false)
    for (const name of ['follow-redirects', 'form-data', 'proxy-from-env', ...closure]) {
      const hit = Object.keys(lock.packages).some((key) => (
        key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`)
      ))
      expect(hit, `lockfile 缺少闭包条目 ${name}`).toBe(true)
    }
    const outOfTree = Object.keys(lock.packages).filter((key) => (
      key === 'node_modules/https-proxy-agent'
      || key.endsWith('/node_modules/https-proxy-agent')
      || key === 'node_modules/agent-base'
      || key.endsWith('/node_modules/agent-base')
    ))
    expect(outOfTree).toEqual([])
  })

  it('UT-FE-AXIOS-07: 闭包外月报包版本钉死', () => {
    const packages = readLock().packages
    expect(packages['node_modules/shell-quote']?.version).toBe('1.8.3')
    expect(packages['node_modules/dompurify']?.version).toBe('3.3.1')
    expect(packages['node_modules/undici']?.version).toBe('8.10.0')
    expect(packages['node_modules/postcss']?.version).toBe('8.5.6')
    expect(packages['node_modules/brace-expansion']?.version).toBe('2.0.2')
  })

  it('UT-FE-AXIOS-08: request.ts 仍用 axios 实例与拦截器', () => {
    const src = readFileSync(REQUEST_TS, 'utf8')
    expect(/from ['"]axios['"]/.test(src)).toBe(true)
    expect(src.includes('axios.create(')).toBe(true)
    expect(src.includes('interceptors.request.use')).toBe(true)
    expect(src.includes('interceptors.response.use')).toBe(true)
    expect(src.includes('VITE_API_BASE_URL')).toBe(true)
    expect(src.includes("'/api'")).toBe(true)
    expect(src.includes('error?.response?.status === 401')).toBe(true)
  })

  it('UT-FE-AXIOS-09: 不以改 qa.yml / 月扫工作流为 PASS', () => {
    const qa = readFileSync(QA_YML, 'utf8')
    const vuln = readFileSync(VULN_YML, 'utf8')
    expect(qa.includes('./scripts/qa-report.sh')).toBe(true)
    expect(/osv-scanner|依赖漏洞非 0/.test(qa)).toBe(false)
    expect(vuln.includes('docs/vulnerability-report.md')).toBe(true)
  })

  it('UT-FE-AXIOS-10: 不以改业务源码 / 升闭包外包为 PASS', () => {
    const lockAxios = axiosLockEntry()
    expect(lockAxios.version).toBe('1.20.0')
    const requestSrc = readFileSync(REQUEST_TS, 'utf8')
    const authSrc = readFileSync(AI_AUTH_TS, 'utf8')
    expect(/from ['"]axios['"]/.test(requestSrc)).toBe(true)
    expect(/from ['"](got|node-fetch|undici|ky)['"]/.test(authSrc)).toBe(false)
    const depKeys = Object.keys(lockAxios.dependencies || {})
    for (const name of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      expect(depKeys.includes(name)).toBe(false)
    }
    const packages = readLock().packages
    expect(packages['node_modules/shell-quote']?.version).toBe('1.8.3')
    expect(packages['node_modules/undici']?.version).toBe('8.10.0')
    expect(packages['node_modules/postcss']?.version).toBe('8.5.6')
    expect(packages['node_modules/dompurify']?.version).toBe('3.3.1')
    expect(requestSrc.includes('export async function getHeaders')).toBe(true)
    expect(requestSrc.includes('error?.response?.status === 401')).toBe(true)
    // 不改业务源码：request() 仍按升版前返回形态，不得补 Promise<T> 断言或 AxiosResponseResult 注释
    expect(requestSrc.includes('return service(axiosConfig);')).toBe(true)
    expect(requestSrc.includes('}) as Promise<T>;')).toBe(false)
    expect(requestSrc.includes('return service(axiosConfig) as Promise<T>')).toBe(false)
    expect(requestSrc.includes('AxiosResponseResult')).toBe(false)
  })

  it('IT-FE-AXIOS-01: 升版后 axios.create 实例仍可发请求', async () => {
    expect(typeof service).toBe('function')
    expect(service.defaults.timeout).toBe(10000)
    expect(service.defaults.baseURL).toBe('/api')
    let hits = 0
    service.defaults.adapter = async (config) => {
      hits += 1
      return makeOkAdapter()(config)
    }
    await expect(service.get('/user/profile')).resolves.toEqual({ ok: true })
    expect(hits).toBe(1)
  })

  it('IT-FE-AXIOS-02: 请求拦截器在升版后仍改写发出 config', async () => {
    localStorage.removeItem('token')
    let seen: InternalAxiosRequestConfig | undefined
    service.defaults.adapter = async (config) => {
      seen = config
      return makeOkAdapter()(config)
    }
    await service.get('/categories')
    expect(typeof seen?.headers).toBe('object')
    expect(String(seen?.url || '').includes('/categories')).toBe(true)
    const meta = (seen as InternalAxiosRequestConfig & { metadata?: { startedAt?: number } })?.metadata
    expect(Number.isFinite(meta?.startedAt)).toBe(true)
    expect(meta).toBeTruthy()
  })

  it('IT-FE-AXIOS-03: 401 仍走既有清会话回归', async () => {
    localStorage.setItem('token', 'jwt-v2-axios')
    const store = useUserStore()
    store.token = 'jwt-v2-axios'
    service.defaults.adapter = async (config) => Promise.reject({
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
    })
    await expect(service.get('/user/profile')).rejects.toBeTruthy()
    expect(localStorage.getItem('token')).toBeNull()
  })

  it('IT-FE-AXIOS-04: 门禁脚本仍在且本项不靠改工作流使绿', () => {
    // 合入前由日修/CI 实跑 ./scripts/qa-report.sh，退出码须为 0。
    expect(existsSync(QA_REPORT)).toBe(true)
    const parsed = spawnSync('bash', ['-n', QA_REPORT], { encoding: 'utf8' })
    expect(parsed.status).toBe(0)
    expect(readFileSync(QA_YML, 'utf8').includes('./scripts/qa-report.sh')).toBe(true)
  })

  it('SEC-FE-AXIOS-01: 安装版本达到 GHSA-35jp 修补线且钉在 1.20.0', () => {
    const lockVer = String(axiosLockEntry().version)
    const installedVer = (JSON.parse(readFileSync(AXIOS_PKG, 'utf8')) as { version: string }).version
    expect(lockVer).toBe('1.20.0')
    expect(installedVer).toBe('1.20.0')
    for (const version of [lockVer, installedVer]) {
      expect(version).not.toBe('1.13.4')
      expect(compareSemverText(version, '1.16.0')).toBeGreaterThanOrEqual(0)
      expect(parseSemver(version)?.major).toBe(1)
    }
  })

  it('SEC-FE-AXIOS-02: Node HTTP 适配器对 proxy 使用自有属性守卫', () => {
    expect(existsSync(AXIOS_HTTP)).toBe(true)
    const src = readFileSync(AXIOS_HTTP, 'utf8')
    const hasGuard = src.includes('hasOwnProp')
      || src.includes('Object.hasOwn')
      || src.includes('Object.prototype.hasOwnProperty.call')
    expect(hasGuard).toBe(true)
    const readsProxyViaOwn = /own\(\s*['"]proxy['"]\s*\)/.test(src)
      || /hasOwnProp\([^)]*proxy/.test(src)
      || /getSafeProp\([^)]*proxy/.test(src)
    expect(readsProxyViaOwn).toBe(true)
    const onlyBareConfigProxy = /setProxy\(\s*options\s*,\s*config\.proxy/.test(src) && !readsProxyViaOwn
    expect(onlyBareConfigProxy).toBe(false)
  })

  it('SEC-FE-AXIOS-03: 边界：不升闭包外包、不改工作流、不改 401/HMAC 契约', () => {
    const axiosPkg = axiosLockEntry()
    const depKeys = Object.keys(axiosPkg.dependencies || {})
    for (const name of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      expect(depKeys.includes(name)).toBe(false)
    }
    const packages = readLock().packages
    expect(packages['node_modules/shell-quote']?.version).toBe('1.8.3')
    expect(packages['node_modules/dompurify']?.version).toBe('3.3.1')
    expect(packages['node_modules/undici']?.version).toBe('8.10.0')
    expect(packages['node_modules/postcss']?.version).toBe('8.5.6')
    expect(packages['node_modules/brace-expansion']?.version).toBe('2.0.2')
    expect(/osv-scanner|依赖漏洞非 0/.test(readFileSync(QA_YML, 'utf8'))).toBe(false)
    expect(readFileSync(REQUEST_TS, 'utf8').includes('error?.response?.status === 401')).toBe(true)
    const authSrc = readFileSync(AI_AUTH_TS, 'utf8')
    expect(authSrc.includes('X-Signature')).toBe(true)
    expect(authSrc.includes('X-Body-Sha256')).toBe(true)
  })
})
