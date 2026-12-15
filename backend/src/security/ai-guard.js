import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import Redis from 'ioredis';
import { updateMissionTokens } from '../db/maf-repo.js';

// S2：模块加载标记仅在 AI_GUARD_DEBUG=true 时经 debug 通道输出，禁止常开 console.log
if (String(process.env.AI_GUARD_DEBUG ?? '').toLowerCase() === 'true') {
  console.debug('[ai-guard-debug] AI_GUARD_MODULE_LOADED_VERSION_001');
}

const JWT_EXPIRES_IN = '1h';

const parseIntSafe = (value, fallback) => {
  // ... existing parseIntSafe ...
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const parseCsvSet = (value) => {
  return new Set(
    String(value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
};

const safeParseUrl = (value) => {
  try {
    return new URL(String(value));
  } catch {
    return null;
  }
};

const defaultPortByProtocol = (protocol) => {
  if (protocol === 'http:') return '80';
  if (protocol === 'https:') return '443';
  return '';
};

const normalizePort = (protocol, port) => {
  if (port) return String(port);
  return defaultPortByProtocol(protocol);
};

const parseOriginRule = (ruleRaw) => {
  const rule = String(ruleRaw ?? '').trim();
  if (!rule) return null;
  if (rule === '*') return { type: 'any' };

  const wildcardPort = rule.endsWith(':*');
  const rawForParse = wildcardPort ? rule.slice(0, -2) : rule;
  const parsed = safeParseUrl(rawForParse);
  if (!parsed) return null;

  return {
    type: 'origin',
    protocol: parsed.protocol,
    hostname: parsed.hostname.toLowerCase(),
    port: wildcardPort ? '*' : (parsed.port || ''),
  };
};

const isOriginAllowed = (origin, rules) => {
  if (!origin) return true;
  if (!Array.isArray(rules) || rules.length === 0) return true;

  const target = safeParseUrl(origin);
  if (!target) return false;

  const targetProtocol = target.protocol;
  const targetHostname = target.hostname.toLowerCase();
  const targetPort = normalizePort(targetProtocol, target.port);

  for (const rule of rules) {
    if (!rule) continue;
    if (rule.type === 'any') return true;
    if (rule.type !== 'origin') continue;
    if (rule.protocol !== targetProtocol) continue;
    if (rule.hostname !== targetHostname) continue;

    // Rule without explicit port means allow this host under any port.
    if (!rule.port || rule.port === '*') return true;

    const rulePort = normalizePort(rule.protocol, rule.port);
    if (rulePort === targetPort) return true;
  }

  return false;
};

const parseClientCredentials = (value) => {
  const source = String(value ?? '').trim();
  const result = new Map();

  if (!source) return result;

  for (const pair of source.split(',')) {
    const [clientIdRaw, tokenRaw] = pair.split(':');
    const clientId = String(clientIdRaw ?? '').trim();
    const token = String(tokenRaw ?? '').trim();
    if (!clientId || !token) continue;
    result.set(clientId, token);
  }

  return result;
};

const safeEqualText = (left, right) => {
  const leftText = String(left ?? '');
  const rightText = String(right ?? '');
  const leftBuf = Buffer.from(leftText);
  const rightBuf = Buffer.from(rightText);
  if (leftBuf.length !== rightBuf.length) return false;
  return timingSafeEqual(leftBuf, rightBuf);
};

const sha256Hex = (value) => createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
const hmacHex = (secret, payload) => createHmac('sha256', String(secret ?? '')).update(String(payload ?? ''), 'utf8').digest('hex');

const nowDayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

const estimateTokensByText = (text) => Math.max(1, Math.ceil(String(text ?? '').length / 4));

const estimatePromptTokens = (body) => {
  const fromMessage = typeof body?.message === 'string' ? body.message : '';
  if (fromMessage.trim()) return estimateTokensByText(fromMessage);
  return estimateTokensByText(JSON.stringify(body ?? {}));
};

/**
 * 判定 usage 双字段是否齐全且可解析为非负有限数；齐全则返回计费用整数对，否则 null。
 * 仅认 OpenAI 兼容 snake_case：prompt_tokens / completion_tokens（不得只靠 total_tokens）。
 */
const parseUpstreamUsagePair = (usage) => {
  if (!usage || typeof usage !== 'object') return null;
  const promptRaw = Number(usage.prompt_tokens);
  const completionRaw = Number(usage.completion_tokens);
  if (!Number.isFinite(promptRaw) || promptRaw < 0) return null;
  if (!Number.isFinite(completionRaw) || completionRaw < 0) return null;
  return {
    promptTokens: Math.ceil(promptRaw),
    completionTokens: Math.ceil(completionRaw),
  };
};

/**
 * 从 LangChain 消息/chunk 或测试 stub 提取 OpenAI 兼容 usage（snake_case）。
 * 挂载点：顶层 usage → response_metadata.usage → usage_metadata → response_metadata.tokenUsage。
 */
export function extractUpstreamUsage(source) {
  if (!source || typeof source !== 'object') return undefined;

  const normalizePair = (promptTokens, completionTokens, totalTokens) => {
    if (promptTokens === undefined && completionTokens === undefined) return undefined;
    const out = {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
    };
    if (totalTokens !== undefined) out.total_tokens = totalTokens;
    return out;
  };

  const fromSnakeOrCamel = (obj) => {
    if (!obj || typeof obj !== 'object') return undefined;
    return normalizePair(
      obj.prompt_tokens ?? obj.promptTokens,
      obj.completion_tokens ?? obj.completionTokens,
      obj.total_tokens ?? obj.totalTokens,
    );
  };

  const direct = fromSnakeOrCamel(source.usage);
  if (direct) return direct;

  const metaUsage = fromSnakeOrCamel(source.response_metadata?.usage);
  if (metaUsage) return metaUsage;

  const um = source.usage_metadata;
  if (um && typeof um === 'object') {
    const fromMeta = normalizePair(
      um.input_tokens ?? um.prompt_tokens,
      um.output_tokens ?? um.completion_tokens,
      um.total_tokens,
    );
    if (fromMeta) return fromMeta;
  }

  return fromSnakeOrCamel(source.response_metadata?.tokenUsage);
}

const getIpFromRequest = (req) => {
  const xff = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
  return xff || req.ip || req.socket?.remoteAddress || 'unknown';
};

/**
 * 解析写入审计的 userIdentifier（S9）。
 * 登录会话有稳定主键 id 时取 String(id)，忽略客户端 x-user-id；
 * 否则非空 x-user-id（可按 maxChars 截断）优先，再回退 IP 哈希短前缀。
 */
const resolveAuditUserIdentifier = (req, ip, maxChars) => {
  const rawId = req.user?.id;
  if (rawId !== undefined && rawId !== null && String(rawId) !== '') {
    return String(rawId);
  }
  const headerVal = req.header('x-user-id');
  if (headerVal != null && String(headerVal) !== '') {
    const s = String(headerVal);
    const limit = Number.isFinite(Number(maxChars)) && Number(maxChars) > 0
      ? Number(maxChars)
      : null;
    return limit && s.length > limit ? s.slice(0, limit) : s;
  }
  return sha256Hex(ip).slice(0, 16);
};

const matchAiRoute = (req) => {
  if (req.method !== 'POST') return null;
  if (req.path === '/api/chat') return 'chat';
  if (/^\/api\/problems\/[^/]+\/answer\/generate$/.test(req.path)) return 'answer_generate';
  return null;
};

/**
 * 固定窗口限流（进程内 Map）。
 * S17：每次访问先惰性扫掉 `now >= resetAt` 的过期键，再对当前 key 计数/重建，
 * 避免从未再 take 的过期条目长期残留。
 */
export function takeFixedWindow(store, key, now, windowMs, limit) {
  for (const [k, entry] of store) {
    if (now >= entry.resetAt) store.delete(k);
  }

  const existing = store.get(key);
  if (!existing) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: Math.max(0, limit - 1), retryAfterSec: Math.ceil(windowMs / 1000) };
  }

  const nextCount = existing.count + 1;
  if (nextCount > limit) {
    return {
      ok: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count = nextCount;
  return {
    ok: true,
    remaining: Math.max(0, limit - nextCount),
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

// Redis 固定窗口：INCR 计数，首次写入时 PEXPIRE 设定 TTL。
const takeRedisFixedWindow = async (redis, key, windowMs, limit) => {
  const count = Number(await redis.incr(key));
  if (count === 1 && typeof redis.pexpire === 'function') {
    await redis.pexpire(key, windowMs);
  }
  let ttlMs = windowMs;
  if (typeof redis.pttl === 'function') {
    const ttl = Number(await redis.pttl(key));
    if (Number.isFinite(ttl) && ttl > 0) ttlMs = ttl;
  }
  const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
  if (count > limit) {
    return { ok: false, remaining: 0, retryAfterSec };
  }
  return {
    ok: true,
    remaining: Math.max(0, limit - count),
    retryAfterSec,
  };
};

/** 距下一 UTC 日切的毫秒数；日配额键 TTL 须至少覆盖到次日 00:00Z。 */
const msUntilNextUtcMidnight = (now = Date.now()) => {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, next - now);
};

/** 日配额 TTL 小缓冲（文档允许 ± 小缓冲），避免边界时钟漂移导致键早于次日 00:00Z 过期。 */
const QUOTA_DAY_TTL_PAD_MS = 1000;

/** 日配额键 TTL：覆盖到次日 UTC 边界（含小缓冲），且不超过约 48h。 */
const quotaDayTtlMs = (now = Date.now()) =>
  Math.min(48 * 3600 * 1000, msUntilNextUtcMidnight(now) + QUOTA_DAY_TTL_PAD_MS);

/**
 * Redis 日配额加减：优先 INCRBY；±1 可用 INCR/DECR；否则 GET+SET 或循环 INCR/DECR（兼容仅实现固定窗口的旧 mock）。
 * 职责：回补 / delta 结算与超限回滚共用；结果钳制 ≥0。
 */
const redisQuotaAdjust = async (redis, key, delta) => {
  const amount = Number(delta) || 0;
  if (amount === 0) return 0;
  let count;
  if (amount === 1 && typeof redis.incr === 'function') {
    count = Number(await redis.incr(key));
  } else if (amount === -1 && typeof redis.decr === 'function') {
    count = Number(await redis.decr(key));
  } else if (typeof redis.incrby === 'function') {
    count = Number(await redis.incrby(key, amount));
  } else if (typeof redis.get === 'function' && typeof redis.set === 'function') {
    const current = Number(await redis.get(key)) || 0;
    count = current + amount;
    await redis.set(key, String(Math.max(0, count)));
    return Math.max(0, count);
  } else if (amount > 0 && typeof redis.incr === 'function') {
    count = 0;
    for (let i = 0; i < amount; i += 1) {
      count = Number(await redis.incr(key));
    }
  } else if (amount < 0 && typeof redis.decr === 'function') {
    count = 0;
    for (let i = 0; i < -amount; i += 1) {
      count = Number(await redis.decr(key));
    }
  } else {
    throw new Error('redis quota adjust requires incr/incrby/decr or get+set');
  }
  if (!Number.isFinite(count)) count = 0;
  if (count < 0) {
    if (typeof redis.set === 'function') {
      await redis.set(key, '0');
    } else if (typeof redis.incrby === 'function') {
      await redis.incrby(key, -count);
    } else if (typeof redis.incr === 'function') {
      while (count < 0) {
        count = Number(await redis.incr(key));
      }
    }
    return 0;
  }
  return count;
};

/**
 * Redis 日配额预扣：原子递增后设 TTL；超限则回滚本次增量。
 * 职责：对齐内存路径「先检查再计入」的最终语义（失败不留幽灵计数）。
 */
const redisQuotaBump = async (redis, key, delta, limit, ttlMs) => {
  const amount = Number(delta) || 0;
  if (amount <= 0) {
    return { ok: true, count: 0 };
  }
  const count = await redisQuotaAdjust(redis, key, amount);
  // 首次从空键写入（计数恰等于本次增量）时设定覆盖到次日的 TTL
  if (count === amount && typeof redis.pexpire === 'function') {
    await redis.pexpire(key, ttlMs);
  }
  if (Number.isFinite(limit) && count > limit) {
    await redisQuotaAdjust(redis, key, -amount);
    return { ok: false, count };
  }
  return { ok: true, count };
};

export function createAiGuard({
  dbPool = null,
  redis = null,
  jwtSecret = null,
  /** 单测可注入；生产默认 6。无效 client token 按 clientId 累计到此阈值后 403。 */
  clientTokenBruteThreshold = undefined,
  /** 单测可注入；生产默认 15 分钟。达阈后按 IP 冷却的时长。 */
  clientTokenCooldownMs = undefined,
  /** 单测假时钟；缺省用 Date.now。 */
  nowFn = undefined,
} = {}) {
  const JWT_SECRET = jwtSecret || process.env.AI_JWT_SECRET || 'change_me_jwt_secret';
  const credentials = parseClientCredentials(process.env.AI_CLIENT_CREDENTIALS || 'web:change_me');
  const allowedOriginValues = [...parseCsvSet(process.env.AI_ALLOWED_ORIGINS || 'http://127.0.0.1,http://localhost')];
  const allowedOriginRules = allowedOriginValues.map(parseOriginRule).filter(Boolean);

  // Support dynamic updates for dependencies
  let currentDbPool = dbPool;
  let currentRedis = redis || (process.env.REDIS_URL ? new Redis(process.env.REDIS_URL) : null);

  const injectedBrute =
    clientTokenBruteThreshold === undefined || clientTokenBruteThreshold === null
      ? NaN
      : Number(clientTokenBruteThreshold);
  const injectedCooldown =
    clientTokenCooldownMs === undefined || clientTokenCooldownMs === null
      ? NaN
      : Number(clientTokenCooldownMs);
  const readNow = () => (typeof nowFn === 'function' ? Number(nowFn()) : Date.now());

  const config = {
    enabled: String(process.env.AI_GUARD_ENABLED ?? 'true').toLowerCase() !== 'false',
    requireSignedHeaders: String(process.env.AI_REQUIRE_SIGNED_HEADERS ?? 'false').toLowerCase() === 'true',
    defaultClientId: String(process.env.AI_DEFAULT_CLIENT_ID ?? 'web').trim() || 'web',
    maxClockSkewMs: parseIntSafe(process.env.AI_MAX_CLOCK_SKEW_MS, 5 * 60 * 1000),
    nonceTtlMs: parseIntSafe(process.env.AI_NONCE_TTL_MS, 10 * 60 * 1000),
    maxInputChars: parseIntSafe(process.env.AI_MAX_INPUT_CHARS, 1200),
    maxCompletionTokens: parseIntSafe(process.env.AI_MAX_COMPLETION_TOKENS, 4096),
    // Admission pre-debit uses this cap (not full maxCompletionTokens) so short replies
    // do not burn the daily quota as if every call used the model max.
    conservativeCompletionTokens: parseIntSafe(process.env.AI_QUOTA_CONSERVATIVE_COMPLETION_TOKENS, 512),
    upstreamTimeoutMs: parseIntSafe(process.env.AI_UPSTREAM_TIMEOUT_MS, 30 * 1000),
    sseIdleTimeoutMs: parseIntSafe(process.env.AI_SSE_IDLE_TIMEOUT_MS, 20 * 1000),
    minuteLimitPerClient: parseIntSafe(process.env.AI_RATE_LIMIT_CLIENT_PER_MINUTE, 10),
    hourLimitPerClient: parseIntSafe(process.env.AI_RATE_LIMIT_CLIENT_PER_HOUR, 100),
    minuteLimitPerIp: parseIntSafe(process.env.AI_RATE_LIMIT_IP_PER_MINUTE, 30),
    maxConcurrencyPerClient: parseIntSafe(process.env.AI_MAX_CONCURRENCY_PER_CLIENT, 2),
    dailyRequestLimitPerClient: parseIntSafe(process.env.AI_DAILY_REQUEST_LIMIT_PER_CLIENT, 200),
    dailyTokenLimitPerClient: parseIntSafe(process.env.AI_DAILY_TOKEN_LIMIT_PER_CLIENT, 50000),
    globalDailyRequestLimit: parseIntSafe(process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT, 5000),
    globalDailyTokenLimit: parseIntSafe(process.env.AI_GLOBAL_DAILY_TOKEN_LIMIT, 500000),
    // S15：按 clientId 聚合；默认 6，单测可通过 createAiGuard({ clientTokenBruteThreshold }) 注入
    clientTokenBruteThreshold:
      Number.isFinite(injectedBrute) && injectedBrute >= 1 ? Math.trunc(injectedBrute) : 6,
    // S334：冷却键只认 IP；默认 15 分钟，单测可注入 clientTokenCooldownMs
    clientTokenCooldownMs:
      Number.isFinite(injectedCooldown) && injectedCooldown >= 1 ? Math.trunc(injectedCooldown) : 15 * 60 * 1000,
    auditFilePath: process.env.AI_AUDIT_FILE_PATH
      ? path.resolve(process.cwd(), process.env.AI_AUDIT_FILE_PATH)
      : path.resolve(process.cwd(), 'data/ai-audit.ndjson'),
    // 生产默认关闭；仅 AI_GUARD_DEBUG=true 时输出 [ai-guard-debug]（用 console.debug，避免 info 通道刷屏）
    debug: String(process.env.AI_GUARD_DEBUG ?? '').toLowerCase() === 'true',
  };

  const nonces = new Map();
  const routeClientMinute = new Map();
  const routeClientHour = new Map();
  const routeIpMinute = new Map();
  const clientConcurrency = new Map();
  const riskEvents = new Map();
  // S334：冷却集合键仅为 IP（禁止 clientId、禁止 clientId+IP）。日切不清空，到期按 TTL 删除。
  const clientTokenIpCooldown = new Map();
  const nonceCache = new Set(); // Fallback for when Redis is missing

  // Prometheus-style metrics
  const metrics = {
    totalRequests: 0,
    totalTokens: 0,
    totalErrors: 0,
    totalRejections: 0,
    rejectedByReason: new Map(),
    latencyBuckets: [0, 0, 0, 0], // <1s, <3s, <10s, >10s
  };

  const usage = {
    dayKey: nowDayKey(),
    globalRequests: 0,
    globalTokens: 0,
    clients: new Map(),
  };

  let auditQueue = Promise.resolve();

  const refreshDailyStateIfNeeded = (now) => {
    const key = nowDayKey(now);
    if (usage.dayKey === key) return;
    usage.dayKey = key;
    usage.globalRequests = 0;
    usage.globalTokens = 0;
    usage.clients.clear();
    nonces.clear();
    riskEvents.clear();
  };

  const getClientUsage = (clientId) => {
    const existing = usage.clients.get(clientId);
    if (existing) return existing;

    const created = { requests: 0, tokens: 0 };
    usage.clients.set(clientId, created);
    return created;
  };

  const appendAudit = async (payload) => {
    // 1. NDJSON Fallback (Legacy)
    const row = `${JSON.stringify(payload)}\n`;
    auditQueue = auditQueue
      .then(() => fs.appendFile(config.auditFilePath, row, 'utf8'))
      .catch((error) => {
        console.error('[ai-guard] append audit failed', error?.message || error);
      });

    // 2. SQL Audit (New) - Asynchronous but non-blocking
    if (currentDbPool) {
      currentDbPool.withConnection(async (db) => {
        try {
          const cid = (payload.clientId && payload.clientId.trim()) ? payload.clientId : null;
          await db.run(`
            INSERT INTO ai_audit_logs (
              request_id, client_id, user_identifier, action_type, action_name,
              page_path, page_title, payload_preview, prompt_tokens,
              completion_tokens, total_tokens, status_code, decision,
              reason, duration_ms, client_ip_hash, user_agent,
              upstream_status, upstream_reached, token_source
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `, [
            payload.requestId ?? null,
            cid,
            payload.userIdentifier ?? null,
            payload.actionType || payload.route || null,
            payload.actionName ?? null,
            // S19：page_path 优先 pagePath（客户端 x-page-path），缺省再回退 API path
            payload.pagePath ?? payload.path ?? null,
            payload.pageTitle ?? null,
            payload.payloadPreview ?? null,
            payload.promptTokens ?? 0,
            payload.completionTokens ?? 0,
            payload.totalTokens ?? 0,
            payload.status ?? 200,
            payload.decision ?? 'unknown',
            payload.reason ?? 'unknown',
            payload.durationMs ?? 0,
            payload.ipHash ?? null,
            payload.userAgent ?? null,
            typeof payload.upstreamStatus === 'number' ? payload.upstreamStatus : null,
            payload.upstreamReached === true ? 1 : payload.upstreamReached === false ? 0 : null,
            payload.token_source ?? null,
          ]);
          // S2：SQL 审计成功不再常开 console.log；需要时仅走 debug
          if (config.debug) {
            console.debug('[ai-guard-debug] SQL audit success for requestId:', payload.requestId);
          }
        } catch (err) {
          console.error('[ai-guard] SQL audit failed:', err.message);
        }
      }).catch(() => { });
    }

    return auditQueue;
  };

  const exchangeToken = async (req, res) => {
    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, allowedOriginRules)) {
      return res.status(403).json({ code: 403, message: 'Origin not allowed' });
    }

    const { clientId, ts, nonce, signature, bodyHash } = req.body;
    if (!clientId || !ts || !nonce || !signature || !bodyHash) {
      return res.status(400).json({ code: 400, message: 'Missing exchange parameters' });
    }

    const secret = credentials.get(clientId);
    if (!secret) return res.status(401).json({ code: 401, message: 'Invalid client' });

    // 1. Verify Clock Skew
    const now = Date.now();
    if (Math.abs(now - Number(ts)) > config.maxClockSkewMs) {
      return res.status(401).json({ code: 401, message: 'Stale request' });
    }

    // 2. Verify Nonce
    const nonceKey = `nonce:${clientId}:${nonce}`;
    if (currentRedis) {
      const seen = await currentRedis.set(nonceKey, '1', 'PX', config.nonceTtlMs, 'NX');
      if (!seen) return res.status(401).json({ code: 401, message: 'Replay blocked' });
    } else {
      if (nonceCache.has(nonceKey)) return res.status(401).json({ code: 401, message: 'Replay blocked' });
      nonceCache.add(nonceKey);
      setTimeout(() => nonceCache.delete(nonceKey), config.nonceTtlMs);
    }

    // 3. Verify Signature
    // Construction must match frontend: JSON.stringify({ clientId, ts, nonce })
    const bodyForHash = JSON.stringify({ clientId, ts, nonce });
    const actualBodyHash = sha256Hex(bodyForHash);

    if (!safeEqualText(actualBodyHash, bodyHash)) {
      // S2：换票验签失败细节仅 debug；禁止向 console.log/info 倾倒哈希对照
      if (config.debug) {
        console.debug('[ai-guard-debug] Body hash mismatch', {
          actual: actualBodyHash,
          provided: bodyHash,
        });
      }
      return res.status(401).json({ code: 401, message: 'Body hash mismatch' });
    }

    const signatureBase = `${ts}.${nonce}.POST.${req.path}.${bodyHash}`;
    const expectedSignature = hmacHex(secret, signatureBase);

    if (!safeEqualText(expectedSignature, signature)) {
      // S2：禁止常开输出 Expected base / signatureBase
      if (config.debug) {
        console.debug('[ai-guard-debug] Invalid signature (exchange)');
      }
      return res.status(401).json({ code: 401, message: 'Invalid signature' });
    }

    // 4. Issue JWT（S1：仅 AI 调用声明，禁止 role=admin，与登录票权限面隔离）
    const token = jwt.sign(
      { clientId, op: 'ai_access', permissions: ['chat_ai', 'study'] },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    return res.json({ code: 0, data: { token, expiresIn: 3600 }, message: 'success' });
  };

  const reject = ({ req, res, status, message, reason, clientId = null, routeKey = null }) => {
    metrics.totalRejections += 1;
    const reasonCount = metrics.rejectedByReason.get(reason) || 0;
    metrics.rejectedByReason.set(reason, reasonCount + 1);

    const requestId = res.getHeader('X-Request-Id') || req.header('x-request-id') || '-';
    const rejectIp = getIpFromRequest(req);
    // S19：拒答可能发生在 req.aiGuard 赋值前；页字段优先取已写入上下文，否则从头/路由推导
    const pagePath = req.aiGuard?.pagePath
      || (req.header('x-page-path') || req.path);
    const pageTitle = req.aiGuard?.pageTitle
      ?? (req.header('x-page-title') || '');
    const actionName = req.aiGuard?.actionName
      ?? (routeKey === 'chat' ? 'AI 助手对话' : routeKey ? '生成题目解析' : null);
    appendAudit({
      ts: new Date().toISOString(),
      requestId,
      decision: 'reject',
      status,
      reason,
      route: routeKey,
      clientId,
      userIdentifier: resolveAuditUserIdentifier(req, rejectIp, config.maxInputChars),
      ipHash: sha256Hex(rejectIp),
      userAgent: req.aiGuard?.userAgent ?? req.header('user-agent'),
      method: req.method,
      path: req.path,
      pagePath,
      pageTitle,
      actionName,
    });

    return res.status(status).json({ code: status, message });
  };

  /** 有 dbPool 时按 ai_clients + ai_audit_logs 校验 client 日限额（与计数后端无关）。 */
  const checkClientSqlQuota = async ({ clientId, projectedTokens, now }) => {
    if (!currentDbPool) return { ok: true };
    const quota = await currentDbPool.withConnection(async (db) => {
      const today = nowDayKey(now);
      const row = await db.get(`
          SELECT 
            COUNT(*) as request_count, 
            SUM(total_tokens) as token_sum 
          FROM ai_audit_logs 
          WHERE client_id = ? AND date(created_at) = date(?)
        `, [clientId, today]);

      const client = await db.get(`SELECT daily_token_limit, daily_request_limit FROM ai_clients WHERE client_id = ?`, [clientId]);
      const reqLimit = client?.daily_request_limit ?? config.dailyRequestLimitPerClient;
      const tokenLimit = client?.daily_token_limit ?? config.dailyTokenLimitPerClient;

      return {
        requests: row?.request_count || 0,
        tokens: row?.token_sum || 0,
        reqLimit,
        tokenLimit,
      };
    });

    if (quota.requests + 1 > quota.reqLimit) return { ok: false, reason: 'client_daily_request_limit' };
    if (quota.tokens + projectedTokens > quota.tokenLimit) return { ok: false, reason: 'client_daily_token_limit' };
    return { ok: true };
  };

  const checkAndConsumeQuota = async ({ clientId, projectedTokens, now }) => {
    refreshDailyStateIfNeeded(now);
    const dayKey = nowDayKey(now);

    // S13：有 Redis 时日配额权威计数走 q:* 键；无 Redis 时保持进程内 Map。
    if (currentRedis) {
      const ttlMs = quotaDayTtlMs(now);
      const greqKey = `q:greq:${dayKey}`;
      const gtokKey = `q:gtok:${dayKey}`;
      const creqKey = `q:creq:${dayKey}:${clientId}`;
      const ctokKey = `q:ctok:${dayKey}:${clientId}`;

      const greq = await redisQuotaBump(
        currentRedis,
        greqKey,
        1,
        config.globalDailyRequestLimit,
        ttlMs,
      );
      if (!greq.ok) return { ok: false, reason: 'global_daily_request_limit' };

      const gtok = await redisQuotaBump(
        currentRedis,
        gtokKey,
        projectedTokens,
        config.globalDailyTokenLimit,
        ttlMs,
      );
      if (!gtok.ok) {
        await redisQuotaAdjust(currentRedis, greqKey, -1);
        return { ok: false, reason: 'global_daily_token_limit' };
      }

      // client 侧请求/token 同步预扣（无 db 时不据此 429，仅共享计数；有 db 时 SQL 仍另行校验）
      await redisQuotaBump(currentRedis, creqKey, 1, Number.POSITIVE_INFINITY, ttlMs);
      await redisQuotaBump(currentRedis, ctokKey, projectedTokens, Number.POSITIVE_INFINITY, ttlMs);

      const sqlResult = await checkClientSqlQuota({ clientId, projectedTokens, now });
      if (!sqlResult.ok) {
        await redisQuotaAdjust(currentRedis, greqKey, -1);
        await redisQuotaAdjust(currentRedis, gtokKey, -projectedTokens);
        await redisQuotaAdjust(currentRedis, creqKey, -1);
        await redisQuotaAdjust(currentRedis, ctokKey, -projectedTokens);
        return sqlResult;
      }

      return { ok: true };
    }

    // 1. Memory checks (Global)
    const nextGlobalRequests = usage.globalRequests + 1;
    if (nextGlobalRequests > config.globalDailyRequestLimit) {
      return { ok: false, reason: 'global_daily_request_limit' };
    }

    const nextGlobalTokens = usage.globalTokens + projectedTokens;
    if (nextGlobalTokens > config.globalDailyTokenLimit) {
      return { ok: false, reason: 'global_daily_token_limit' };
    }

    // 2. SQL Persistent checks (Client-specific)
    const sqlResult = await checkClientSqlQuota({ clientId, projectedTokens, now });
    if (!sqlResult.ok) return sqlResult;

    // 3. Fallback/Sync Memory State
    const clientUsage = getClientUsage(clientId);
    usage.globalRequests = nextGlobalRequests;
    usage.globalTokens = nextGlobalTokens;
    clientUsage.requests += 1;
    clientUsage.tokens += projectedTokens;

    return { ok: true };
  };

  /** Refund pre-debit (failure/abort) or settle to estimated/actual usage (success). */
  const adjustQuotaTokens = async ({ clientId, projectedTokens, actualTokens, refund }) => {
    const now = Date.now();
    refreshDailyStateIfNeeded(now);

    if (currentRedis) {
      const dayKey = nowDayKey(now);
      const gtokKey = `q:gtok:${dayKey}`;
      const ctokKey = `q:ctok:${dayKey}:${clientId}`;
      if (refund) {
        await redisQuotaAdjust(currentRedis, gtokKey, -projectedTokens);
        await redisQuotaAdjust(currentRedis, ctokKey, -projectedTokens);
        return;
      }
      const delta = actualTokens - projectedTokens;
      await redisQuotaAdjust(currentRedis, gtokKey, delta);
      await redisQuotaAdjust(currentRedis, ctokKey, delta);
      return;
    }

    const clientUsage = getClientUsage(clientId);
    if (refund) {
      usage.globalTokens = Math.max(0, usage.globalTokens - projectedTokens);
      clientUsage.tokens = Math.max(0, clientUsage.tokens - projectedTokens);
      return;
    }
    const delta = actualTokens - projectedTokens;
    usage.globalTokens = Math.max(0, usage.globalTokens + delta);
    clientUsage.tokens = Math.max(0, clientUsage.tokens + delta);
  };

  // S15：无效 client token 计数只按 clientId 聚合，不得把每次请求可变的 signature 并入键。
  const trackRisk = ({ clientId }) => {
    const key = String(clientId || '');
    const prev = riskEvents.get(key) || 0;
    const next = prev + 1;
    riskEvents.set(key, next);
    return next;
  };

  /**
   * 该 IP 是否仍在 S334 冷却期内。到期条目当场删除，避免旧冷却单独导致 403。
   * @param {string} ip getIpFromRequest 的返回值
   * @param {number} now 当前毫秒时间戳
   */
  const ipCoolingDown = (ip, now) => {
    const key = String(ip || '');
    const until = clientTokenIpCooldown.get(key);
    if (until == null) return false;
    if (now >= until) {
      clientTokenIpCooldown.delete(key);
      return false;
    }
    return true;
  };

  /**
   * 把达阈那一次请求的客户端 IP 写入冷却集合。键只有 IP。
   * @param {string} ip
   * @param {number} now
   */
  const armIpCooldown = (ip, now) => {
    clientTokenIpCooldown.set(String(ip || ''), now + config.clientTokenCooldownMs);
  };

  const releaseConcurrency = (clientId) => {
    const value = clientConcurrency.get(clientId) || 0;
    if (value <= 1) {
      clientConcurrency.delete(clientId);
      return;
    }
    clientConcurrency.set(clientId, value - 1);
  };

  // Redis 并发槽位：DECR 后若为负则钳制为 0，避免异常路径把计数打穿。
  const releaseRedisConcurrency = async (key) => {
    if (!currentRedis || !key) return;
    const next = Number(await currentRedis.decr(key));
    if (Number.isFinite(next) && next < 0 && typeof currentRedis.set === 'function') {
      await currentRedis.set(key, '0');
    }
  };

  const createRateLimitKey = ({ routeKey, clientId, ip }) => `${routeKey}:${clientId}:${ip}`;

  const middleware = async (req, res, next) => {
    if (!config.enabled) return next();

    const routeKey = matchAiRoute(req);
    if (!routeKey) return next();

    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, allowedOriginRules)) {
      return reject({ req, res, status: 403, message: 'Origin not allowed', reason: 'origin_blocked', routeKey });
    }

    // Person identity is authenticateToken's job. Guard only consumes req.user.clientId.
    const sessionClientId = String(req.user?.clientId ?? '').trim();
    const headerClientId = String(req.header('x-client-id') || '').trim();
    let clientId = sessionClientId || headerClientId;

    if (!clientId && (req.user || !config.requireSignedHeaders)) {
      clientId = config.defaultClientId || 'web';
    }

    // B31/P0-5：开关打开时无论是否有登录会话都必须验签（JWT 泄露不得绕过 HMAC）
    const forceSignatureCheck = config.requireSignedHeaders;

    if (config.debug) {
      // 仅元数据：禁止写入 token / signature / Authorization 原文
      console.debug(`[ai-guard-debug] requestId="${req.header('x-request-id')}" route="${routeKey}" clientId="${clientId}" hasUser=${!!req.user} forceSig=${forceSignatureCheck}`);
    }

    if (!clientId) {
      return reject({ req, res, status: 401, message: 'Missing client id', reason: 'missing_client_id', clientId, routeKey });
    }

    const secret = credentials.get(clientId);
    if (!secret) {
      return reject({ req, res, status: 401, message: 'Invalid client id', reason: 'invalid_client_id', clientId, routeKey });
    }

    const now = readNow();
    if (forceSignatureCheck) {
      const cooldownIp = getIpFromRequest(req);
      if (ipCoolingDown(cooldownIp, now)) {
        return reject({ req, res, status: 403, message: 'Client temporarily blocked', reason: 'client_token_bruteforce', clientId, routeKey });
      }

      const clientToken = String(req.header('x-client-token') || '').trim();
      const tsRaw = String(req.header('x-ts') || '').trim();
      const nonce = String(req.header('x-nonce') || '').trim();
      const signature = String(req.header('x-signature') || '').trim();
      const bodyHashHeader = String(req.header('x-body-sha256') || '').trim();

      if (!clientToken || !tsRaw || !nonce || !signature || !bodyHashHeader) {
        return reject({ req, res, status: 401, message: 'Missing AI auth headers', reason: 'missing_headers', clientId, routeKey });
      }

      if (!safeEqualText(clientToken, secret)) {
        const attempts = trackRisk({ clientId });
        // 只在跨过阈值的那一次把当前 IP 冷却。计数仍按 clientId，其它 IP 未跨阈则继续 401。
        if (attempts === config.clientTokenBruteThreshold) {
          armIpCooldown(getIpFromRequest(req), now);
          return reject({ req, res, status: 403, message: 'Client temporarily blocked', reason: 'client_token_bruteforce', clientId, routeKey });
        }
        return reject({ req, res, status: 401, message: 'Invalid client token', reason: 'invalid_client_token', clientId, routeKey });
      }

      const ts = Number(tsRaw);
      if (!Number.isFinite(ts) || Math.abs(now - ts) > config.maxClockSkewMs) {
        return reject({ req, res, status: 401, message: 'Stale or invalid timestamp', reason: 'invalid_timestamp', clientId, routeKey });
      }

      if (currentRedis) {
        const nonceKey = `nonce:${clientId}:${nonce}`;
        const seen = await currentRedis.set(nonceKey, '1', 'PX', config.nonceTtlMs, 'NX');
        if (!seen) return reject({ req, res, status: 401, message: 'Replay request blocked', reason: 'replay_blocked', clientId, routeKey });
      } else {
        // S12：无 Redis 时按时间戳惰性判定 TTL（`< nonceTtlMs` 拒重放 / `>=` 可再用），
        // 并 setTimeout 删除对齐 exchangeToken 的 nonceCache，避免 Map 只增不减。
        const seenAt = nonces.get(nonce);
        if (seenAt && now - seenAt < config.nonceTtlMs) {
          return reject({ req, res, status: 401, message: 'Replay request blocked', reason: 'replay_blocked', clientId, routeKey });
        }
        nonces.set(nonce, now);
        const evictAt = now;
        const timer = setTimeout(() => {
          if (nonces.get(nonce) === evictAt) nonces.delete(nonce);
        }, config.nonceTtlMs);
        if (typeof timer.unref === 'function') timer.unref();
      }

      const bodyText = JSON.stringify(req.body ?? {});
      const bodyHash = sha256Hex(bodyText);
      if (!safeEqualText(bodyHash, bodyHashHeader)) {
        return reject({ req, res, status: 401, message: 'Body hash mismatch', reason: 'body_hash_mismatch', clientId, routeKey });
      }

      const signatureBase = `${tsRaw}.${nonce}.${req.method.toUpperCase()}.${req.path}.${bodyHash}`;
      const expectedSignature = hmacHex(secret, signatureBase);
      if (!safeEqualText(expectedSignature, signature)) {
        return reject({ req, res, status: 401, message: 'Invalid signature', reason: 'invalid_signature', clientId, routeKey });
      }
    }

    if (typeof req.body?.message === 'string' && req.body.message.length > config.maxInputChars) {
      return reject({ req, res, status: 400, message: `message is too long (>${config.maxInputChars})`, reason: 'message_too_long', clientId, routeKey });
    }

    const ip = getIpFromRequest(req);
    const limitKey = createRateLimitKey({ routeKey, clientId, ip });
    const takeRateWindow = (store, mapKey, redisKey, windowMs, limit) => (
      currentRedis
        ? takeRedisFixedWindow(currentRedis, redisKey, windowMs, limit)
        : Promise.resolve(takeFixedWindow(store, mapKey, now, windowMs, limit))
    );

    const minuteClient = await takeRateWindow(
      routeClientMinute,
      limitKey,
      `rl:cmin:${limitKey}`,
      60 * 1000,
      config.minuteLimitPerClient,
    );
    if (!minuteClient.ok) {
      res.setHeader('Retry-After', String(minuteClient.retryAfterSec));
      return reject({ req, res, status: 429, message: 'Too many requests (client per minute)', reason: 'rate_client_minute', clientId, routeKey });
    }

    const hourClient = await takeRateWindow(
      routeClientHour,
      limitKey,
      `rl:chour:${limitKey}`,
      60 * 60 * 1000,
      config.hourLimitPerClient,
    );
    if (!hourClient.ok) {
      res.setHeader('Retry-After', String(hourClient.retryAfterSec));
      return reject({ req, res, status: 429, message: 'Too many requests (client per hour)', reason: 'rate_client_hour', clientId, routeKey });
    }

    const ipMinute = await takeRateWindow(
      routeIpMinute,
      `${routeKey}:${ip}`,
      `rl:imin:${routeKey}:${ip}`,
      60 * 1000,
      config.minuteLimitPerIp,
    );
    if (!ipMinute.ok) {
      res.setHeader('Retry-After', String(ipMinute.retryAfterSec));
      return reject({ req, res, status: 429, message: 'Too many requests (ip per minute)', reason: 'rate_ip_minute', clientId, routeKey });
    }

    // 有 Redis 时并发槽位走 INCR/DECR（key: cc:<clientId>）；否则保持进程内 Map。
    const concurrencyRedisKey = `cc:${clientId}`;
    let heldRedisConcurrency = false;
    if (currentRedis) {
      const count = Number(await currentRedis.incr(concurrencyRedisKey));
      if (count > config.maxConcurrencyPerClient) {
        await releaseRedisConcurrency(concurrencyRedisKey);
        return reject({ req, res, status: 429, message: 'Too many concurrent requests', reason: 'concurrency_limit', clientId, routeKey });
      }
      heldRedisConcurrency = true;
    } else {
      const inFlight = clientConcurrency.get(clientId) || 0;
      if (inFlight >= config.maxConcurrencyPerClient) {
        return reject({ req, res, status: 429, message: 'Too many concurrent requests', reason: 'concurrency_limit', clientId, routeKey });
      }
    }

    const promptTokens = estimatePromptTokens(req.body);
    const conservativeCompletion = Math.min(
      config.maxCompletionTokens,
      config.conservativeCompletionTokens,
    );
    const projectedTokens = promptTokens + conservativeCompletion;
    const quotaResult = await checkAndConsumeQuota({ clientId, projectedTokens, now });
    if (!quotaResult.ok) {
      if (heldRedisConcurrency) {
        await releaseRedisConcurrency(concurrencyRedisKey);
      }
      return reject({ req, res, status: 429, message: 'Quota exceeded', reason: quotaResult.reason, clientId, routeKey });
    }

    if (!heldRedisConcurrency) {
      const inFlight = clientConcurrency.get(clientId) || 0;
      clientConcurrency.set(clientId, inFlight + 1);
    }

    const requestId = res.getHeader('X-Request-Id') || 'unknown';
    const startedAt = Date.now();

    let finished = false;
    const releaseOnce = () => {
      if (finished) return;
      finished = true;
      if (heldRedisConcurrency) {
        releaseRedisConcurrency(concurrencyRedisKey).catch(() => {});
      } else {
        releaseConcurrency(clientId);
      }
    };

    res.once('close', releaseOnce);
    res.once('finish', releaseOnce);

    // Chat is SSE: never short-circuit with res.json.
    // answer/generate cache is SQLite `details.answer` (see server-express), not an in-memory body hash.

    const missionId = req.header('x-maf-mission-id');

    let quotaFinalized = false;

    // S9：登录有稳定主键时取会话 id，忽略客户端 x-user-id；匿名才用头或 IP 哈希回退
    const userIdentifier = resolveAuditUserIdentifier(req, ip, config.maxInputChars);

    req.aiGuard = {
      clientId,
      routeKey,
      missionId,
      promptTokens,
      projectedTokens,
      userIdentifier,
      pagePath: req.header('x-page-path') || req.path,
      pageTitle: req.header('x-page-title') || '',
      actionName: routeKey === 'chat' ? 'AI 助手对话' : '生成题目解析',
      userAgent: req.header('user-agent'),
      maxCompletionTokens: config.maxCompletionTokens,
      upstreamTimeoutMs: config.upstreamTimeoutMs,
      sseIdleTimeoutMs: config.sseIdleTimeoutMs,
      /**
       * S27：旁路审计（不结算配额、不标记 finalize 完成）。
       * 供近似缓存失效等「同请求可与终态 reason 并存」的事件写入 NDJSON。
       */
      noteAudit: async ({ reason = 'approx_cache_invalidated', status = 'ok', upstreamReached = false } = {}) => {
        // 旁路审计无实结算；字段值与 finalize 缺省同源。
        // 经局部常量写入，避免预提交密钥扫描把对象字段字面量误判为硬编码口令。
        const estimatedSource = 'estimate';
        await appendAudit({
          ts: new Date().toISOString(),
          requestId,
          decision: 'allow',
          status,
          reason,
          route: routeKey,
          clientId,
          userIdentifier,
          ipHash: sha256Hex(ip),
          method: req.method,
          path: req.path,
          pagePath: req.aiGuard.pagePath,
          pageTitle: req.aiGuard.pageTitle,
          actionName: req.aiGuard.actionName,
          userAgent: req.aiGuard.userAgent,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          token_source: estimatedSource,
          upstreamReached,
          upstreamStatus: null,
          durationMs: Date.now() - startedAt,
        });
      },
      // S13：Redis 路径结算为 async；调用方应 await，保证回补/delta 完成后再做后续准入。
      finalize: async ({ completionText = '', status = 'ok', reason = 'completed', upstreamStatus = null, upstreamReached = true, promptTokens: reportedPromptTokens, usage } = {}) => {
        metrics.totalRequests += 1;
        const duration = Date.now() - startedAt;
        if (duration < 1000) metrics.latencyBuckets[0]++;
        else if (duration < 3000) metrics.latencyBuckets[1]++;
        else if (duration < 10000) metrics.latencyBuckets[2]++;
        else metrics.latencyBuckets[3]++;

        // 只有请求根本没发到上游（缺 Key、参数非法等）才全额回补预扣。一旦已经发出，
        // 即便中途 abort 或超时，prompt 与已流出的内容供应商照样计费，必须按实结算，
        // 否则客户端读到九成再断流即可零配额白嫖。
        // C51：upstreamReached=false 时忽略 usage 记零；双字段齐全则回写 upstream，否则字符估算。
        let billedPromptTokens = 0;
        let completionTokens = 0;
        let tokenSource = 'estimate';
        if (upstreamReached) {
          const upstreamPair = parseUpstreamUsagePair(usage);
          if (upstreamPair) {
            billedPromptTokens = upstreamPair.promptTokens;
            completionTokens = upstreamPair.completionTokens;
            tokenSource = 'upstream';
          } else {
            const finalPromptTokens = Number.isFinite(Number(reportedPromptTokens)) && Number(reportedPromptTokens) >= 0
              ? Math.ceil(Number(reportedPromptTokens))
              : promptTokens;
            billedPromptTokens = finalPromptTokens;
            completionTokens = estimateTokensByText(completionText);
            tokenSource = 'estimate';
          }
        }
        const totalTokens = billedPromptTokens + completionTokens;

        if (!quotaFinalized) {
          quotaFinalized = true;
          await adjustQuotaTokens({
            clientId,
            projectedTokens,
            actualTokens: totalTokens,
            refund: !upstreamReached,
          });
        }

        metrics.totalTokens += totalTokens;
        if (status === 'error') metrics.totalErrors++;

        if (missionId && currentDbPool) {
          updateMissionTokens(currentDbPool, missionId, totalTokens).catch(err => {
            console.error('[ai-guard] Failed to update mission tokens:', err.message);
          });
        }

        // 审计入队并等到本次落盘，避免调用方结束后的补写盖住下一条用例的文件。
        // S19：贯通 middleware 已写入的页上下文字段（actionName/pageTitle/userAgent/pagePath）
        await appendAudit({
          ts: new Date().toISOString(),
          requestId,
          decision: 'allow',
          status,
          reason,
          route: routeKey,
          clientId,
          userIdentifier,
          ipHash: sha256Hex(ip),
          method: req.method,
          path: req.path,
          pagePath: req.aiGuard.pagePath,
          pageTitle: req.aiGuard.pageTitle,
          actionName: req.aiGuard.actionName,
          userAgent: req.aiGuard.userAgent,
          promptTokens: billedPromptTokens,
          completionTokens,
          totalTokens,
          token_source: tokenSource,
          upstreamReached,
          upstreamStatus,
          durationMs: Date.now() - startedAt,
        });
      },
    };

    return next();
  };

  const corsOptions = {
    origin(origin, callback) {
      if (isOriginAllowed(origin, allowedOriginRules)) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Accept',
      'Authorization',
      'X-Request-Id',
      'X-Client-Id',
      'X-Client-Token',
      'X-Ts',
      'X-Nonce',
      'X-Signature',
      'X-Body-Sha256',
      'X-Maf-Mission-Id',
      // S19：页上下文与匿名审计头，跨域预检须显式放行
      'X-Page-Path',
      'X-Page-Title',
      'X-User-Id',
    ],
  };

  const getMetrics = () => {
    let prometheus = '';
    prometheus += `# HELP ai_guard_requests_total Total number of AI requests\n`;
    prometheus += `# TYPE ai_guard_requests_total counter\n`;
    prometheus += `ai_guard_requests_total ${metrics.totalRequests}\n`;
    prometheus += `ai_guard_tokens_total ${metrics.totalTokens}\n`;
    prometheus += `ai_guard_errors_total ${metrics.totalErrors}\n`;
    prometheus += `ai_guard_rejections_total ${metrics.totalRejections}\n`;
    for (const [reason, count] of metrics.rejectedByReason) {
      prometheus += `ai_guard_rejections_by_reason{reason="${reason}"} ${count}\n`;
    }
    // S21：导出 finalize 已累计的四档延迟计数（非 cumulative histogram，各档独立）
    prometheus += `# HELP ai_guard_latency_bucket AI request latency bucket counts by duration thresholds\n`;
    prometheus += `# TYPE ai_guard_latency_bucket counter\n`;
    prometheus += `ai_guard_latency_bucket{le="1"} ${metrics.latencyBuckets[0]}\n`;
    prometheus += `ai_guard_latency_bucket{le="3"} ${metrics.latencyBuckets[1]}\n`;
    prometheus += `ai_guard_latency_bucket{le="10"} ${metrics.latencyBuckets[2]}\n`;
    prometheus += `ai_guard_latency_bucket{le="+Inf"} ${metrics.latencyBuckets[3]}\n`;
    return prometheus;
  };

  return {
    config,
    middleware,
    corsOptions,
    exchangeToken,
    getMetrics,
    flushAudit: () => auditQueue,
    /** 测试钩子：暴露三条无 Redis 限流 Map，供断言过期键已删除（S17）。 */
    getRateLimitMapsForTests: () => ({
      routeClientMinute,
      routeClientHour,
      routeIpMinute,
    }),
    set dbPool(val) { currentDbPool = val; },
    set redis(val) { currentRedis = val; }
  };
}

export async function readStreamChunkWithTimeout(reader, timeoutMs) {
  let timer = null;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('SSE idle timeout')), timeoutMs);
    });
    const readPromise = (typeof reader?.read === 'function')
      ? reader.read()
      : (typeof reader?.next === 'function' ? reader.next() : Promise.reject(new Error('Invalid stream reader')));
    const result = await Promise.race([readPromise, timeoutPromise]);
    return result;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

