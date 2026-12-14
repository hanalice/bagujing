/**
 * V2：frontend/package-lock.json 将运行时直接依赖 axios 钉到 1.20.0。
 * 用例 ID 与 docs/test_cases.md §4.15 对齐。
 * 只读锁文件 / 安装副本 / 源码 / 工作流；IT 经 Vite SSR 加载 request.ts 并 stub adapter。
 * 测码内禁止 npm install、禁止联网。
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSemver, rangeAllows } from '../../../scripts/automation/pick-vulnerability-upgrade.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend');
const LOCK_PATH = path.join(FRONTEND_ROOT, 'package-lock.json');
const PKG_PATH = path.join(FRONTEND_ROOT, 'package.json');
const REQUEST_TS = path.join(FRONTEND_ROOT, 'src/utils/request.ts');
const AI_AUTH_TS = path.join(FRONTEND_ROOT, 'src/utils/ai-auth.ts');
const AXIOS_PKG = path.join(FRONTEND_ROOT, 'node_modules/axios/package.json');
const AXIOS_HTTP = path.join(FRONTEND_ROOT, 'node_modules/axios/lib/adapters/http.js');
const QA_YML = path.join(REPO_ROOT, '.github/workflows/qa.yml');
const VULN_YML = path.join(REPO_ROOT, '.github/workflows/vulnerability-report.yml');
const QA_REPORT = path.join(REPO_ROOT, 'scripts/qa-report.sh');

/** 升级前队列登记的闭包名（读 backlog 任务列，避免测码自造集合再自证）。 */
function readClosureNamesFromBacklog() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'docs/backlog.md'), 'utf8');
  const line = text.split('\n').find((row) => row.startsWith('| V2 |'));
  assert.ok(line, 'backlog 须有 V2 任务行');
  const match = /闭包允许跟着动 ([^；]+)/.exec(line);
  assert.ok(match, 'V2 任务列须写明闭包');
  return match[1].split('、').map((name) => name.trim()).filter(Boolean);
}

function readLock() {
  return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
}

function axiosEntries(packages) {
  return Object.entries(packages).filter(([key, pkg]) => (
    key === 'node_modules/axios'
    || key.endsWith('/node_modules/axios')
    || pkg?.name === 'axios'
  ));
}

function rangeMajorIsOne(range) {
  const text = String(range || '');
  if (/(^|[\s|])(\^2(\.|$)|~2(\.|$)|>=\s*2|>\s*=?\s*2)/.test(text)) return false;
  return /(^|[\s|])(\^1(\.|$)|~1(\.|$)|1\.x|1\.\d)/.test(text);
}

