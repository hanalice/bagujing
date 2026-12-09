/**
 * @file demo-mode.js
 * @description 离线演示模式（DEMO_MODE=true）辅助模块：
 *   1. 提供开箱即用的体验账号常量；
 *   2. 在无 OPENAI_API_KEY 时生成预设 Markdown 流式 SSE 响应（模拟打字机体验）；
 *   3. 为题目解析接口提供结构化三字段 Mock 答案。
 */

export const DEMO_USERNAME = 'demo';

/**
 * 读取离线演示体验账号的访问码（由启动脚本或环境变量注入，避免硬编码入库）。
 * @returns {string}
 */
export function getDemoPassword() {
  return String(process.env.DEMO_ACCESS_CODE || '');
}

/**
 * 判断当前是否处于离线演示模式。
 * 每次动态读取环境变量，便于单元测试在不重启进程时切换开关。
 * @returns {boolean}
 */
export function isDemoMode() {
  return process.env.DEMO_MODE === 'true';
}

/**
 * 构造离线演示模式下的 Markdown 问答正文。
 * @param {{ message?: string, snippets?: Array<{ title?: string, name?: string }> }} [options]
 * @returns {string}
 */
export function buildDemoChatMarkdown({ message = '', snippets = [] } = {}) {
  const question = String(message || '').trim() || '技术面试核心知识点';
  const refs = Array.isArray(snippets)
    ? snippets
      .map((item) => item?.title || item?.name || '')
      .filter(Boolean)
      .slice(0, 3)
    : [];

  const refSection = refs.length > 0
    ? `\n### 关联题库上下文\n${refs.map((r) => `- ${r}`).join('\n')}\n`
    : '';

  return [
    '### 离线 Demo 模式 · 模拟 AI 面试官回答',
    '',
    `> 当前处于 \`DEMO_MODE=true\` 离线演示模式，未调用外部大模型。以下为针对 **「${question}」** 的预设结构化解析示例：`,
    '',
    '1. **一句话结论**：先用 1~2 句话明确核心概念与边界条件，避免一上来陷入细节。',
    '2. **核心原理解析**：',
    '   - 拆解关键机制（执行流程 / 数据结构 / 状态流转）；',
    '   - 说明工程取舍（性能、一致性、可维护性之间的权衡）。',
    '3. **实战示例**：',
    '```js',
    '// Demo 示例：用最小可验证代码说明核心机制',
    'function explainConcept(topic) {',
    '  return `[Demo] 已定位核心考点: ${topic}`;',
    '}',
    '```',
    refSection.trimEnd(),
    '',
    '4. **下一步建议**：结合当前题目的「延伸追问」自测 2 分钟，尝试脱稿复述关键链路。',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/**
 * 将文本按固定字符数切分为流式分片，模拟打字机逐字输出。
 * @param {string} text
 * @param {number} [chunkSize=16]
 * @returns {string[]}
 */
export function splitMarkdownIntoChunks(text, chunkSize = 16) {
  const safeSize = Math.max(1, Number(chunkSize) || 16);
  const chars = Array.from(String(text || ''));
  const chunks = [];
  for (let i = 0; i < chars.length; i += safeSize) {
    chunks.push(chars.slice(i, i + safeSize).join(''));
  }
  return chunks;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 以 SSE delta 事件流式输出离线演示 Markdown。
 * @param {object} params
 * @param {import('express').Response} params.res
 * @param {(res: any, payload: any) => void} params.sendSSE
 * @param {string} [params.message]
 * @param {Array} [params.snippets]
 * @param {AbortSignal} [params.signal]
 * @param {number} [params.chunkDelayMs=12]
 * @param {number} [params.chunkSize=16]
 * @returns {Promise<string>}
 */
export async function streamDemoChatSse({
  res,
  sendSSE,
  message,
  snippets,
  signal,
  chunkDelayMs = 12,
  chunkSize = 16,
}) {
  const markdown = buildDemoChatMarkdown({ message, snippets });
  const chunks = splitMarkdownIntoChunks(markdown, chunkSize);
  let completionText = '';

  for (const chunk of chunks) {
    if (signal?.aborted || res.writableEnded) {
      break;
    }
    completionText += chunk;
    sendSSE(res, { type: 'delta', text: chunk });
    if (chunkDelayMs > 0) {
      await sleep(chunkDelayMs);
    }
  }

  return completionText;
}

/**
 * 构造符合结构化三字段规范的离线演示题目解析。
 * @param {{ title?: string, keyPoints?: string[] }} [options]
 * @returns {{ summary: string, keyPoints: string[], nextStep: string }}
 */
export function buildDemoGeneratedAnswer({ title = '', keyPoints = [] } = {}) {
  const cleanTitle = String(title || '').trim() || '当前面试题';
  const normalizedPoints = Array.isArray(keyPoints)
    ? keyPoints.map((p) => String(p || '').trim()).filter(Boolean)
    : [];

  return {
    summary: `[离线 Demo 解析] 围绕「${cleanTitle}」，建议先给出定义与适用场景，再对比常见替代方案的优缺点。`,
    keyPoints: normalizedPoints.length > 0
      ? normalizedPoints.map((kp) => `${kp}：明确底层原理、边界条件与线上常见坑点`)
      : [
          '核心概念：先用一句话概括设计目标与解决的问题',
          '实现机制：讲清关键数据结构或协议交互步骤',
          '工程权衡：说明并发、性能与复杂度之间的取舍',
        ],
    nextStep: '尝试不看参考答案口述 90 秒，并补充一个你在实际项目中的落地案例。',
  };
}
