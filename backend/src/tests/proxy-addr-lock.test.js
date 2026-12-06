/**
 * V1：backend/package-lock.json 将传递依赖 proxy-addr 钉到 2.0.8。
 * 用例 ID 与 docs/test_cases.md §2.66 对齐。
 * 必读路径：backend/package-lock.json；可选 backend/package.json。
 * 不读 frontend lock 作为必变集合；不改 qa.yml / vulnerability-report.yml 为绿。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rangeAllows } from '../../../scripts/automation/pick-vulnerability-upgrade.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');
const LOCK_PATH = path.join(BACKEND_ROOT, 'package-lock.json');
const PKG_PATH = path.join(BACKEND_ROOT, 'package.json');
const FRONTEND_LOCK = path.join(REPO_ROOT, 'frontend/package-lock.json');
const QA_YML = path.join(REPO_ROOT, '.github/workflows/qa.yml');
const VULN_YML = path.join(REPO_ROOT, '.github/workflows/vulnerability-report.yml');

const TARGET = '2.0.8';
const OLD = '2.0.7';
const CLOSURE = new Set(['forwarded', 'ipaddr.js']);

/**
 * 读取 lockfile；优先 packages['node_modules/proxy-addr']（lockfileVersion 2/3）。
 * @returns {{ lock: object, entry: object, packages: Record<string, object> }}
 */
function loadProxyAddrLock() {
  const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  const packages = lock.packages || {};
  let entry = packages['node_modules/proxy-addr'];
  // 回退：旧 lock 形态 dependencies['proxy-addr']
  if (!entry && lock.dependencies && lock.dependencies['proxy-addr']) {
    entry = lock.dependencies['proxy-addr'];
  }
  return { lock, entry, packages };
}

/**
 * 收集 lock 内所有 proxy-addr 安装条目。
 * @param {Record<string, object>} packages
 * @param {object} lock
 * @returns {{ key: string, version: string }[]}
 */
function collectProxyAddrEntries(packages, lock) {
  const hits = [];
  for (const [key, value] of Object.entries(packages)) {
    if (key === 'node_modules/proxy-addr' || key.endsWith('/node_modules/proxy-addr')) {
      hits.push({ key, version: value?.version });
    }
  }
  if (lock.dependencies?.['proxy-addr']?.version) {
    hits.push({ key: 'dependencies.proxy-addr', version: lock.dependencies['proxy-addr'].version });
  }
  return hits;
}

/**
 * 取 semver 主版本号。
 * @param {string} version
 * @returns {number|null}
 */
function majorOf(version) {
  const m = String(version).match(/^(\d+)/);
  return m ? Number(m[1]) : null;
}

/**
 * 精确版本声明与安装版本相容：精确则全等，否则 rangeAllows。
 * @param {string} declared
 * @param {string} installed
 */
function depCompatible(declared, installed) {
  if (declared === installed) return true;
  return rangeAllows(installed, declared);
}

