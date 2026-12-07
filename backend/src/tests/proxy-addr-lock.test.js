/**
 * V1：锁死 backend/package-lock.json 的 proxy-addr@2.0.8 与闭包边界。
 * 只读锁文件 / package.json / workflow，禁止在测码内 npm install 或联网。
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rangeAllows } from '../../../scripts/automation/pick-vulnerability-upgrade.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const BACKEND_ROOT = path.join(REPO_ROOT, 'backend');
const LOCK_PATH = path.join(BACKEND_ROOT, 'package-lock.json');
const PKG_PATH = path.join(BACKEND_ROOT, 'package.json');
const QA_WORKFLOW = path.join(REPO_ROOT, '.github/workflows/qa.yml');
const VULN_WORKFLOW = path.join(REPO_ROOT, '.github/workflows/vulnerability-report.yml');

/**
 * 判断 version 是否满足「主版本 2 且 >= 2.0.8」。
 * @param {string} version
 * @returns {boolean}
 */
function isProxyAddrAcceptable(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ''));
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (major !== 2) return false;
  return minor > 0 || patch >= 8;
}

/**
 * 收集 lockfile packages 中所有 proxy-addr 安装条目。
 * @param {Record<string, object>} packages
 * @returns {Array<{ key: string, pkg: object }>}
 */
function collectProxyAddrEntries(packages) {
  const out = [];
  for (const [key, pkg] of Object.entries(packages || {})) {
    if (!pkg || typeof pkg !== 'object') continue;
    if (
      key === 'node_modules/proxy-addr'
      || key.endsWith('/node_modules/proxy-addr')
      || pkg.name === 'proxy-addr'
    ) {
      out.push({ key, pkg });
    }
  }
  return out;
}

