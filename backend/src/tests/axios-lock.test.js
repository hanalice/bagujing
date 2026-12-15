/**
 * V2：前端 axios 锁文件升至 1.20.0。
 * 用例 ID 与 docs/test_cases.md §4.15 对齐。只读 lockfile / 安装副本 / 源码，不联网、不跑 npm install。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend');
const LOCK_PATH = path.join(FRONTEND_ROOT, 'package-lock.json');
const PKG_PATH = path.join(FRONTEND_ROOT, 'package.json');
const AXIOS_PKG_PATH = path.join(FRONTEND_ROOT, 'node_modules/axios/package.json');
const AXIOS_HTTP_ADAPTER = path.join(FRONTEND_ROOT, 'node_modules/axios/lib/adapters/http.js');
const REQUEST_TS = path.join(FRONTEND_ROOT, 'src/utils/request.ts');
const AI_AUTH_TS = path.join(FRONTEND_ROOT, 'src/utils/ai-auth.ts');
const QA_YML = path.join(REPO_ROOT, '.github/workflows/qa.yml');
const VULN_YML = path.join(REPO_ROOT, '.github/workflows/vulnerability-report.yml');
const QA_REPORT_SH = path.join(REPO_ROOT, 'scripts/qa-report.sh');
const THIS_FILE = fileURLToPath(import.meta.url);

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
];

/** 读取前端 lockfile 的 packages 映射。 */
function readLockPackages() {
  const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  assert.equal(typeof lock.packages, 'object');
  return lock.packages;
}

/** 解析 semver 三段数字，非法则抛错。 */
function parseSemver(version) {
  const matched = String(version).trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  assert.ok(matched, `无法解析版本: ${version}`);
  return {
    major: Number(matched[1]),
    minor: Number(matched[2]),
    patch: Number(matched[3]),
  };
}

/** 比较 a 是否不小于 b。 */
function semverGte(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (left.major !== right.major) return left.major > right.major;
  if (left.minor !== right.minor) return left.minor > right.minor;
  return left.patch >= right.patch;
}

/**
 * 判断 1.20.0 是否落在 1.x range 内：主版本必须为 1，下限 <= 1.20.0，上限不跨 2.0.0。
 */
function rangeFitsAxios1200(range) {
  const raw = String(range || '').trim();
  assert.ok(raw.length > 0, 'axios range 不能为空');
  assert.equal(/^(\^2|~2|>=\s*2\b|2(\.|$))/.test(raw), false, `禁止跨主版本: ${raw}`);
  assert.match(raw, /^(\^1\.|~1\.|1\.x|1$|1\.|>=\s*1)/, `主版本约束须为 1: ${raw}`);

  const lowerMatch = raw.match(/(\d+)\.(\d+)\.(\d+)/);
  if (lowerMatch) {
    const lower = `${lowerMatch[1]}.${lowerMatch[2]}.${lowerMatch[3]}`;
    assert.equal(parseSemver(lower).major, 1, `下限主版本须为 1: ${raw}`);
    assert.equal(semverGte('1.20.0', lower), true, `下限须 <= 1.20.0: ${raw}`);
  }

  if (raw.startsWith('^1')) return true;
  if (raw.startsWith('~1')) {
    const minor = parseSemver(raw.replace(/^~/, '')).minor;
    return minor === 20;
  }
  if (raw === '1.x' || raw === '1' || raw.startsWith('1.')) return true;
  return true;
}

