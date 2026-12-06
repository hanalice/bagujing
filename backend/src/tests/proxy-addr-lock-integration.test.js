/**
 * V1：proxy-addr@2.0.8 安装树与 express 运行路径回归。
 * 用例 ID 与 docs/test_cases.md §3.33 对齐。
 * 实现/合入前须人工或日修跑通 ./scripts/qa-report.sh（退出码 0）；
 * 本文件 IT-PROXY-ADDR-04 只做脚本存在性与「非本项删除该脚本」守护，不在单测内跑全量 qa-report。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');
const LOCK_PATH = path.join(BACKEND_ROOT, 'package-lock.json');
const QA_REPORT = path.join(REPO_ROOT, 'scripts/qa-report.sh');
const QA_YML = path.join(REPO_ROOT, '.github/workflows/qa.yml');

const requireFromBackend = createRequire(path.join(BACKEND_ROOT, 'package.json'));

/**
 * 读取已解析模块旁路的 package.json。
 * @param {string} resolvedEntry
 * @returns {{ version: string, name?: string }}
 */
function readPkgNear(resolvedEntry) {
  let dir = path.dirname(resolvedEntry);
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(dir, 'package.json');
    if (fs.existsSync(candidate)) {
      return JSON.parse(fs.readFileSync(candidate, 'utf8'));
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`找不到 package.json：${resolvedEntry}`);
}

describe('3.33 V1 proxy-addr@2.0.8 安装树与 express 运行路径', () => {
  it('IT-PROXY-ADDR-01: node_modules/proxy-addr 实装版本为 2.0.8', () => {
    const pkgPath = path.join(BACKEND_ROOT, 'node_modules/proxy-addr/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(pkg.version, '2.0.8');

    const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
    const lockVersion = lock.packages?.['node_modules/proxy-addr']?.version;
    assert.equal(lockVersion, '2.0.8', '锁文件与实装须一致（合取 UT-PROXY-ADDR-01）');
  });

  it('IT-PROXY-ADDR-02: express 可加载且解析到同一 proxy-addr@2.0.8', () => {
    const express = requireFromBackend('express');
    assert.equal(typeof express, 'function');

    const expressResolved = requireFromBackend.resolve('express');
    const proxyResolved = requireFromBackend.resolve('proxy-addr', { paths: [expressResolved] });
    const proxyPkg = readPkgNear(proxyResolved);
    assert.equal(proxyPkg.version, '2.0.8');
    assert.notEqual(proxyPkg.version, '2.0.7');
  });

  it('IT-PROXY-ADDR-03: 闭包实装：forwarded / ipaddr.js 可从 proxy-addr 解析', () => {
    const proxyResolved = requireFromBackend.resolve('proxy-addr');
    const forwardedResolved = requireFromBackend.resolve('forwarded', { paths: [proxyResolved] });
    const ipaddrResolved = requireFromBackend.resolve('ipaddr.js', { paths: [proxyResolved] });

    const forwardedPkg = readPkgNear(forwardedResolved);
    const ipaddrPkg = readPkgNear(ipaddrResolved);
    assert.equal(typeof forwardedPkg.version, 'string');
    assert.ok(forwardedPkg.version.length > 0);
    assert.equal(typeof ipaddrPkg.version, 'string');
    assert.ok(ipaddrPkg.version.length > 0);

    const lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
    assert.equal(
      forwardedPkg.version,
      lock.packages['node_modules/forwarded'].version,
      'forwarded 实装须与锁内全等',
    );
    assert.equal(
      ipaddrPkg.version,
      lock.packages['node_modules/ipaddr.js'].version,
      'ipaddr.js 实装须与锁内全等',
    );
  });

  it('IT-PROXY-ADDR-04: 门禁脚本路径仍引用既有 qa-report（本项后可跑）', () => {
    // 实现/合入前须人工或日修跑通 ./scripts/qa-report.sh；本 it 只做存在性守护
    assert.ok(fs.existsSync(QA_REPORT), 'scripts/qa-report.sh 须存在');
    const stat = fs.statSync(QA_REPORT);
    assert.ok(stat.isFile(), 'qa-report.sh 须为文件');
    const text = fs.readFileSync(QA_REPORT, 'utf8');
    assert.ok(text.length > 0, 'qa-report.sh 不得被清空');
    assert.ok(/^#!/.test(text) || (stat.mode & 0o111) !== 0, '须有 shebang 或可执行位');
  });

  it('SEC-PROXY-ADDR-01: 默认 QA 门禁不因本项改为「OSV 失败即红」', () => {
    const qaText = fs.readFileSync(QA_YML, 'utf8');
    assert.equal(/osv-scanner/i.test(qaText), false);
    // 允许月报工作流独立存在；不要求本项去改它
    const hasFailOnVuln = /vulnerability-report/.test(qaText)
      && /(osv-scanner|exit\s+1.*vuln|fail.*osv)/i.test(qaText);
    assert.equal(hasFailOnVuln, false, 'qa.yml 不得把月报/OSV 非 0 设为必失败');
  });

  it('SEC-PROXY-ADDR-02: 边界：不以改业务 IP 解析或扩大升级面为 PASS', () => {
    // 判据限于实装版本、express 解析路径、闭包 resolve 与工作流不变量
    const proxyPkg = JSON.parse(
      fs.readFileSync(path.join(BACKEND_ROOT, 'node_modules/proxy-addr/package.json'), 'utf8'),
    );
    assert.equal(proxyPkg.version, '2.0.8');
    const expressResolved = requireFromBackend.resolve('express');
    const viaExpress = requireFromBackend.resolve('proxy-addr', { paths: [expressResolved] });
    assert.equal(readPkgNear(viaExpress).version, '2.0.8');
    // 不要求修改 getIpFromRequest / server-express.js；不要求升级闭包外的包
    assert.ok(fs.existsSync(path.join(BACKEND_ROOT, 'src/server-express.js')));
  });
});
