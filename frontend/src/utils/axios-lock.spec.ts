/**
 * axios 升版后请求客户端仍能发请求、401 仍清会话。
 * 锁文件版本钉死在 tests/ops/axios-lock.test.js，不在本文件。
 */
import { readFileSync } from 'node:fs'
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
const REQUEST_TS = join(FRONTEND_ROOT, 'src/utils/request.ts')

/** 成功响应，给 stub adapter 复用。 */
const makeOkAdapter = (): AxiosAdapter => {
  return async (config: InternalAxiosRequestConfig) => ({
    data: { code: 0, data: { ok: true } },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
}

describe('axios 客户端在升版后的请求与 401', () => {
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
})
