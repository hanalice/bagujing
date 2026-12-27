import type { QueryParams } from '@/interfaces/query';
import axios, { type AxiosRequestConfig } from 'axios';
import { captureApiError, captureApiTiming } from '@/monitoring';
import { buildAiAuthHeaders, ensureAiSessionToken, isAiProtectedPath } from '@/utils/ai-auth';

type RequestMeta = {
  startedAt: number;
  requestId: string;
};

/** X-Page-Title 短上限（对齐输入截断风格，短于 CHAT_INPUT_MAX_CHARS）。 */
export const PAGE_TITLE_HEADER_MAX_CHARS = 200;

/** 测试钩子：覆盖页标题截断上限；传 undefined 恢复默认。 */
let pageTitleHeaderMaxCharsOverride: number | undefined;

export function setPageTitleHeaderMaxCharsForTests(max: number | undefined) {
  pageTitleHeaderMaxCharsOverride = max;
}

export const createRequestId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

/**
 * 读取当前页 path：优先 Vue Router，否则回退 location.pathname。
 */
async function resolvePagePath(): Promise<string> {
  try {
    const mod = await import('@/router');
    const path = mod?.default?.currentRoute?.value?.path;
    if (typeof path === 'string' && path.length > 0) {
      return path;
    }
  } catch {
    // Router 未就绪或不可用时回退
  }
  if (typeof location !== 'undefined' && typeof location.pathname === 'string') {
    return location.pathname;
  }
  return '';
}

/**
 * Fetch/XHR 要求头值为 ByteString（码点 ≤ 255）。
 * 含非 Latin-1 字符时整段 encodeURIComponent，避免 chat fetch 抛错。
 */
function encodePageTitleForHeader(title: string): string {
  for (let i = 0; i < title.length; i++) {
    if (title.charCodeAt(i) > 0xff) {
      return encodeURIComponent(title);
    }
  }
  return title;
}

/**
 * 读取 document.title，按短上限截断后再做成可进 HTTP 头的值，供 X-Page-Title。
 */
function resolvePageTitle(): string {
  const raw = typeof document !== 'undefined' ? String(document.title ?? '') : '';
  const max = pageTitleHeaderMaxCharsOverride ?? PAGE_TITLE_HEADER_MAX_CHARS;
  const truncated = raw.length <= max ? raw : raw.slice(0, max);
  return encodePageTitleForHeader(truncated);
}

/**
 * 组装统一鉴权与追踪头；受保护 AI 路径无论是否已登录都注入 HMAC 六头，
 * 并附带页上下文头 X-Page-Path / X-Page-Title（对齐 S19 审计，不参与 HMAC）。
 */
export async function getHeaders(method: string, url: string, data?: any) {
  const requestId = createRequestId();
  const headers: Record<string, string> = {
    'x-request-id': requestId,
  };

  const userToken = localStorage.getItem('token');
  const isAiPath = isAiProtectedPath(url);

  if (userToken) {
    headers['Authorization'] = `Bearer ${userToken}`;
  }

  if (isAiPath) {
    // 与实际发出的 JSON 字符串一致：调用方（axios / AiAssistant）对同一对象序列化
    const bodyText = JSON.stringify(data ?? {});
    const aiHeaders = await buildAiAuthHeaders(method, url, bodyText);
    Object.assign(headers, aiHeaders);

    // 已有用户 Bearer 时保留，禁止用 /api/auth/token 换票覆盖
    if (!userToken) {
      const sessionToken = await ensureAiSessionToken();
      if (sessionToken) {
        headers['Authorization'] = `Bearer ${sessionToken}`;
      }
    }

    // 页头不进入 HMAC 基串；非 AI 路径不强制附带
    headers['X-Page-Path'] = await resolvePagePath();
    headers['X-Page-Title'] = resolvePageTitle();
  }
  return headers;
}

const getMeta = (config?: AxiosRequestConfig) => {
  const meta = (config as AxiosRequestConfig & { metadata?: RequestMeta })?.metadata;
  return meta;
};

// 简单的内存缓存
const cacheMap = new Map<string, { data: unknown; expire: number }>();

/**
 * 清除所有 API 缓存
 */
export function clearCache() {
  cacheMap.clear();
}

// 创建 axios 实例
const service = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api', // 使用环境变量
  timeout: 10000, // 请求超时时间
});

// 请求拦截器
service.interceptors.request.use(
  async (config) => {
    const method = String(config.method || 'GET').toUpperCase();
    const url = String(config.url || '');
    
    const headers = await getHeaders(method, url, config.data);
    
    config.headers = config.headers || {};
    Object.assign(config.headers, headers);

    (config as AxiosRequestConfig & { metadata?: RequestMeta }).metadata = {
      startedAt: Date.now(),
      requestId: headers['x-request-id'] || '',
    };

    return config;
  },
  (error) => {
    captureApiError(error, {
      message: 'request_interceptor_error',
    });
    return Promise.reject(error);
  }
);

