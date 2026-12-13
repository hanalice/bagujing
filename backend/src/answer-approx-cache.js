/**
 * S27：answer/generate 非个性化近似缓存（进程内 Map）。
 * 仅服务不含个性化字段的请求；键只含题目与结构化输入归一化结果 + 模型/版本元数据校验。
 * 不引入 Redis / 向量库；默认关闭，须显式开启。
 */

/** 归一化键全等时的命中分（写死，禁止 env 覆盖） */
export const APPROX_CACHE_HIT_THRESHOLD = 1;

/** 与 C41 三字段 schema 对齐的 prompt 版本标识（写入条目元数据） */
export const APPROX_CACHE_PROMPT_VERSION = 'c41-v1';

/** 结构化输入中的 schema 标识 */
export const APPROX_CACHE_SCHEMA = 'c41';

/** 进程内近似缓存：contentKey → 条目 */
const store = new Map();

/** @type {boolean|null} null 表示读 env；测码可强制开/关 */
let enabledOverride = null;

/** 读近似存储次数（force 短路须保持 0） */
let readCount = 0;

/** @type {Array<object>} */
const invalidationEvents = [];

/** @type {((detail: object) => void)|null} */
let invalidationProbe = null;

/**
 * 归一化字符串：trim + 连续空白折叠为单空格。
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeApproxText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

/**
 * 对象键排序后稳定序列化（递归）。
 * @param {unknown} value
 * @returns {unknown}
 */
function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map((item) => sortKeysDeep(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeysDeep(value[key]);
    }
    return out;
  }
  if (typeof value === 'string') {
    return normalizeApproxText(value);
  }
  return value;
}

/**
 * 判断 generate body 是否含个性化字段（写死契约，禁止近似命中）。
 * @param {unknown} body
 * @returns {boolean}
 */
export function hasPersonalizedGenerateInput(body) {
  if (!body || typeof body !== 'object') return false;
  const personalize = body.personalize;
  if (personalize === true) return true;
  if (typeof personalize === 'string' && personalize.trim().toLowerCase() === 'true') {
    return true;
  }

  for (const key of ['userNote', 'customPrompt', 'tone', 'audience']) {
    const raw = body[key];
    if (typeof raw === 'string' && raw.trim().length > 0) return true;
  }

  const prefs = body.preferences;
  if (Array.isArray(prefs) && prefs.length > 0) return true;
  if (prefs && typeof prefs === 'object' && !Array.isArray(prefs) && Object.keys(prefs).length > 0) {
    return true;
  }

  for (const key of ['userId', 'user_id']) {
    const raw = body[key];
    if (raw == null) continue;
    if (typeof raw === 'string' && raw.trim().length === 0) continue;
    if (typeof raw === 'number' && !Number.isFinite(raw)) continue;
    return true;
  }

  return false;
}

/**
 * 构建近似缓存内容键（不含登录用户、个性化原文）。
 * 完整指纹另含 modelId / promptVersion，由 lookup 校验。
 * @param {{ problemId: *, structuredInput?: object, modelId?: string, promptVersion?: string }} input
 * @returns {string}
 */
export function buildApproxCacheKey(input = {}) {
  const problemId = String(input.problemId ?? '');
  const structured = sortKeysDeep(input.structuredInput ?? {});
  const modelId = normalizeApproxText(input.modelId ?? '');
  const promptVersion = normalizeApproxText(input.promptVersion ?? '');
  // 内容键：题目 + 结构化输入；模型/版本单独序列化便于测码断言「键不含 user」
  const contentPart = JSON.stringify({ problemId, structuredInput: structured });
  const metaPart = JSON.stringify({ modelId, promptVersion });
  return `${contentPart}|${metaPart}`;
}

/**
 * 仅内容侧指纹（同题同归一化输入，跨模型共用索引）。
 * @param {{ problemId: *, structuredInput?: object }} input
 * @returns {string}
 */
export function buildApproxContentKey(input = {}) {
  const problemId = String(input.problemId ?? '');
  const structured = sortKeysDeep(input.structuredInput ?? {});
  return JSON.stringify({ problemId, structuredInput: structured });
}

