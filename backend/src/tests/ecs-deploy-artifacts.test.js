/**
 * GET /api/health 免鉴权。PM2 / Nginx / deploy.yml 在 tests/ops/ecs-deploy-assets.test.js。
 */
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRouteResponse,
  restoreTestEnv,
  saveTestEnv,
} from './prompt-budget-route-helpers.js';

const savedEnv = saveTestEnv();
let app;

/**
 * 经 Express app.handle 直接调用 GET /api/health（离线，不绑定端口）。
 */
function invokeHealth() {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = '/api/health';
    req.path = '/api/health';
    req.originalUrl = '/api/health';
    req.headers = {
      'x-request-id': `health-test-${process.pid}`,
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

describe('GET /api/health 健康检查基线', () => {
  before(async () => {
    process.env.BAGUJING_SKIP_LISTEN = '1';
    process.env.ENABLE_SQLITE = 'false';
    const mod = await import('../server-express.js');
    app = mod.app;
  });

  after(() => {
    restoreTestEnv(savedEnv);
  });

  it('GET /api/health 免鉴权返回 200 且对外使用 devask-api 标识', async () => {
    const res = await invokeHealth();
    assert.equal(res.statusCode, 200);
    assert.equal(res.getHeader('cache-control'), 'no-store');
    const jsonEntry = res.callOrder.find((entry) => entry.op === 'json');
    assert.ok(jsonEntry, '应通过 res.json 返回健康检查结果');
    assert.deepEqual(jsonEntry.payload, { ok: true, service: 'devask-api' });
    assert.doesNotMatch(JSON.stringify(jsonEntry.payload), /bagujing/i);
  });

});