describe('2.66 V1 proxy-addr 锁文件升至 2.0.8', () => {
  it('UT-PROXY-ADDR-01: 锁文件 proxy-addr 版本钉为 2.0.8', () => {
    const { entry } = loadProxyAddrLock();
    assert.ok(entry, 'packages[node_modules/proxy-addr] 须存在');
    assert.equal(entry.version, TARGET);
    assert.notEqual(entry.version, OLD);
  });

  it('UT-PROXY-ADDR-02: resolved / integrity 指向 2.0.8 产物', () => {
    const { entry } = loadProxyAddrLock();
    assert.ok(entry, 'proxy-addr 条目须存在');
    assert.equal(typeof entry.resolved, 'string');
    assert.ok(entry.resolved.length > 0, 'resolved 非空');
    assert.ok(
      entry.resolved.includes('proxy-addr-2.0.8'),
      `resolved 须含 proxy-addr-2.0.8，实际 ${entry.resolved}`,
    );
    assert.equal(typeof entry.integrity, 'string');
    assert.ok(entry.integrity.length > 0, 'integrity 非空');
    assert.ok(
      entry.integrity.startsWith('sha512-') || entry.integrity.startsWith('sha1-'),
      `integrity 须为 npm 形态，实际 ${entry.integrity.slice(0, 16)}…`,
    );
    assert.equal(
      entry.resolved.includes('proxy-addr-2.0.7.tgz'),
      false,
      'resolved 不得仍指向 2.0.7.tgz',
    );
  });

  it('UT-PROXY-ADDR-03: 锁内无残留安装版本 2.0.7 的 proxy-addr', () => {
    const { lock, packages } = loadProxyAddrLock();
    const hits = collectProxyAddrEntries(packages, lock);
    assert.ok(hits.length >= 1, '至少一条 proxy-addr 安装条目');
    for (const hit of hits) {
      assert.equal(hit.version, TARGET, `${hit.key} 须为 ${TARGET}`);
      assert.notEqual(hit.version, OLD, `${hit.key} 不得残留 ${OLD}`);
    }
  });

  it('UT-PROXY-ADDR-04: 父级 express 范围同主版本且装得下 2.0.8', () => {
    const { packages } = loadProxyAddrLock();
    const express = packages['node_modules/express'];
    assert.ok(express, 'node_modules/express 条目须存在');
    const range = express.dependencies?.['proxy-addr'];
    assert.equal(typeof range, 'string');
    assert.ok(range.length > 0, 'express 对 proxy-addr 的 range 非空');
    assert.equal(rangeAllows(TARGET, range), true, `range ${range} 须装得下 ${TARGET}`);
    assert.equal(majorOf(TARGET), 2);
    assert.equal(majorOf(OLD), 2);
  });

  it('UT-PROXY-ADDR-05: proxy-addr 声明依赖仅限闭包 forwarded / ipaddr.js', () => {
    const { entry } = loadProxyAddrLock();
    const deps = entry?.dependencies || {};
    const keys = Object.keys(deps);
    for (const key of keys) {
      assert.ok(CLOSURE.has(key), `不得出现闭包外依赖键 ${key}`);
    }
    assert.ok(keys.includes('forwarded'), '须声明 forwarded');
    assert.ok(keys.includes('ipaddr.js'), '须声明 ipaddr.js');
    assert.equal(keys.length, 2, '现网期望键恰好为 forwarded 与 ipaddr.js');
  });

  it('UT-PROXY-ADDR-06: 闭包子包版本可读；允许保持或仅在闭包内变动', () => {
    const { packages, entry } = loadProxyAddrLock();
    const forwarded = packages['node_modules/forwarded'];
    const ipaddr = packages['node_modules/ipaddr.js'];
    assert.ok(forwarded, 'node_modules/forwarded 须存在');
    assert.ok(ipaddr, 'node_modules/ipaddr.js 须存在');
    assert.equal(typeof forwarded.version, 'string');
    assert.ok(forwarded.version.length > 0);
    assert.equal(typeof ipaddr.version, 'string');
    assert.ok(ipaddr.version.length > 0);

    const declaredFwd = entry.dependencies.forwarded;
    const declaredIp = entry.dependencies['ipaddr.js'];
    assert.ok(depCompatible(declaredFwd, forwarded.version), `forwarded 声明 ${declaredFwd} 与锁内 ${forwarded.version} 须相容`);
    assert.ok(depCompatible(declaredIp, ipaddr.version), `ipaddr.js 声明 ${declaredIp} 与锁内 ${ipaddr.version} 须相容`);
    // PASS 不要求相对升级前必须变更
  });

  it('UT-PROXY-ADDR-07: 直接依赖面：未直接依赖则不强制写入；若写入则同主版本可装 2.0.8', () => {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
    const sections = ['dependencies', 'devDependencies', 'optionalDependencies'];
    const ranges = [];
    for (const section of sections) {
      const range = pkg[section]?.['proxy-addr'];
      if (range != null) ranges.push({ section, range });
    }
    if (ranges.length === 0) {
      // 传递依赖仅改 lock 即可
      assert.equal(ranges.length, 0);
      return;
    }
    for (const { section, range } of ranges) {
      assert.equal(rangeAllows(TARGET, range), true, `${section}.proxy-addr=${range} 须装得下 ${TARGET}`);
      // 粗检：不得跨到 ^3 / 3.x
      assert.equal(majorOf(TARGET), 2);
      assert.equal(/^\^?3|^\s*3\./.test(String(range)), false, `${section} 不得写成跨主版本 range`);
      assert.equal(range === OLD || range === `=${OLD}`, false, `${section} 不得写死无法安装 2.0.8 的 2.0.7`);
    }
  });

  it('UT-PROXY-ADDR-08: 变更面：本项断言只盯 backend 锁文件目标包', () => {
    // 静态约定：本文件必读 LOCK_PATH，可选 PKG_PATH；不把 frontend lock 升级列为绿条件
    assert.ok(fs.existsSync(LOCK_PATH));
    assert.ok(fs.existsSync(PKG_PATH));
    assert.ok(fs.existsSync(FRONTEND_LOCK), 'frontend lock 可存在，但非本项必变集合');
    // 负向：读前端 lock 中 axios 等不得作为本项 PASS 条件——此处仅确认我们未要求其变更
    const frontendLock = JSON.parse(fs.readFileSync(FRONTEND_LOCK, 'utf8'));
    assert.ok(frontendLock && typeof frontendLock === 'object');
    // 本 it 不断言 frontend 任一包 version 相对基线变更
  });

  it('UT-PROXY-ADDR-09: 工作流：不把本项绿条件绑到改 qa.yml / 月扫', () => {
    assert.ok(fs.existsSync(QA_YML), 'qa.yml 须存在（本项不要求修改它）');
    const qaText = fs.readFileSync(QA_YML, 'utf8');
    // 不得因本项把 osv-scanner / vulnerability-report 非 0 设为 qa 必失败
    assert.equal(/osv-scanner/i.test(qaText), false, 'qa.yml 不得含 osv-scanner 门禁');
    assert.equal(
      /vulnerability-report/.test(qaText) && /exit\s+[^0]|set -e.*vulnerability/i.test(qaText),
      false,
    );
    // 测码不把「改 vulnerability-report.yml」列为使 UT 变绿的步骤；文件可独立存在
    if (fs.existsSync(VULN_YML)) {
      assert.ok(fs.statSync(VULN_YML).isFile());
    }
  });

  it('UT-PROXY-ADDR-10: 业务源码不在本项必改集合', () => {
    // PASS 条件集合 ⊆ { lock 目标包及闭包、可选同主版本 package.json range }
    // 不要求改 server-express.js / ai-guard.js；本 it 只锁断言边界
    const serverPath = path.join(BACKEND_ROOT, 'src/server-express.js');
    const guardPath = path.join(BACKEND_ROOT, 'src/security/ai-guard.js');
    assert.ok(fs.existsSync(serverPath));
    assert.ok(fs.existsSync(guardPath));
    // 不以「必须改业务 IP 解析」为唯一通过路径：此处确认锁文件目标已满足即可
    const { entry } = loadProxyAddrLock();
    assert.equal(entry.version, TARGET);
  });
});