/**
 * 本地规则相似度：归一化结构化输入全等 → 1；否则 title 字符 Jaccard，且严格 < 门槛。
 * 仅进程内字符集交并比，不发起外网表征请求；保证非全等永不达到 HIT_THRESHOLD。
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
export function scoreApproxStructuredInput(a, b) {
  const na = sortKeysDeep(a ?? {});
  const nb = sortKeysDeep(b ?? {});
  if (JSON.stringify(na) === JSON.stringify(nb)) {
    return APPROX_CACHE_HIT_THRESHOLD;
  }
  const ta = normalizeApproxText(na.title ?? '');
  const tb = normalizeApproxText(nb.title ?? '');
  if (!ta || !tb) return 0;
  const setA = new Set([...ta]);
  const setB = new Set([...tb]);
  let inter = 0;
  for (const ch of setA) {
    if (setB.has(ch)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  if (union === 0) return 0;
  const jaccard = inter / union;
  // 非全等必须低于门槛，避免「近邻误命中」
  return Math.min(jaccard, APPROX_CACHE_HIT_THRESHOLD - Number.EPSILON);
}

/**
 * 解析当前 generation 模型名（与 llm.js 回退链一致）。
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function resolveApproxGenerationModelId(env = process.env) {
  const dedicated = typeof env.OPENAI_GENERATION_MODEL === 'string' && env.OPENAI_GENERATION_MODEL.trim()
    ? env.OPENAI_GENERATION_MODEL.trim()
    : null;
  const shared = typeof env.OPENAI_MODEL === 'string' && env.OPENAI_MODEL.trim()
    ? env.OPENAI_MODEL.trim()
    : null;
  return dedicated || shared || 'gpt-4o-mini';
}

/**
 * 是否启用近似缓存。默认 false（未设 env 不改现网语义）；测码可 override。
 * 未传入自定义 env（默认 `process.env`）时读取 `process.env.AI_APPROX_CACHE_ENABLED`，
 * 与 generate 路径 `isApproxCacheEnabled()` 判定共用同一读开关路径。
 * 传入其它 env 对象时读该对象上的同名键，便于测码注入。
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function isApproxCacheEnabled(env = process.env) {
  if (enabledOverride !== null) return enabledOverride;
  const raw = (env == null || env === process.env)
    ? process.env.AI_APPROX_CACHE_ENABLED
    : env.AI_APPROX_CACHE_ENABLED;
  if (raw == null) return false;
  const normalized = String(raw).trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

/**
 * 测码注入启用状态；传 null 恢复读 env。
 * @param {boolean|null|undefined} value
 */
export function setApproxCacheEnabledOverride(value) {
  if (value === null || value === undefined) {
    enabledOverride = null;
    return;
  }
  enabledOverride = Boolean(value);
}

/** 清空进程内存储与计数（测码隔离）。 */
export function clearApproxCacheStore() {
  store.clear();
  readCount = 0;
  invalidationEvents.length = 0;
}

/** @returns {number} */
export function getApproxCacheReadCount() {
  return readCount;
}

/** @returns {object[]} */
export function getApproxCacheInvalidationEvents() {
  return [...invalidationEvents];
}

/**
 * 注册失效探针（测码捕获 approx_cache_invalidated）。
 * @param {((detail: object) => void)|null} fn
 */
export function setApproxCacheInvalidationProbe(fn) {
  invalidationProbe = typeof fn === 'function' ? fn : null;
}

/**
 * 记录失效事件（探针 + 可选审计回调）。
 * @param {object} detail
 * @param {(payload: object) => Promise<void>|void} [auditFn]
 */
export async function noteApproxCacheInvalidation(detail, auditFn) {
  const payload = {
    reason: 'approx_cache_invalidated',
    ...detail,
  };
  invalidationEvents.push(payload);
  if (invalidationProbe) {
    try {
      invalidationProbe(payload);
    } catch {
      /* ignore probe errors */
    }
  }
  if (typeof auditFn === 'function') {
    await auditFn({
      reason: 'approx_cache_invalidated',
      status: 'ok',
      upstreamReached: false,
    });
  }
}

/**
 * 写入近似条目（按内容键覆盖；元数据随条目保存）。
 * @param {{
 *   problemId: *,
 *   structuredInput: object,
 *   modelId: string,
 *   promptVersion?: string,
 *   answer: string,
 *   summary?: string,
 *   keyPoints?: string[],
 *   nextStep?: string,
 * }} entry
 */
