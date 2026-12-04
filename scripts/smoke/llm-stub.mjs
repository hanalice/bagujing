/**
 * @file llm-stub.mjs
 * @description 冒烟用的 OpenAI 兼容本地桩：只实现 POST /v1/chat/completions。
 *              stream=true 时按 OpenAI chunk 格式输出 SSE 并以 [DONE] 结束（后端 /api/chat 走 model.stream）；
 *              否则返回非流式 JSON（answer/generate 走 model.invoke）。不访问任何外网。
 */
import http from 'node:http';

/** 桩返回的流式正文；SMOKE-05 据此断言助手气泡真的渲染了上游回复。 */
export const SMOKE_CHAT_REPLY = '冒烟回答：流式链路正常';

/** 把正文切成两段 delta，模拟真实分帧。 */
const CHUNKS = [SMOKE_CHAT_REPLY.slice(0, 6), SMOKE_CHAT_REPLY.slice(6)];

/**
 * 启动 LLM 桩。
 * @param {number} port 监听端口（127.0.0.1）
 * @returns {Promise<{ close: () => Promise<void>, requests: Array<{ model?: string, stream?: boolean }> }>}
 */
export function startLlmStub(port) {
  const requests = [];

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'stub: unsupported route' } }));
      return;
    }

    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
      requests.push({ model: body.model, stream: body.stream === true });

      if (body.stream === true) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const base = { id: 'chatcmpl-smoke', object: 'chat.completion.chunk', created: 0, model: body.model || 'smoke' };
        for (const piece of CHUNKS) {
          const chunk = { ...base, choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] };
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
        }
        const last = { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] };
        res.write(`data: ${JSON.stringify(last)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-smoke',
        object: 'chat.completion',
        created: 0,
        model: body.model || 'smoke',
        choices: [{ index: 0, message: { role: 'assistant', content: SMOKE_CHAT_REPLY }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
