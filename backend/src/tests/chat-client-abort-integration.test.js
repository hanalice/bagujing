import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {
  TEST_AUDIT_PATH,
  TEST_DB_PATH,
  configureRouteTestEnv,
  makeTestToken,
  readAuditLines,
  restoreTestEnv,
  saveTestEnv,
  seedPromptBudgetDatabase,
} from './prompt-budget-route-helpers.js';

const savedEnv = saveTestEnv();
let app;
let server;
let baseUrl;
let restoreFetch;

// 上游桩状态：deltas 逐段慢吐，signal 记录 fetch 收到的 AbortSignal。
const upstream = {
  calls: [],
  signal: null,
  deltas: [],
  delayMs: 50,
};

// 慢吐流式上游桩：每段间隔 delayMs，吐下一段前检查 signal，已 abort 则以 AbortError 终止流。
function installSlowStreamFetch(state) {
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  globalThis.fetch = async (_url, init = {}) => {
    const request = JSON.parse(String(init.body));
    state.calls.push(request);
    state.signal = init.signal ?? null;
    if (!request.stream) {
      throw new Error('slow-stream stub only supports chat stream requests');
    }
    const signal = init.signal;
    const body = new ReadableStream({
      async start(controller) {
        const frame = (payload) => `data: ${JSON.stringify(payload)}\n\n`;
        const chunkFrame = (delta) => frame({
          id: 'chatcmpl-slow',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason: delta?.content ? null : 'stop' }],
        });
        try {
          for (const text of state.deltas) {
            if (signal?.aborted) {
              const abortError = new Error('This operation was aborted');
              abortError.name = 'AbortError';
              throw abortError;
            }
            controller.enqueue(encoder.encode(chunkFrame({ role: 'assistant', content: text })));
            await new Promise((resolve) => setTimeout(resolve, state.delayMs));
          }
          controller.enqueue(encoder.encode(chunkFrame({})));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return () => {
    globalThis.fetch = originalFetch;
  };
}

// 真实 HTTP POST /api/chat；onFirstDelta 收到首个 delta 后回调并销毁客户端 socket。
function postChat({ onFirstDelta } = {}) {
  return new Promise((resolve) => {
    const payload = JSON.stringify({ message: '请简述缓存一致性设计' });
    const req = http.request(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${makeTestToken()}`,
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(payload)),
      },
    }, (res) => {
      let buffer = '';
      let cut = false;
      res.on('data', (data) => {
        buffer += data.toString('utf8');
        if (!cut && onFirstDelta && buffer.includes('"type":"delta"')) {
          cut = true;
          onFirstDelta();
          req.destroy();
          resolve({ cutEarly: true, buffer });
        }
      });
      res.on('end', () => resolve({ cutEarly: false, buffer }));
      res.on('error', () => { /* 客户端断开后的读错误可忽略 */ });
    });
    req.on('error', () => { /* req.destroy() 引起的 ECONNRESET 可忽略 */ });
    req.end(payload);
  });
}

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('等待条件超时');
}

describe('S336 / AC-CHAT-09/10: chat 客户端断开中止上游流', () => {
  before(async () => {
    configureRouteTestEnv();
    await seedPromptBudgetDatabase();
    ({ app } = await import('../server-express.js'));
    restoreFetch = installSlowStreamFetch(upstream);
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    upstream.calls.length = 0;
    upstream.signal = null;
    upstream.deltas = [];
    upstream.delayMs = 50;
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  after(async () => {
    restoreFetch?.();
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    restoreTestEnv(savedEnv);
    for (const suffix of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${TEST_DB_PATH}${suffix}`); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(TEST_AUDIT_PATH); } catch { /* ignore */ }
  });

  it('AC-CHAT-09: 收到首个 delta 后断开 → 上游 signal 被 abort，审计记 client_abort', async () => {
    upstream.deltas = Array.from({ length: 50 }, (_, index) => `段${index}`);

    let destroyed = false;
    const result = await postChat({
      onFirstDelta: () => {
        destroyed = true;
      },
    });

    assert.equal(destroyed, true);
    assert.equal(result.cutEarly, true);
    assert.equal(upstream.calls.length, 1);

    await waitFor(() => upstream.signal?.aborted === true);
    assert.equal(upstream.signal.aborted, true, '客户端断开后上游 fetch signal 必须被 abort');

    const audits = await readAuditLines(1);
    assert.equal(audits[0].reason, 'client_abort');
    assert.equal(audits[0].upstreamReached, true);
  });

  it('AC-CHAT-10: 完整读到 done → 上游 signal 未 abort，审计记 stream_done', async () => {
    upstream.deltas = ['甲', '乙', '丙'];

    const result = await postChat();

    assert.equal(result.cutEarly, false);
    assert.equal(result.buffer.includes('"type":"done"'), true);
    assert.equal(result.buffer.includes('甲'), true);
    assert.equal(result.buffer.includes('丙'), true);
    assert.equal(upstream.calls.length, 1);
    assert.ok(upstream.signal);
    assert.equal(upstream.signal.aborted, false, '正常 done 引起的 res close 不得误触发 abort');

    const audits = await readAuditLines(1);
    assert.equal(audits[0].reason, 'stream_done');
  });
});