// 响应拦截器
service.interceptors.response.use(
  (response) => {
    const meta = getMeta(response.config);
    const durationMs = meta ? Date.now() - meta.startedAt : undefined;
    captureApiTiming({
      url: response.config.url,
      method: response.config.method,
      status: response.status,
      durationMs,
      requestId: meta?.requestId,
      ok: true,
    });

    const res = response.data;

    if (res.code !== 0) {
      const businessError = new Error(res.message || 'Error');
      captureApiError(businessError, {
        url: response.config.url,
        method: response.config.method,
        status: response.status,
        durationMs,
        requestId: meta?.requestId,
        ok: false,
        message: 'business_error',
      });
      return Promise.reject(businessError);
    }

    return res?.data;
  },
  async (error) => {
    const config = error?.config as AxiosRequestConfig | undefined;
    const meta = getMeta(config);
    const durationMs = meta ? Date.now() - meta.startedAt : undefined;
    captureApiError(error, {
      url: config?.url,
      method: config?.method,
      status: error?.response?.status,
      durationMs,
      requestId: meta?.requestId,
      ok: false,
      message: 'http_error',
    });

    // HTTP 401 或凭证失效 403（后端对无效/过期 JWT 返回 403 Invalid or expired token）：
    // 清本地会话与 GET 缓存，必要时导航到登录页；权限不足 403 不退出（动态 import 避免与 user store 静态环依）
    const isInvalidToken403 = error?.response?.status === 403 && error?.response?.data?.message === 'Invalid or expired token'
    if (error?.response?.status === 401 || isInvalidToken403) {
      localStorage.removeItem('token');
      localStorage.removeItem('user_profile');
      clearCache();

      try {
        const { useUserStore } = await import('@/stores/user');
        const userStore = useUserStore();
        userStore.token = null;
        userStore.profile = null;
      } catch {
        // Pinia 未就绪时至少已清 localStorage 与缓存
      }

      try {
        const { default: router } = await import('@/router');
        const path = String(router.currentRoute?.value?.path || '');
        if (path !== '/login' && path !== '/register') {
          await router.push('/login');
        }
      } catch {
        // Router 未就绪时跳过导航
      }
    }

    return Promise.reject(error);
  }
);

/**
 * 封装带缓存的请求函数
 * @param config Axios配置，增加 cache 字段 (boolean 或 number，单位毫秒)
 */
export function request<T = unknown>(config: AxiosRequestConfig & { cache?: boolean | number }): Promise<T> {
  const { cache = true, ...axiosConfig } = config;

  // 仅对 GET 请求且开启缓存时生效
  if (cache && (!axiosConfig.method || axiosConfig.method.toLowerCase() === 'get')) {
    // 生成缓存 Key: User + URL + Params
    const profileStr = localStorage.getItem('user_profile');
    let username = 'guest';
    if (profileStr) {
      try {
        const profile = JSON.parse(profileStr);
        username = profile.username || 'guest';
      } catch (e) {
        // ignore
      }
    }
    const key = `${username}:${axiosConfig.url}?${JSON.stringify(axiosConfig.params)}`;
    const cachedItem = cacheMap.get(key);

    const now = Date.now();

    // 命中缓存且未过期
    if (cachedItem && cachedItem.expire > now) {
      return Promise.resolve(cachedItem.data as T);
    }

    // 发起请求并写入缓存
    return service(axiosConfig).then((res) => {
      const ttl = typeof cache === 'number' ? cache : 5 * 60 * 1000; // 默认 5 分钟
      cacheMap.set(key, { data: res, expire: now + ttl });
      return res as T;
    });
  }

  return service(axiosConfig);
}

/**
 * 便捷方法：GET 请求（支持缓存）
 */
export function get<T = unknown>(url: string, params?: QueryParams, options?: { cache?: boolean | number; headers?: Record<string, string>; timeout?: number }): Promise<T> {
  return request<T>({ url, method: 'GET', params, cache: options?.cache, headers: options?.headers, timeout: options?.timeout });
}

/**
 * 便捷方法：POST 请求
 */
export function post<T = unknown>(url: string, data?: unknown, options?: { headers?: Record<string, string>; timeout?: number }): Promise<T> {
  return request<T>({ url, method: 'POST', data, headers: options?.headers, timeout: options?.timeout, cache: false });
}

/**
 * 便捷方法：DELETE 请求
 */
export function del<T = unknown>(url: string, params?: Record<string, unknown>, options?: { headers?: Record<string, string>; timeout?: number }): Promise<T> {
  return request<T>({ url, method: 'DELETE', params, headers: options?.headers, timeout: options?.timeout, cache: false });
}

/**
 * 便捷方法：UPDATE 请求（使用 PUT）
 */
export function update<T = unknown>(url: string, data?: unknown, options?: { headers?: Record<string, string>; timeout?: number }): Promise<T> {
  return request<T>({ url, method: 'PUT', data, headers: options?.headers, timeout: options?.timeout, cache: false });
}

export default service;