export function putApproxCacheEntry(entry) {
  const contentKey = buildApproxContentKey({
    problemId: entry.problemId,
    structuredInput: entry.structuredInput,
  });
  const promptVersion = entry.promptVersion ?? APPROX_CACHE_PROMPT_VERSION;
  store.set(contentKey, {
    problemId: String(entry.problemId ?? ''),
    structuredInput: sortKeysDeep(entry.structuredInput ?? {}),
    modelId: normalizeApproxText(entry.modelId),
    promptVersion: normalizeApproxText(promptVersion),
    answer: String(entry.answer ?? ''),
    summary: entry.summary,
    keyPoints: entry.keyPoints,
    nextStep: entry.nextStep,
  });
}

/**
 * 在同 problemId 条目中找最佳近邻（不含精确 contentKey 命中时使用）。
 * @param {{ problemId: *, structuredInput: object }} query
 * @returns {{ candidate: object|null, score: number }}
 */
function findBestNearNeighbor(query) {
  const wantId = String(query.problemId ?? '');
  let best = null;
  let bestScore = 0;
  for (const entry of store.values()) {
    if (entry.problemId !== wantId) continue;
    const score = scoreApproxStructuredInput(query.structuredInput, entry.structuredInput);
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return { candidate: best, score: bestScore };
}

/**
 * 查找近似缓存。
 * @param {{
 *   problemId: *,
 *   structuredInput: object,
 *   modelId: string,
 *   promptVersion?: string,
 * }} query
 * @returns {{
 *   hit: boolean,
 *   score: number,
 *   entry: object|null,
 *   candidate: object|null,
 *   invalidateReason: null|'model_mismatch'|'version_mismatch'|'below_threshold',
 * }}
 */
export function lookupApproxCache(query) {
  readCount += 1;
  const contentKey = buildApproxContentKey({
    problemId: query.problemId,
    structuredInput: query.structuredInput,
  });
  let candidate = store.get(contentKey) ?? null;
  let score = 0;

  if (candidate) {
    score = scoreApproxStructuredInput(query.structuredInput, candidate.structuredInput);
  } else {
    const near = findBestNearNeighbor(query);
    candidate = near.candidate;
    score = near.score;
    if (!candidate || score <= 0) {
      return {
        hit: false,
        score: 0,
        entry: null,
        candidate: null,
        invalidateReason: null,
      };
    }
  }

  const wantModel = normalizeApproxText(query.modelId);
  const wantVersion = normalizeApproxText(query.promptVersion ?? APPROX_CACHE_PROMPT_VERSION);

  if (candidate.modelId !== wantModel) {
    return {
      hit: false,
      score: 0,
      entry: null,
      candidate,
      invalidateReason: 'model_mismatch',
    };
  }
  if (candidate.promptVersion !== wantVersion) {
    return {
      hit: false,
      score: 0,
      entry: null,
      candidate,
      invalidateReason: 'version_mismatch',
    };
  }

  // 命中当且仅当 score >= 门槛；近邻非全等分严格低于门槛 → below_threshold 可测
  if (score < APPROX_CACHE_HIT_THRESHOLD) {
    return {
      hit: false,
      score,
      entry: null,
      candidate,
      invalidateReason: 'below_threshold',
    };
  }

  return {
    hit: true,
    score,
    entry: candidate,
    candidate,
    invalidateReason: null,
  };
}

/**
 * 只窥探是否存在同内容键候选（仍计入一次读）。
 * @param {{ problemId: *, structuredInput: object }} query
 * @returns {object|null}
 */
export function peekApproxCacheCandidate(query) {
  readCount += 1;
  const contentKey = buildApproxContentKey(query);
  const exact = store.get(contentKey);
  if (exact) return exact;
  // 个性化跳过路径：同题近邻也算「已见候选」，须写 invalidated
  const near = findBestNearNeighbor(query);
  return near.score > 0 ? near.candidate : null;
}

/**
 * 当前存储条目数（测码观测：写入后 size 应等于条数，本项不做容量淘汰）。
 * @returns {number}
 */
export function getApproxCacheSize() {
  return store.size;
}