function compareSemverText(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  assert.ok(a && b, `无法解析版本 ${left} / ${right}`);
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/** 为 SSR 加载 request.ts 准备 jsdom 全局（localStorage / document）。 */
function installJsdomGlobals() {
  const require = createRequire(path.join(FRONTEND_ROOT, 'package.json'));
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/settings',
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = dom.window.localStorage;
  globalThis.location = dom.window.location;
  return dom;
}

let viteServer;
let requestMod;

async function loadRequestModule() {
  if (requestMod) return requestMod;
  installJsdomGlobals();
  const viteHref = pathToFileURL(path.join(FRONTEND_ROOT, 'node_modules/vite/dist/node/index.js')).href;
  const { createServer } = await import(viteHref);
  viteServer = await createServer({
    root: FRONTEND_ROOT,
    configFile: path.join(FRONTEND_ROOT, 'vite.config.ts'),
    plugins: [{
      name: 'stub-https-proxy-agent',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'https-proxy-agent') return '\0stub-https-proxy-agent';
      },
      load(id) {
        if (id === '\0stub-https-proxy-agent') {
          return 'export default class HttpsProxyAgent { constructor(_opts) {} }';
        }
      },
    }],
    ssr: { noExternal: ['axios'] },
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  requestMod = await viteServer.ssrLoadModule('/src/utils/request.ts');
  return requestMod;
}

describe('V2 frontend axios 1.20.0 锁文件与运行时', () => {
  before(async () => {
    await loadRequestModule();
  });

  after(async () => {
    if (viteServer) await viteServer.close();
  });

  it('UT-FE-AXIOS-01: lockfile 安装条目版本为 1.20.0', () => {
    const lock = readLock();
    const entry = lock.packages['node_modules/axios'];
    assert.ok(entry, '缺失 packages[node_modules/axios]');
    assert.equal(entry.version, '1.20.0');
    assert.ok(entry.name === undefined || entry.name === 'axios');
    assert.notEqual(entry.version, '1.13.4');
  });

  it('UT-FE-AXIOS-02: 锁内不残留 axios@1.13.4 安装', () => {
    const hits = axiosEntries(readLock().packages);
    assert.ok(hits.length >= 1, '至少 1 条 axios 安装');
    for (const [, pkg] of hits) {
      assert.equal(pkg.version, '1.20.0');
      assert.equal(parseSemver(pkg.version)?.major, 1);
      assert.notEqual(pkg.version, '1.13.4');
    }
  });

  it('UT-FE-AXIOS-03: resolved 指向 1.20.0 tarball', () => {
    const entry = readLock().packages['node_modules/axios'];
    assert.ok(entry, '缺失 axios 条目');
    const resolved = String(entry.resolved || '');
    assert.match(resolved, /axios-1\.20\.0\.tgz$/);
    assert.equal(resolved.includes('axios-1.13.4.tgz'), false);
    if (entry.integrity !== undefined) {
      assert.equal(typeof entry.integrity, 'string');
      assert.ok(entry.integrity.length > 0);
    }
  });

  it('UT-FE-AXIOS-04: 直接依赖仍为 1.x 且装得下 1.20.0', () => {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
    const lock = readLock();
    const pkgRange = pkg.dependencies?.axios;
    const lockRange = lock.packages['']?.dependencies?.axios;
    assert.equal(typeof pkgRange, 'string');
    assert.equal(typeof lockRange, 'string');
    assert.equal(rangeMajorIsOne(pkgRange), true, `package.json range=${pkgRange}`);
    assert.equal(rangeMajorIsOne(lockRange), true, `lock range=${lockRange}`);
    assert.equal(/\^2|>=\s*2/.test(pkgRange), false);
    assert.equal(/\^2|>=\s*2/.test(lockRange), false);
    assert.equal(rangeAllows('1.20.0', pkgRange), true);
    assert.equal(rangeAllows('1.20.0', lockRange), true);
  });

  it('UT-FE-AXIOS-05: 运行时安装副本 version 为 1.20.0', () => {
    assert.equal(fs.existsSync(AXIOS_PKG), true, '未安装 frontend/node_modules/axios，请先按 lockfile 安装');
    const installed = JSON.parse(fs.readFileSync(AXIOS_PKG, 'utf8'));
    assert.equal(installed.version, '1.20.0');
    const normalized = path.resolve(AXIOS_PKG);
    assert.equal(normalized.startsWith(path.join(FRONTEND_ROOT, 'node_modules/axios') + path.sep) || path.dirname(normalized) === path.join(FRONTEND_ROOT, 'node_modules/axios'), true);
    assert.equal(readLock().packages['node_modules/axios'].version, installed.version);
  });

  it('UT-FE-AXIOS-06: 闭包仅升级前依赖树；不引入树外包名', () => {
    const lock = readLock();
    const axiosPkg = lock.packages['node_modules/axios'];
    const depKeys = Object.keys(axiosPkg.dependencies || {});
    const closure = readClosureNamesFromBacklog();
    const allowed = new Set(['follow-redirects', 'form-data', 'proxy-from-env', ...closure]);
    for (const key of depKeys) {
      assert.equal(allowed.has(key), true, `axios.dependencies 含闭包外键 ${key}`);
    }
    assert.equal(depKeys.includes('follow-redirects'), true);
    assert.equal(depKeys.includes('form-data'), true);
    assert.equal(depKeys.includes('proxy-from-env'), true);
    assert.equal(depKeys.includes('https-proxy-agent'), false);
    assert.equal(depKeys.includes('agent-base'), false);
    for (const name of ['follow-redirects', 'form-data', 'proxy-from-env', ...closure]) {
      const hit = Object.keys(lock.packages).some((key) => (
        key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`)
      ));
      assert.equal(hit, true, `lockfile 缺少闭包条目 ${name}`);
    }
    const outOfTree = Object.keys(lock.packages).filter((key) => (
      key === 'node_modules/https-proxy-agent'
      || key.endsWith('/node_modules/https-proxy-agent')
      || key === 'node_modules/agent-base'
      || key.endsWith('/node_modules/agent-base')
    ));
    assert.deepEqual(outOfTree, [], 'lockfile 不得新增 https-proxy-agent / agent-base');
  });

  it('UT-FE-AXIOS-07: 闭包外月报包版本钉死', () => {
    const packages = readLock().packages;
    assert.equal(packages['node_modules/shell-quote']?.version, '1.8.3');
    assert.equal(packages['node_modules/dompurify']?.version, '3.3.1');
    assert.equal(packages['node_modules/undici']?.version, '8.10.0');
    assert.equal(packages['node_modules/postcss']?.version, '8.5.6');
    assert.equal(packages['node_modules/brace-expansion']?.version, '2.0.2');
  });

  it('UT-FE-AXIOS-08: request.ts 仍用 axios 实例与拦截器', () => {
    const src = fs.readFileSync(REQUEST_TS, 'utf8');
    assert.equal(/from ['"]axios['"]/.test(src), true);
    assert.equal(src.includes('axios.create('), true);
    assert.equal(src.includes('interceptors.request.use'), true);
    assert.equal(src.includes('interceptors.response.use'), true);
    assert.equal(src.includes('VITE_API_BASE_URL'), true);
    assert.equal(src.includes("'/api'"), true);
    assert.equal(src.includes('error?.response?.status === 401'), true);
  });

  it('UT-FE-AXIOS-09: 不以改 qa.yml / 月扫工作流为 PASS', () => {
    const qa = fs.readFileSync(QA_YML, 'utf8');
    const vuln = fs.readFileSync(VULN_YML, 'utf8');
    assert.equal(qa.includes('./scripts/qa-report.sh'), true);
    assert.equal(/OSV|osv-scanner|依赖漏洞/.test(qa) && /exit 1|失败/.test(qa) && /非 0/.test(qa), false);
    assert.equal(/osv-scanner|依赖漏洞非 0|vulnerability.*fail/i.test(qa), false);
    assert.equal(vuln.includes('docs/vulnerability-report.md'), true);
    assert.equal(/^\s*schedule:/m.test(vuln) || vuln.includes('workflow_dispatch'), true);
  });

  it('UT-FE-AXIOS-10: 不以改业务源码 / 升闭包外包为 PASS', () => {
    const lockAxios = readLock().packages['node_modules/axios'];
    assert.equal(lockAxios.version, '1.20.0');
    const requestSrc = fs.readFileSync(REQUEST_TS, 'utf8');
    const authSrc = fs.readFileSync(AI_AUTH_TS, 'utf8');
    assert.equal(/from ['"]axios['"]/.test(requestSrc), true);
    assert.equal(/from ['"](got|node-fetch|undici|ky)['"]/.test(authSrc), false);
    assert.equal(authSrc.includes("from 'axios'") || authSrc.includes('from "axios"'), false);
    const depKeys = Object.keys(lockAxios.dependencies || {});
    for (const name of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      assert.equal(depKeys.includes(name), false);
    }
    // 闭包外包仍钉在升级前版本，且 axios 依赖键不含这四包；不改写 getHeaders / 401 分支
    const packages = readLock().packages;
    assert.equal(packages['node_modules/shell-quote']?.version, '1.8.3');
    assert.equal(packages['node_modules/undici']?.version, '8.10.0');
    assert.equal(packages['node_modules/postcss']?.version, '8.5.6');
    assert.equal(packages['node_modules/dompurify']?.version, '3.3.1');
    assert.equal(requestSrc.includes('export async function getHeaders'), true);
    assert.equal(requestSrc.includes('error?.response?.status === 401'), true);
    // 不改业务源码：request() 仍按升版前返回形态，不得补 Promise<T> 断言或 AxiosResponseResult 注释
    assert.equal(requestSrc.includes('return service(axiosConfig);'), true);
    assert.equal(requestSrc.includes('}) as Promise<T>;'), false);
    assert.equal(requestSrc.includes('return service(axiosConfig) as Promise<T>'), false);
    assert.equal(requestSrc.includes('AxiosResponseResult'), false);
  });

  it('IT-FE-AXIOS-01: 升版后 axios.create 实例仍可发请求', async () => {
    const service = requestMod.default;
    assert.equal(typeof service, 'function');
    assert.equal(service.defaults.timeout, 10000);
    assert.equal(service.defaults.baseURL, '/api');
    let hits = 0;
    service.defaults.adapter = async (config) => {
      hits += 1;
      return {
        data: { code: 0, data: { ok: true } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };
    const data = await service.get('/user/profile');
    assert.deepEqual(data, { ok: true });
    assert.equal(hits, 1);
  });

  it('IT-FE-AXIOS-02: 请求拦截器在升版后仍改写发出 config', async () => {
    const service = requestMod.default;
    globalThis.localStorage.removeItem('token');
    let seen;
    service.defaults.adapter = async (config) => {
      seen = config;
      return {
        data: { code: 0, data: { ok: true } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };
    await service.get('/categories');
    assert.equal(typeof seen.headers, 'object');
    assert.equal(String(seen.url || '').includes('/categories'), true);
    assert.equal(Number.isFinite(seen.metadata?.startedAt), true);
  });

  it('IT-FE-AXIOS-03: 401 仍走既有清会话回归', async () => {
    const service = requestMod.default;
    globalThis.localStorage.setItem('token', 'jwt-v2-axios');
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
    });
    await assert.rejects(() => service.get('/user/profile'));
    assert.equal(globalThis.localStorage.getItem('token'), null);
  });

  it('IT-FE-AXIOS-04: 门禁脚本仍在且本项不靠改工作流使绿', () => {
    // 合入前由日修/CI 实跑 ./scripts/qa-report.sh，退出码须为 0。
    assert.equal(fs.existsSync(QA_REPORT), true);
    const parsed = spawnSync('bash', ['-n', QA_REPORT], { encoding: 'utf8' });
    assert.equal(parsed.status, 0, parsed.stderr);
    const qa = fs.readFileSync(QA_YML, 'utf8');
    assert.equal(qa.includes('./scripts/qa-report.sh'), true);
  });

  it('SEC-FE-AXIOS-01: 安装版本达到 GHSA-35jp 修补线且钉在 1.20.0', () => {
    const lockVer = readLock().packages['node_modules/axios'].version;
    const installedVer = JSON.parse(fs.readFileSync(AXIOS_PKG, 'utf8')).version;
    assert.equal(lockVer, '1.20.0');
    assert.equal(installedVer, '1.20.0');
    for (const version of [lockVer, installedVer]) {
      assert.equal(version === '1.13.4', false);
      assert.equal(compareSemverText(version, '1.16.0') >= 0, true);
      assert.equal(parseSemver(version)?.major, 1);
    }
  });

  it('SEC-FE-AXIOS-02: Node HTTP 适配器对 proxy 使用自有属性守卫', () => {
    assert.equal(fs.existsSync(AXIOS_HTTP), true, '安装树须含 lib/adapters/http.js');
    const src = fs.readFileSync(AXIOS_HTTP, 'utf8');
    const hasGuard = src.includes('hasOwnProp')
      || src.includes('Object.hasOwn')
      || src.includes('Object.prototype.hasOwnProperty.call');
    assert.equal(hasGuard, true);
    const readsProxyViaOwn = /own\(\s*['"]proxy['"]\s*\)/.test(src)
      || /hasOwnProp\([^)]*proxy/.test(src)
      || /getSafeProp\([^)]*proxy/.test(src);
    assert.equal(readsProxyViaOwn, true);
    const onlyBareConfigProxy = /setProxy\(\s*options\s*,\s*config\.proxy/.test(src)
      && !readsProxyViaOwn;
    assert.equal(onlyBareConfigProxy, false);
  });

  it('SEC-FE-AXIOS-03: 边界：不升闭包外包、不改工作流、不改 401/HMAC 契约', () => {
    const axiosPkg = readLock().packages['node_modules/axios'];
    const depKeys = Object.keys(axiosPkg.dependencies || {});
    for (const name of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      assert.equal(depKeys.includes(name), false);
    }
    const packages = readLock().packages;
    assert.equal(packages['node_modules/shell-quote']?.version, '1.8.3');
    assert.equal(packages['node_modules/dompurify']?.version, '3.3.1');
    assert.equal(packages['node_modules/undici']?.version, '8.10.0');
    assert.equal(packages['node_modules/postcss']?.version, '8.5.6');
    assert.equal(packages['node_modules/brace-expansion']?.version, '2.0.2');
    const qa = fs.readFileSync(QA_YML, 'utf8');
    assert.equal(/osv-scanner|依赖漏洞非 0/.test(qa), false);
    const requestSrc = fs.readFileSync(REQUEST_TS, 'utf8');
    assert.equal(requestSrc.includes('error?.response?.status === 401'), true);
    const authSrc = fs.readFileSync(AI_AUTH_TS, 'utf8');
    assert.equal(authSrc.includes('X-Signature'), true);
    assert.equal(authSrc.includes('X-Body-Sha256'), true);
  });
});
