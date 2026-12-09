import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { DEMO_CREDENTIALS, fetchDemoMode } from './demo-mode';
import { useUserStore } from '@/stores/user';
import LoginView from '@/views/LoginView.vue';

const routerPush = vi.fn();

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
  RouterLink: {
    name: 'RouterLink',
    props: ['to'],
    template: '<a :href="String(to)"><slot /></a>',
  },
}));

describe('DEMO_MODE 前端感知与登录一键体验', () => {
  let app: App | null = null;
  let host: HTMLElement | null = null;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    routerPush.mockReset();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    if (app) {
      app.unmount();
      app = null;
    }
    if (host) {
      host.remove();
      host = null;
    }
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it('fetchDemoMode 在 /api/health 返回 demoMode=true 时返回 true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, service: 'devask-api', demoMode: true }),
    }) as unknown as typeof fetch;

    expect(await fetchDemoMode()).toBe(true);
  });

  it('fetchDemoMode 在 demoMode=false 或网络异常时返回 false', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, demoMode: false }),
    }) as unknown as typeof fetch;
    expect(await fetchDemoMode()).toBe(false);

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    expect(await fetchDemoMode()).toBe(false);
  });

  it('LoginView 在 Demo 模式下显示提示并支持一键填入体验账号登录', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, demoMode: true }),
    }) as unknown as typeof fetch;

    host = document.createElement('div');
    document.body.appendChild(host);
    const pinia = createPinia();
    app = createApp(LoginView);
    app.use(pinia);
    app.component('RouterLink', {
      props: ['to'],
      template: '<a :href="String(to)"><slot /></a>',
    });
    app.mount(host);

    const userStore = useUserStore(pinia);
    const loginMock = vi.fn().mockResolvedValue(true);
    userStore.login = loginMock as typeof userStore.login;

    // 等待 onMounted 内异步 fetchDemoMode 完成
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();

    const banner = host.querySelector('[data-testid="demo-mode-banner"]');
    expect(banner).toBeTruthy();
    expect(banner?.textContent).toContain('离线 Demo 模式（Mock AI 响应）');

    const btn = host.querySelector('[data-testid="demo-quick-login-btn"]') as HTMLButtonElement | null;
    expect(btn).toBeTruthy();
    btn!.click();
    await nextTick();
    await Promise.resolve();

    expect(loginMock).toHaveBeenCalledTimes(1);
    expect(loginMock).toHaveBeenCalledWith(DEMO_CREDENTIALS.username, DEMO_CREDENTIALS.password);
  });
});