/** lockfile 中是否存在指定包名的安装条目。 */
function lockHasPackage(packages, name) {
  return Object.keys(packages).some(
    (key) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`),
  );
}

describe('V2 frontend axios lockfile 1.20.0', () => {
  it('UT-FE-AXIOS-01: lockfile 安装条目版本为 1.20.0', () => {
    const packages = readLockPackages();
    const axiosPkg = packages['node_modules/axios'];
    assert.ok(axiosPkg, '缺失 packages[node_modules/axios]');
    assert.equal(axiosPkg.version, '1.20.0');
    assert.ok(axiosPkg.name === undefined || axiosPkg.name === 'axios');
    assert.notEqual(axiosPkg.version, '1.13.4');
  });

  it('UT-FE-AXIOS-02: 锁内不残留 axios@1.13.4 安装', () => {
    const packages = readLockPackages();
    const hits = [];
    for (const [key, pkg] of Object.entries(packages)) {
      if (key === 'node_modules/axios' || key.endsWith('/node_modules/axios') || pkg?.name === 'axios') {
        hits.push(pkg);
      }
    }
    assert.ok(hits.length >= 1, '至少 1 条 axios 安装');
    for (const pkg of hits) {
      assert.equal(pkg.version, '1.20.0');
      assert.equal(parseSemver(pkg.version).major, 1);
      assert.notEqual(pkg.version, '1.13.4');
    }
  });

  it('UT-FE-AXIOS-03: resolved 指向 1.20.0 tarball', () => {
    const axiosPkg = readLockPackages()['node_modules/axios'];
    assert.ok(axiosPkg, '缺失 packages[node_modules/axios]');
    assert.match(String(axiosPkg.resolved || ''), /axios-1\.20\.0\.tgz$/);
    assert.equal(String(axiosPkg.resolved || '').includes('axios-1.13.4.tgz'), false);
    if (axiosPkg.integrity !== undefined) {
      assert.equal(typeof axiosPkg.integrity, 'string');
      assert.ok(axiosPkg.integrity.length > 0);
    }
  });

  it('UT-FE-AXIOS-04: 直接依赖仍为 1.x 且装得下 1.20.0', () => {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
    const packages = readLockPackages();
    const pkgRange = pkg?.dependencies?.axios;
    const lockRange = packages['']?.dependencies?.axios;
    assert.equal(typeof pkgRange, 'string');
    assert.equal(typeof lockRange, 'string');
    assert.equal(rangeFitsAxios1200(pkgRange), true);
    assert.equal(rangeFitsAxios1200(lockRange), true);
  });

  it('UT-FE-AXIOS-05: 运行时安装副本 version 为 1.20.0', () => {
    assert.equal(
      fs.existsSync(AXIOS_PKG_PATH),
      true,
      'frontend/node_modules/axios/package.json 不可读，请先按 lockfile 安装；测码不得改 lock',
    );
    const installed = JSON.parse(fs.readFileSync(AXIOS_PKG_PATH, 'utf8'));
    assert.equal(installed.version, '1.20.0');
    const normalized = path.normalize(AXIOS_PKG_PATH);
    assert.ok(normalized.includes(`${path.sep}frontend${path.sep}node_modules${path.sep}axios${path.sep}`));
    assert.equal(readLockPackages()['node_modules/axios'].version, installed.version);
  });

  it('UT-FE-AXIOS-06: 闭包仅升级前依赖树；不引入树外包名', () => {
    const packages = readLockPackages();
    const axiosPkg = packages['node_modules/axios'];
    assert.ok(axiosPkg, '缺失 packages[node_modules/axios]');
    const depKeys = Object.keys(axiosPkg.dependencies || {});
    const allowed = new Set([
      'follow-redirects',
      'form-data',
      'proxy-from-env',
      ...CLOSURE_NAMES,
    ]);
    for (const key of depKeys) {
      assert.equal(allowed.has(key), true, `axios.dependencies 出现闭包外键: ${key}`);
    }
    assert.ok(depKeys.includes('follow-redirects'));
    assert.ok(depKeys.includes('form-data'));
    assert.ok(depKeys.includes('proxy-from-env'));
    for (const name of CLOSURE_NAMES) {
      assert.equal(lockHasPackage(packages, name), true, `闭包内 ${name} 须仍有 lockfile 条目`);
    }
    assert.equal(lockHasPackage(packages, 'https-proxy-agent'), false);
    assert.equal(lockHasPackage(packages, 'agent-base'), false);
  });

  it('UT-FE-AXIOS-07: 闭包外月报包版本钉死', () => {
    const packages = readLockPackages();
    assert.equal(packages['node_modules/shell-quote']?.version, '1.8.3');
    assert.equal(packages['node_modules/dompurify']?.version, '3.3.1');
    assert.equal(packages['node_modules/undici']?.version, '8.10.0');
    assert.equal(packages['node_modules/postcss']?.version, '8.5.6');
    assert.equal(packages['node_modules/brace-expansion']?.version, '2.0.2');
  });

  it('UT-FE-AXIOS-08: request.ts 仍用 axios 实例与拦截器', () => {
    const src = fs.readFileSync(REQUEST_TS, 'utf8');
    assert.match(src, /from ['"]axios['"]/);
    assert.match(src, /axios\.create\(/);
    assert.match(src, /interceptors\.request\.use/);
    assert.match(src, /interceptors\.response\.use/);
    assert.match(src, /VITE_API_BASE_URL/);
    assert.match(src, /['"]\/api['"]/);
    assert.match(src, /error\?\.response\?\.status === 401/);
  });

  it('UT-FE-AXIOS-09: 不以改 qa.yml / 月扫工作流为 PASS', () => {
    const qa = fs.readFileSync(QA_YML, 'utf8');
    const vuln = fs.readFileSync(VULN_YML, 'utf8');
    assert.match(qa, /\.\/scripts\/qa-report\.sh/);
    assert.equal(/osv-scanner|dependency.?vulnerabilit/i.test(qa), false);
    assert.match(vuln, /docs\/vulnerability-report\.md/);
    assert.match(vuln, /osv-scanner/);
  });

  it('UT-FE-AXIOS-10: 不以改业务源码 / 升闭包外包为 PASS', () => {
    const packages = readLockPackages();
    assert.equal(packages['node_modules/axios']?.version, '1.20.0');
    const requestSrc = fs.readFileSync(REQUEST_TS, 'utf8');
    const aiAuthSrc = fs.readFileSync(AI_AUTH_TS, 'utf8');
    const testSrc = fs.readFileSync(THIS_FILE, 'utf8');
    assert.match(requestSrc, /from ['"]axios['"]/);
    assert.equal(/from ['"]axios['"]/.test(aiAuthSrc), false);
    assert.equal(/from ['"]undici['"]/.test(aiAuthSrc), false);
    assert.equal(/from ['"]node-fetch['"]/.test(aiAuthSrc), false);
    assert.match(aiAuthSrc, /\bfetch\s*\(/);
    const depKeys = Object.keys(packages['node_modules/axios'].dependencies || {});
    for (const banned of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      assert.equal(depKeys.includes(banned), false);
    }
    assert.equal(/shell-quote['"]?\s*[:=]\s*['"]1\.8\.4['"]/.test(testSrc), false);
    assert.equal(/undici['"]?\s*[:=]\s*['"]8\.12\.2['"]/.test(testSrc), false);
    assert.equal(/postcss['"]?\s*[:=]\s*['"]8\.5\.12['"]/.test(testSrc), false);
    assert.equal(/dompurify['"]?\s*[:=]\s*['"]3\.3\.2['"]/.test(testSrc), false);
    assert.equal(/\bwriteFileSync\b|\bwriteFile\b/.test(testSrc), false);
    assert.match(requestSrc, /export async function getHeaders/);
    assert.match(requestSrc, /localStorage\.removeItem\('token'\)/);
  });

  it('IT-FE-AXIOS-04: 门禁脚本仍在且本项不靠改工作流使绿', () => {
    assert.equal(fs.existsSync(QA_REPORT_SH), true);
    fs.accessSync(QA_REPORT_SH, fs.constants.R_OK);
    const qa = fs.readFileSync(QA_YML, 'utf8');
    assert.match(qa, /\.\/scripts\/qa-report\.sh/);
    assert.equal(/qa-report\.sh/.test(qa) && /continue-on-error:\s*true/.test(qa), false);
    // 合入前由日修/CI 实跑 ./scripts/qa-report.sh，退出码须为 0
  });

  it('SEC-FE-AXIOS-01: 安装版本达到 GHSA-35jp 修补线且钉在 1.20.0', () => {
    const lockVersion = readLockPackages()['node_modules/axios']?.version;
    const installedVersion = JSON.parse(fs.readFileSync(AXIOS_PKG_PATH, 'utf8')).version;
    for (const version of [lockVersion, installedVersion]) {
      assert.equal(version, '1.20.0');
      assert.equal(semverGte(version, '1.16.0'), true);
      assert.equal(parseSemver(version).major, 1);
      assert.notEqual(version, '1.13.4');
    }
  });

  it('SEC-FE-AXIOS-02: Node HTTP 适配器对 proxy 使用自有属性守卫', () => {
    assert.equal(fs.existsSync(AXIOS_HTTP_ADAPTER), true);
    const src = fs.readFileSync(AXIOS_HTTP_ADAPTER, 'utf8');
    const hasOwnGuard =
      src.includes('hasOwnProp') ||
      src.includes('Object.hasOwn') ||
      src.includes('Object.prototype.hasOwnProperty.call') ||
      src.includes('getSafeProp');
    assert.equal(hasOwnGuard, true);
    assert.match(src, /own\(['"]proxy['"]\)|getSafeProp\([^)]*['"]proxy['"]\)|hasOwnProp\([^)]*['"]proxy['"]\)/);
    const nakedOnly = /config\.proxy/.test(src) && !/own\(['"]proxy['"]\)/.test(src) && !src.includes('hasOwnProp');
    assert.equal(nakedOnly, false);
  });

  it('SEC-FE-AXIOS-03: 边界：不升闭包外包、不改工作流、不改 401/HMAC 契约', () => {
    const packages = readLockPackages();
    const depKeys = Object.keys(packages['node_modules/axios']?.dependencies || {});
    for (const banned of ['shell-quote', 'undici', 'postcss', 'dompurify']) {
      assert.equal(depKeys.includes(banned), false);
    }
    assert.equal(packages['node_modules/shell-quote']?.version, '1.8.3');
    assert.equal(packages['node_modules/dompurify']?.version, '3.3.1');
    assert.equal(packages['node_modules/undici']?.version, '8.10.0');
    assert.equal(packages['node_modules/postcss']?.version, '8.5.6');
    assert.equal(packages['node_modules/brace-expansion']?.version, '2.0.2');
    const qa = fs.readFileSync(QA_YML, 'utf8');
    assert.equal(/osv-scanner|dependency.?vulnerabilit/i.test(qa), false);
    const requestSrc = fs.readFileSync(REQUEST_TS, 'utf8');
    assert.match(requestSrc, /error\?\.response\?\.status === 401/);
    const hmacSrc = fs.readFileSync(AI_AUTH_TS, 'utf8');
    assert.match(hmacSrc, /X-Client-Id|x-client-id/i);
    assert.match(hmacSrc, /X-Signature|signature/i);
  });
});