describe('V1 proxy-addr lockfile 契约', () => {
  const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  const packages = lock.packages || {};

  it('UT-PROXY-ADDR-01: lockfile 安装条目版本为 2.0.8', () => {
    const entry = packages['node_modules/proxy-addr'];
    assert.ok(entry, '缺少 packages[node_modules/proxy-addr]');
    assert.equal(entry.version, '2.0.8');
    assert.ok(entry.name === undefined || entry.name === 'proxy-addr');
    assert.notEqual(entry.version, '2.0.7');
  });

  it('UT-PROXY-ADDR-02: 锁内不残留其它 proxy-addr@2.0.7 安装', () => {
    const hits = collectProxyAddrEntries(packages);
    assert.ok(hits.length >= 1, '至少应有一条 proxy-addr 安装条目');
    let hasExact208 = false;
    for (const { pkg } of hits) {
      assert.notEqual(pkg.version, '2.0.7');
      assert.ok(
        isProxyAddrAcceptable(pkg.version),
        `proxy-addr 版本须 >=2.0.8 且主版本为 2，实际=${pkg.version}`,
      );
      if (pkg.version === '2.0.8') hasExact208 = true;
    }
    assert.equal(hasExact208, true);
  });

  it('UT-PROXY-ADDR-03: resolved 指向 2.0.8 tarball', () => {
    const entry = packages['node_modules/proxy-addr'];
    assert.ok(entry, '缺少 packages[node_modules/proxy-addr]');
    const resolved = String(entry.resolved || '');
    assert.match(resolved, /proxy-addr-2\.0\.8\.tgz/);
    assert.doesNotMatch(resolved, /proxy-addr-2\.0\.7\.tgz/);
    if (entry.integrity !== undefined) {
      assert.equal(typeof entry.integrity, 'string');
      assert.ok(entry.integrity.length > 0);
    }
  });

  it('UT-PROXY-ADDR-04: 父级 express 仍依赖 proxy-addr 且 range 装得下 2.0.8', () => {
    const expressPkg = packages['node_modules/express'];
    assert.ok(expressPkg, '缺少 packages[node_modules/express]');
    const range = expressPkg.dependencies?.['proxy-addr'];
    assert.equal(typeof range, 'string');
    assert.ok(range.length > 0);
    assert.equal(rangeAllows('2.0.8', range), true);
  });

  it('UT-PROXY-ADDR-05: 运行时安装副本 version 为 2.0.8', () => {
    let pkgPath;
    try {
      pkgPath = require.resolve('proxy-addr/package.json');
    } catch (err) {
      assert.fail(`proxy-addr 未安装，请先按 lockfile 安装：${err.message}`);
    }
    const installed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(installed.version, '2.0.8');
    const normalized = pkgPath.split(path.sep).join('/');
    assert.match(normalized, /\/node_modules\/proxy-addr\//);
    assert.ok(normalized.includes('/backend/node_modules/proxy-addr/'));
  });

  it('UT-PROXY-ADDR-06: 闭包子依赖键仅 forwarded / ipaddr.js', () => {
    const entry = packages['node_modules/proxy-addr'];
    assert.ok(entry, '缺少 packages[node_modules/proxy-addr]');
    const deps = entry.dependencies || {};
    const keys = Object.keys(deps).sort();
    assert.deepEqual(keys, ['forwarded', 'ipaddr.js']);
    assert.ok(
      packages['node_modules/forwarded']
        || Object.keys(packages).some((k) => k.endsWith('/node_modules/forwarded')),
    );
    assert.ok(
      packages['node_modules/ipaddr.js']
        || Object.keys(packages).some((k) => k.endsWith('/node_modules/ipaddr.js')),
    );
  });

  it('UT-PROXY-ADDR-07: 直接依赖若存在则同主版本且装得下 2.0.8', () => {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
    const declared = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.optionalDependencies,
    };
    const range = declared['proxy-addr'];
    if (range === undefined) {
      assert.ok(!Object.prototype.hasOwnProperty.call(declared, 'proxy-addr'));
      return;
    }
    assert.equal(rangeAllows('2.0.8', range), true);
    assert.equal(rangeAllows('3.0.0', range), false);
  });

  it('UT-PROXY-ADDR-08: 不以改 qa.yml / 月扫工作流为 PASS', () => {
    assert.equal(fs.existsSync(QA_WORKFLOW), true);
    assert.equal(fs.existsSync(VULN_WORKFLOW), true);
    // 本表只读对照 workflow 存在；PASS 不依赖改写 on/jobs，也不以删月报为条件。
    const qaText = fs.readFileSync(QA_WORKFLOW, 'utf8');
    const vulnText = fs.readFileSync(VULN_WORKFLOW, 'utf8');
    assert.ok(qaText.length > 0);
    assert.ok(vulnText.length > 0);
    assert.equal(path.basename(import.meta.url), 'proxy-addr-lock.test.js');
  });

  it('UT-PROXY-ADDR-09: 不以改业务源码 / 升闭包外包为 PASS', () => {
    const entry = packages['node_modules/proxy-addr'];
    assert.ok(entry, '缺少 packages[node_modules/proxy-addr]');
    // PASS 锚点：仅锁/安装树版本，不依赖改业务 handler。
    assert.equal(entry.version, '2.0.8');

    const serverPath = path.join(REPO_ROOT, 'backend/src/server-express.js');
    const guardPath = path.join(REPO_ROOT, 'backend/src/security/ai-guard.js');
    const serverSrc = fs.readFileSync(serverPath, 'utf8');
    const guardSrc = fs.readFileSync(guardPath, 'utf8');
    const unitSrc = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');

    // 业务源码不在本项必改集合：不得为本项直接引用 proxy-addr。
    assert.doesNotMatch(serverSrc, /['"]proxy-addr['"]/);
    assert.doesNotMatch(guardSrc, /['"]proxy-addr['"]/);
    // 本单元测不得靠 import/require 业务 handler 才能变绿。
    assert.doesNotMatch(unitSrc, /from\s+['"]\.\.\/server-express\.js['"]/);
    assert.doesNotMatch(unitSrc, /from\s+['"]\.\.\/security\/ai-guard\.js['"]/);
    assert.doesNotMatch(unitSrc, /require\(\s*['"]\.\.\/server-express/);
    assert.doesNotMatch(unitSrc, /require\(\s*['"]\.\.\/security\/ai-guard/);

    // 闭包外包不得成为本项升级 PASS 条件。
    const depKeys = Object.keys(entry.dependencies || {});
    for (const outsider of ['axios', 'tar', 'body-parser']) {
      assert.equal(
        depKeys.includes(outsider),
        false,
        `${outsider} 不得出现在 proxy-addr 闭包 dependencies 中`,
      );
    }
    assert.doesNotMatch(
      unitSrc,
      /packages\[[^\]]*(?:axios|tar|body-parser)[^\]]*\]\.version\s*===/,
    );
  });
});
