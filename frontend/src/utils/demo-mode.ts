/**
 * 离线 Demo 模式前端感知工具。
 * 优先读取构建时环境变量 VITE_DEMO_MODE，否则向 /api/health 探测后端 demoMode 状态。
 */
export const DEMO_CREDENTIALS = {
  username: 'demo',
  password: String(import.meta.env?.VITE_DEMO_ACCESS_CODE || ''),
} as const;

/**
 * 探测当前是否处于离线 Demo 模式；网络异常或测试环境未 mock fetch 时静默返回 false。
 */
export async function fetchDemoMode(): Promise<boolean> {
  if (import.meta.env?.VITE_DEMO_MODE === 'true') {
    return true;
  }
  if (typeof fetch !== 'function') {
    return false;
  }
  try {
    const rawBase = String(import.meta.env?.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
    const res = await fetch(`${rawBase}/health`, { cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.demoMode === true;
  } catch {
    return false;
  }
}
