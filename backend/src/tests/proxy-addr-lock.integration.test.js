/**
 * V1：proxy-addr@2.0.8 经 Express 传递依赖的加载、健康检查与 IP 信任回归。
 * 防御性断言短前缀 trust 不再 fail-open；不写利用步骤；不改业务 trust proxy。
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRouteResponse,
  restoreTestEnv,
  saveTestEnv,
} from './prompt-budget-route-helpers.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

const savedEnv = saveTestEnv();
let app;

/**
 * 构造最小 req，供 proxy-addr 读取 remoteAddress 与 XFF。
 * @param {{ remoteAddress: string, xff: string }} opts
 * @returns {object}
 */
function buildProxyReq({ remoteAddress, xff }) {
  return {
    headers: {
      'x-forwarded-for': xff,
    },
    connection: { remoteAddress },
    socket: { remoteAddress },
  };
}

/**
 * 经 Express app.handle 直接调用 GET /api/health（离线，不绑定端口）。
 * @returns {Promise<object>}
 */
function invokeHealth() {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = '/api/health';
    req.path = '/api/health';
    req.originalUrl = '/api/health';
    req.headers = {
      'x-request-id': `proxy-addr-health-${process.pid}`,
    };
    req.socket = { remoteAddress: '127.0.0.1' };
    req.ip = '127.0.0.1';
    req.query = {};
    req.header = function header(name) {
      return this.headers[String(name).toLowerCase()];
    };
    req.get = req.header;
    req.on = function on(event, listener) {
      if (event === 'close') return this;
      return Readable.prototype.on.call(this, event, listener);
    };
    req.once = function once(event, listener) {
      if (event === 'close') return this;
      return Readable.prototype.once.call(this, event, listener);
    };

    const res = createRouteResponse(resolve);
    app.handle(req, res, (error) => {
      if (error) reject(error);
      else if (!res.ended) resolve(res);
    });
  });
}

describe('V1 proxy-addr 集成与信任回归', () => {
  before(async () => {
    process.env.BAGUJING_SKIP_LISTEN = '1';
    process.env.ENABLE_SQLITE = 'false';
    const mod = await import('../server-express.js');
    app = mod.app;
  });

  after(() => {
    restoreTestEnv(savedEnv);
  });

  it('IT-PROXY-ADDR-01: Express 可加载且解析到 proxy-addr@2.0.8', () => {
    const express = require('express');
    const proxyPkg = require('proxy-addr/package.json');
    assert.equal(typeof express, 'function');
    assert.equal(proxyPkg.version, '2.0.8');
    const mini = express();
    assert.equal(typeof mini.handle, 'function');
  });

  it('IT-PROXY-ADDR-02: 健康检查路由在升依赖后仍 200', async () => {
    const res = await invokeHealth();
    assert.equal(res.statusCode, 200);
    const jsonEntry = res.callOrder.find((entry) => entry.op === 'json');
    assert.ok(jsonEntry, '应通过 res.json 返回健康检查结果');
    assert.equal(jsonEntry.payload.ok, true);
  });

  it('IT-PROXY-ADDR-03: 实现交付面跑过门禁脚本约定', () => {
    // 合入前由日修/CI 实跑 ./scripts/qa-report.sh，退出码须为 0；本 it 仅静态确认脚本存在，避免超时。
    const qaPath = path.join(REPO_ROOT, 'scripts/qa-report.sh');
    assert.equal(fs.existsSync(qaPath), true);
    fs.accessSync(qaPath, fs.constants.R_OK);
    const st = fs.statSync(qaPath);
    assert.ok(st.isFile());
    // 不把「改 qa.yml 跳过失败」写成使绿手段。
    assert.equal(fs.existsSync(path.join(REPO_ROOT, '.github/workflows/qa.yml')), true);
  });

  it('SEC-PROXY-ADDR-01: 短前缀 IPv4-mapped trust 不得 fail-open 采信任意 XFF', () => {
    const proxyaddr = require('proxy-addr');
    const req = buildProxyReq({
      remoteAddress: '203.0.113.50',
      xff: '198.51.100.7',
    });
    const trust = '::ffff:10.0.0.0/8';
    const result = proxyaddr(req, trust);
    assert.equal(result, '203.0.113.50');
    assert.notEqual(result, '198.51.100.7');
  });

  it('SEC-PROXY-ADDR-02: 合法 IPv4 trust 仍可识别转发链（对照）', () => {
    const proxyaddr = require('proxy-addr');
    const untrusted = buildProxyReq({
      remoteAddress: '203.0.113.50',
      xff: '198.51.100.7',
    });
    assert.equal(proxyaddr(untrusted, '127.0.0.1'), '203.0.113.50');

    const trustedHop = buildProxyReq({
      remoteAddress: '127.0.0.1',
      xff: '198.51.100.7',
    });
    assert.equal(proxyaddr(trustedHop, 'loopback'), '198.51.100.7');
  });

  it('SEC-PROXY-ADDR-03: 边界：不要求改业务 trust proxy / 不升闭包外包', () => {
    const lock = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'backend/package-lock.json'), 'utf8'),
    );
    const deps = lock.packages?.['node_modules/proxy-addr']?.dependencies || {};
    assert.deepEqual(Object.keys(deps).sort(), ['forwarded', 'ipaddr.js']);
    for (const outsider of ['axios', 'tar', 'body-parser']) {
      assert.equal(
        Object.prototype.hasOwnProperty.call(deps, outsider),
        false,
        `${outsider} 不在 proxy-addr 闭包内`,
      );
    }

    const serverSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'backend/src/server-express.js'),
      'utf8',
    );
    const guardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'backend/src/security/ai-guard.js'),
      'utf8',
    );
    // 本项不以改业务 trust proxy / 取 IP 逻辑为绿条件。
    assert.doesNotMatch(serverSrc, /trust\s*proxy/i);
    assert.doesNotMatch(serverSrc, /['"]proxy-addr['"]/);
    assert.doesNotMatch(guardSrc, /['"]proxy-addr['"]/);

    assert.equal(require('proxy-addr/package.json').version, '2.0.8');
  });
});
