/**
 * S340：只读锁文档与 example 对 AI_JWT_SECRET 的如实说明。
 * 不启动 Express、不发 HTTP、不改 ai-guard.js / server-express.js 取值顺序。
 * 产品验收手册第 2–4 章无对应 AC 行：使用产品的人看不到部署说明变化。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const DEPLOY_DOC = path.join(REPO_ROOT, 'docs/deployment-and-operations.md');
const ECS_DOC = path.join(REPO_ROOT, 'docs/deploy-aliyun-ecs.md');
const BACKEND_EXAMPLE = path.join(REPO_ROOT, 'backend/.env.example');
const SERVER_SRC = path.join(REPO_ROOT, 'backend/src/server-express.js');
const GUARD_SRC = path.join(REPO_ROOT, 'backend/src/security/ai-guard.js');

const JWT_INJECT_RE = /服务端以 [`']?JWT_SECRET[`']? 注入 Guard/;
const SHARED_SECRET_RE = /换票 JWT 与登录票同用 [`']?JWT_SECRET[`']? 签发和校验/;
const FALLBACK_READ_RE = /单独调用 [`']?createAiGuard[`']?[\s\S]{0,20}未注入密钥时才会读取/;
const UNUSED_IN_DEPLOY_RE = /常规部署无需配置/;
const OLD_GUARD_SECRET_RE = /AI 防护网关内部 JWT 签名密钥/;

/**
 * 按 ATX 切出部署文档 §3（标题含「环境变量」）至下一同级标题。
 * @param {string} md
 * @returns {string}
 */
function extractSection3(md) {
  const lines = md.split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^##\s+3\./.test(lines[i]) && /环境变量/.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/**
 * 取出 §3 表中第一列为指定键名的整行。
 * @param {string} section3
 * @param {string} name
 * @returns {string}
 */
function findTableRowForName(section3, name) {
  for (const line of section3.split('\n')) {
    if (!/^\|/.test(line) || /^\|\s*:?-+:?\s*\|/.test(line)) continue;
    const parts = line.split('|').slice(1, -1).map((c) => c.trim());
    if (parts.length === 0) continue;
    const first = parts[0].replace(/`/g, '');
    if (first === name) return line;
  }
  return '';
}

/**
 * 收集 `.env.example` 中指定 KEY 行及其前连续 `#` 注释。
 * @param {string} text
 * @param {string} key
 * @returns {string}
 */
function collectKeyAdjacentComments(text, key) {
  const lines = text.split('\n');
  const keyLineRe = new RegExp(`^${key}=`);
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (keyLineRe.test(lines[i].trim())) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return '';
  let start = idx;
  while (start > 0 && lines[start - 1].trim().startsWith('#')) start -= 1;
  return lines.slice(start, idx).join('\n');
}

/**
 * 切出 ECS 手册「生成 N 组随机强密钥」起到下一条 vim 命令之前的代码块片段。
 * @param {string} md
 * @returns {string}
 */
function extractEcsKeygenBlock(md) {
  const lines = md.split('\n');
  const start = lines.findIndex((line) => /生成 \d+ 组随机强密钥/.test(line));
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^vim\s+/.test(lines[i].trim()) || lines[i].trim() === '```') {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/**
 * 断言一段说明同时包含 S340 要求的四句事实。
 * @param {string} text
 * @param {string} where
 */
function assertHonestJwtSecretCopy(text, where) {
  assert.ok(JWT_INJECT_RE.test(text), `${where} 须写明服务端以 JWT_SECRET 注入 Guard`);
  assert.ok(SHARED_SECRET_RE.test(text), `${where} 须写明换票 JWT 与登录票同用 JWT_SECRET 签发和校验`);
  assert.ok(FALLBACK_READ_RE.test(text), `${where} 须写明 AI_JWT_SECRET 仅在单独调用 createAiGuard 且未注入密钥时才会读取`);
  assert.ok(UNUSED_IN_DEPLOY_RE.test(text), `${where} 须写明常规部署无需配置`);
  assert.equal(OLD_GUARD_SECRET_RE.test(text), false, `${where} 不得再把该键写成独立网关签名密钥`);
}

describe('S340 AI_JWT_SECRET 文档说明与代码注入一致', () => {
  const deployMd = fs.readFileSync(DEPLOY_DOC, 'utf8');
  const section3 = extractSection3(deployMd);
  const exampleText = fs.readFileSync(BACKEND_EXAMPLE, 'utf8');
  const ecsMd = fs.readFileSync(ECS_DOC, 'utf8');

  it('UT-DOC-S340-01: 部署文档 §3 的 AI_JWT_SECRET 行写明常规部署无需配置', () => {
    assert.ok(section3.length > 0, '须能切出部署文档 §3');
    const row = findTableRowForName(section3, 'AI_JWT_SECRET');
    assert.ok(row, '§3 表第一列须保留 AI_JWT_SECRET（E17 键名不破）');
    assertHonestJwtSecretCopy(row, '§3 AI_JWT_SECRET 行');
    const cols = row.split('|').slice(1, -1).map((c) => c.trim());
    assert.ok(cols[2] && /常规部署无需配置/.test(cols[2]), '§3 默认值列不得再写成须生成的独立随机密钥');
    assert.equal(/随机强字符串/.test(cols[2] || ''), false, '§3 默认值列不得再写随机强字符串');
  });

  it('UT-DOC-S340-02: backend/.env.example 注释写明 AI_JWT_SECRET 在常规部署不生效', () => {
    assert.match(exampleText, /^AI_JWT_SECRET=/m, 'example 须保留 AI_JWT_SECRET 键（E17）');
    const comments = collectKeyAdjacentComments(exampleText, 'AI_JWT_SECRET');
    assert.ok(comments.length > 0, 'AI_JWT_SECRET 须有紧邻注释');
    assertHonestJwtSecretCopy(comments, 'backend/.env.example 注释');
  });

  it('UT-DOC-S340-03: deploy-aliyun-ecs.md 生成密钥一句不再要求单独配 AI_JWT_SECRET', () => {
    const genBlock = extractEcsKeygenBlock(ecsMd);
    assert.ok(genBlock, '须保留生成密钥一句');
    assertHonestJwtSecretCopy(genBlock, 'ECS 手册生成密钥一句');
    assert.match(genBlock, /生成 2 组随机强密钥/, '常规部署只生成登录/客户端两组密钥');
    assert.equal(
      /分别用于 JWT_SECRET、AI_JWT_SECRET/.test(genBlock),
      false,
      '生成密钥一句不得再把 AI_JWT_SECRET 列为常规部署必配项',
    );
    const opensslCount = (genBlock.match(/openssl rand -hex 32/g) || []).length;
    assert.equal(opensslCount, 2, '生成密钥代码块不得再为 AI_JWT_SECRET 单独生成第三组');
  });

  it('UT-DOC-S340-04: 既有 §3 键名仍在，代码仍注入 JWT_SECRET 且 Guard 保留 AI_JWT_SECRET 读取', () => {
    for (const key of ['JWT_SECRET', 'AI_JWT_SECRET', 'AI_REQUIRE_SIGNED_HEADERS', 'AI_METRICS_TOKEN']) {
      assert.ok(findTableRowForName(section3, key), `§3 表第一列须仍含 ${key}`);
    }
    const serverSrc = fs.readFileSync(SERVER_SRC, 'utf8');
    const guardSrc = fs.readFileSync(GUARD_SRC, 'utf8');
    assert.ok(
      /createAiGuard\(\{\s*jwtSecret:\s*JWT_SECRET\s*\}\)/.test(serverSrc),
      'server-express 须继续以 JWT_SECRET 注入 Guard',
    );
    assert.ok(
      serverSrc.includes('process.env.JWT_SECRET'),
      '登录票签发密钥仍读取 JWT_SECRET',
    );
    assert.ok(
      /jwt\.verify\(\s*token,\s*JWT_SECRET/.test(serverSrc),
      '登录票校验仍使用 JWT_SECRET',
    );
    assert.ok(
      /jwt\.sign\([\s\S]{0,220}JWT_SECRET/.test(serverSrc),
      '登录票签发仍使用 JWT_SECRET',
    );
    assert.ok(
      /const JWT_SECRET = jwtSecret \|\| process\.env\.AI_JWT_SECRET \|\| 'change_me_jwt_secret'/.test(guardSrc),
      '本项不得改 Guard 取值顺序；未注入时仍回落 AI_JWT_SECRET',
    );
    assert.ok(
      /jwt\.sign\(\s*\{\s*clientId,\s*op:\s*'ai_access'[\s\S]{0,80}JWT_SECRET/.test(guardSrc),
      '换票 JWT 签发仍使用注入后的 JWT_SECRET 局部常量',
    );
    assert.ok(
      guardSrc.includes('process.env.AI_JWT_SECRET'),
      'E17 仍要求表中名在代码出现，不得删除 AI_JWT_SECRET 读取',
    );
  });
});
