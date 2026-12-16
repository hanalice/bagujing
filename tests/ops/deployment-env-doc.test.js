/**
 * E17：部署文档 §3 环境变量名 ↔ 代码 ↔ `.env.example` 三方一致。
 * 只读 Markdown / example / 源码文本扫描，不启动 Express / Vite，不连 Redis，不发 HTTP。
 * 合法修法：补 §3 表或补 example；禁止删掉业务仍在读的 env 访问来凑绿。
 * residual：两份 example 都没有的内部开关不要求进表。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const DEPLOY_DOC = path.join(REPO_ROOT, 'docs/deployment-and-operations.md');
const BACKEND_EXAMPLE = path.join(REPO_ROOT, 'backend/.env.example');
const FRONTEND_EXAMPLE = path.join(REPO_ROOT, 'frontend/.env.example');
const BACKEND_SRC = path.join(REPO_ROOT, 'backend/src');
const FRONTEND_SRC = path.join(REPO_ROOT, 'frontend/src');

const ENV_NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const FIRST_COL_NAME_RE = /`([A-Z][A-Z0-9_]*)`|^([A-Z][A-Z0-9_]*)$/;

/**
 * 按 ATX 切出从 `## 3.`（标题含「环境变量」）到下一同级 `## ` 之前的正文。
 * @param {string} md
 * @returns {string}
 */
export function extractSection3(md) {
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
 * 从 §3 Markdown 切片解析表格第一列环境变量名集合 T。
 * @param {string} section3
 * @returns {Set<string>}
 */
export function parseTableEnvNames(section3) {
  const names = new Set();
  for (const line of section3.split('\n')) {
    if (!/^\|/.test(line) || /^\|\s*:?-+:?\s*\|/.test(line)) continue;
    // 标准 Markdown 表：首尾为空段，parts[0] 为第一列
    const parts = line.split('|').slice(1, -1).map((c) => c.trim());
    if (parts.length === 0) continue;
    const first = parts[0];
    if (!first || /配置项|环境变量|必填/.test(first)) continue;
    const m = first.match(FIRST_COL_NAME_RE);
    if (!m) continue;
    const name = m[1] || m[2];
    if (ENV_NAME_RE.test(name)) names.add(name);
  }
  return names;
}

/**
 * 解析 `.env.example` 文本中的 KEY 集合（忽略空行与整行 # 注释）。
 * @param {string} text
 * @returns {Set<string>}
 */
export function parseEnvExampleKeys(text) {
  const keys = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Z][A-Z0-9_]*)\s*=/);
    if (m) keys.add(m[1]);
  }
  return keys;
}

/**
 * 源码中是否出现 process.env.<名> / process.env['名'] / process.env["名"]。
 * @param {string} corpus
 * @param {string} name
 */
export function hasProcessEnvAccess(corpus, name) {
  return (
    corpus.includes(`process.env.${name}`)
    || corpus.includes(`process.env['${name}']`)
    || corpus.includes(`process.env["${name}"]`)
  );
}

/**
 * 源码中是否出现 import.meta.env.<名> 等价字面。
 * @param {string} corpus
 * @param {string} name
 */
export function hasImportMetaEnvAccess(corpus, name) {
  return (
    corpus.includes(`import.meta.env.${name}`)
    || corpus.includes(`import.meta.env['${name}']`)
    || corpus.includes(`import.meta.env["${name}"]`)
  );
}

/**
 * 递归收集目录下源码文本（可排除子目录名）。
 * @param {string} rootDir
 * @param {{ excludeDirNames?: string[], extensions?: string[] }} [opts]
 * @returns {string}
 */
export function collectSourceCorpus(rootDir, opts = {}) {
  const exclude = new Set(opts.excludeDirNames || []);
  const extensions = opts.extensions || ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.vue'];
  const chunks = [];

  /**
   * @param {string} dir
   */
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (exclude.has(ent.name)) continue;
        walk(full);
        continue;
      }
      if (!extensions.some((ext) => ent.name.endsWith(ext))) continue;
      chunks.push(fs.readFileSync(full, 'utf8'));
    }
  }

  walk(rootDir);
  return chunks.join('\n');
}

/**
 * 完整三方校验。返回 { ok, errors[] }；errors 条目含方向语义与缺失标识符。
 * @param {{ tableNames: Set<string>, backendExampleKeys: Set<string>, frontendExampleKeys: Set<string>, backendCorpus: string, frontendCorpus: string }} input
 */
export function validateDeployEnvConsistency(input) {
  const {
    tableNames,
    backendExampleKeys,
    frontendExampleKeys,
    backendCorpus,
    frontendCorpus,
  } = input;
  /** @type {string[]} */
  const errors = [];

  for (const k of backendExampleKeys) {
    if (!tableNames.has(k)) {
      errors.push(`example 有但表无: ${k} (backend/.env.example)`);
    }
  }
  for (const k of frontendExampleKeys) {
    if (!tableNames.has(k)) {
      errors.push(`example 有但表无: ${k} (frontend/.env.example)`);
    }
  }

  for (const n of tableNames) {
    if (n.startsWith('VITE_')) {
      if (!hasImportMetaEnvAccess(frontendCorpus, n)) {
        errors.push(`表中有但代码无: ${n} (须 frontend import.meta.env)`);
      }
    } else if (!hasProcessEnvAccess(backendCorpus, n)) {
      errors.push(`表中有但代码无: ${n} (须 backend process.env)`);
    }
  }

  return { ok: errors.length === 0, errors };
}

const deployDoc = fs.readFileSync(DEPLOY_DOC, 'utf8');
const section3 = extractSection3(deployDoc);
const tableNames = parseTableEnvNames(section3);
const backendExampleKeys = parseEnvExampleKeys(fs.readFileSync(BACKEND_EXAMPLE, 'utf8'));
const frontendExampleKeys = parseEnvExampleKeys(fs.readFileSync(FRONTEND_EXAMPLE, 'utf8'));
// 扫描根：backend/src/**，排除 tests（测试文件命中不算生产配置契约）
const backendCorpus = collectSourceCorpus(BACKEND_SRC, { excludeDirNames: ['tests'] });
const frontendCorpus = collectSourceCorpus(FRONTEND_SRC, {
  extensions: ['.ts', '.tsx', '.vue', '.js'],
});

describe('2.41 E17 部署文档 §3 环境变量名三方一致', () => {
  it('UT-DOC-DEPLOY-01: 部署文档存在且可切出 §3', () => {
    assert.ok(fs.existsSync(DEPLOY_DOC), 'docs/deployment-and-operations.md 必须存在');
    assert.ok(deployDoc.length > 0, '部署文档不得为空');
    assert.ok(section3.length > 0, '须切出非空 §3');
    assert.equal(
      /^##\s+4\./m.test(section3),
      false,
      '§3 切片不得包含下一节 ## 4. 标题行',
    );
    assert.ok(
      /\|\s*:?-+:?\s*\|/.test(section3),
      '§3 内至少出现一处 Markdown 表格分隔行',
    );
  });

  it('UT-DOC-DEPLOY-02: §3 表格第一列可解析出环境变量名集合 T', () => {
    assert.ok(tableNames.size >= 1, 'T 至少含 1 个环境变量名');
    assert.ok(tableNames.has('PORT'), '现网后端表须含 PORT');
    assert.ok(tableNames.has('OPENAI_API_KEY'), '现网后端表须含 OPENAI_API_KEY');
    assert.equal(tableNames.has('配置项'), false, '表头中文不得进入 T');
    assert.equal(tableNames.has('环境变量'), false, '表头「环境变量」不得进入 T');
  });

  it('UT-DOC-DEPLOY-03: 非 VITE_ 表名须出现 process.env.<名>', () => {
    const missing = [];
    for (const n of tableNames) {
      if (n.startsWith('VITE_')) continue;
      if (!hasProcessEnvAccess(backendCorpus, n)) missing.push(n);
    }
    assert.equal(
      missing.length,
      0,
      `表中有但代码无（backend process.env）: ${missing.join(', ')}`,
    );
  });

  it('UT-DOC-DEPLOY-04: VITE_ 表名只查前端 import.meta.env.<名>', () => {
    const viteNames = [...tableNames].filter((n) => n.startsWith('VITE_'));
    const missing = [];
    for (const n of viteNames) {
      if (!hasImportMetaEnvAccess(frontendCorpus, n)) missing.push(n);
      // 仅后端命中不足以 PASS：即使后端误写 process.env.VITE_*，仍要求前端字面
      assert.equal(
        hasImportMetaEnvAccess(frontendCorpus, n),
        true,
        `${n} 须在 frontend 出现 import.meta.env 访问形`,
      );
    }
    assert.equal(missing.length, 0, `VITE_ 表名前端缺失: ${missing.join(', ')}`);
  });

  it('UT-DOC-DEPLOY-05: backend/.env.example 每个键 ∈ T', () => {
    const orphans = [...backendExampleKeys].filter((k) => !tableNames.has(k));
    assert.equal(
      orphans.length,
      0,
      `example 有但表无: ${orphans.join(', ')} (backend/.env.example)`,
    );
  });

  it('UT-DOC-DEPLOY-06: frontend/.env.example 每个键 ∈ T', () => {
    const orphans = [...frontendExampleKeys].filter((k) => !tableNames.has(k));
    assert.equal(
      orphans.length,
      0,
      `example 有但表无: ${orphans.join(', ')} (frontend/.env.example)`,
    );
  });

  it('UT-DOC-DEPLOY-07: example→表与表→代码同时满足（主路径合取）', () => {
    const result = validateDeployEnvConsistency({
      tableNames,
      backendExampleKeys,
      frontendExampleKeys,
      backendCorpus,
      frontendCorpus,
    });
    assert.equal(
      result.ok,
      true,
      `三方一致性失败:\n${result.errors.join('\n')}`,
    );
  });

  it('UT-DOC-DEPLOY-08: 夹具：表有名但代码无读 → 失败', () => {
    const result = validateDeployEnvConsistency({
      tableNames: new Set(['NOT_A_REAL_ENV_VAR_XYZ']),
      backendExampleKeys: new Set(),
      frontendExampleKeys: new Set(),
      backendCorpus: 'const x = 1;\n',
      frontendCorpus: '',
    });
    assert.equal(result.ok, false);
    const msg = result.errors.join(';');
    assert.match(msg, /表中有但代码无/);
    assert.match(msg, /NOT_A_REAL_ENV_VAR_XYZ/);
  });

  it('UT-DOC-DEPLOY-09: 夹具：example 有键但表无 → 失败', () => {
    const result = validateDeployEnvConsistency({
      tableNames: new Set(['PORT']),
      backendExampleKeys: new Set(['PORT', 'ORPHAN_EXAMPLE_KEY_XYZ']),
      frontendExampleKeys: new Set(),
      backendCorpus: 'process.env.PORT\n',
      frontendCorpus: '',
    });
    assert.equal(result.ok, false);
    const msg = result.errors.join(';');
    assert.match(msg, /example 有但表无/);
    assert.match(msg, /ORPHAN_EXAMPLE_KEY_XYZ/);
  });

  it('UT-DOC-DEPLOY-10: 夹具：VITE_ 名不得用后端 process.env 冒充', () => {
    const result = validateDeployEnvConsistency({
      tableNames: new Set(['VITE_FAKE_ONLY']),
      backendExampleKeys: new Set(),
      frontendExampleKeys: new Set(),
      backendCorpus: 'process.env.VITE_FAKE_ONLY\n',
      frontendCorpus: 'const x = 1;\n',
    });
    assert.equal(result.ok, false, '不得因后端命中而 PASS');
    assert.match(result.errors.join(';'), /VITE_FAKE_ONLY/);
    assert.match(result.errors.join(';'), /表中有但代码无/);
  });

  it('UT-DOC-DEPLOY-11: 扫描范围不含把测试文件当唯一命中源', () => {
    // 夹具：仅 tests 语料含访问形 → 业务 corpus 无命中应失败
    const fixtureTable = new Set(['ONLY_IN_TEST_ENV']);
    const businessCorpus = 'export const noop = 1;\n';
    const testsOnlyCorpus = "process.env.ONLY_IN_TEST_ENV = 'x';\n";
    assert.equal(hasProcessEnvAccess(businessCorpus, 'ONLY_IN_TEST_ENV'), false);
    assert.equal(hasProcessEnvAccess(testsOnlyCorpus, 'ONLY_IN_TEST_ENV'), true);
    const result = validateDeployEnvConsistency({
      tableNames: fixtureTable,
      backendExampleKeys: new Set(),
      frontendExampleKeys: new Set(),
      backendCorpus: businessCorpus,
      frontendCorpus: '',
    });
    assert.equal(result.ok, false, '测试文件命中不算');

    // 真实业务已读变量：backendCorpus（已排除 tests）仍应命中
    assert.ok(
      hasProcessEnvAccess(backendCorpus, 'PORT'),
      '真实 PORT 须在非 tests 业务源码中可读',
    );
  });

  it('UT-DOC-DEPLOY-12: 修法：允许补表/补 example，禁止删代码读凑绿', () => {
    // 契约锁在本文件注释与断言语义：PASS 不要求删除业务 process.env 读
    const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
    assert.match(src, /禁止删掉业务仍在读的 env/);
    assert.match(src, /合法修法：补 §3 表或补 example/);
    assert.equal(
      /删除业务源码中的 `?process\.env/.test(src) && /使本表变绿的合法步骤/.test(src),
      false,
    );
    // 现网主路径已绿，证明修法走的是补表而非删代码读
    const result = validateDeployEnvConsistency({
      tableNames,
      backendExampleKeys,
      frontendExampleKeys,
      backendCorpus,
      frontendCorpus,
    });
    assert.equal(result.ok, true);
  });

  it('UT-DOC-DEPLOY-13: 不做：不改 AI 防护白皮书', () => {
    // 本表只锁部署文档 §3；不得把 AI 防护白皮书列为必读路径常量
    const pathConsts = [DEPLOY_DOC, BACKEND_EXAMPLE, FRONTEND_EXAMPLE];
    for (const p of pathConsts) {
      assert.equal(
        path.basename(p) === 'security-ai-guard.md',
        false,
        '必读路径不得指向 AI 防护白皮书',
      );
    }
    assert.ok(fs.existsSync(DEPLOY_DOC));
    // 与 UT-DOC-GUARD-* 分界：那些 ID 锁防护白皮书，本表不读、不改
    assert.equal(
      pathConsts.some((p) => p.endsWith('security-ai-guard.md')),
      false,
    );
  });

  it('UT-DOC-DEPLOY-14: 不做：不对齐散文 / 架构图 / Nginx / §6 字典', () => {
    // T 仅来自 §3；§6 静态服变量名不得自动并入
    const section6Start = deployDoc.indexOf('## 6.');
    assert.ok(section6Start > 0, '文档须有 §6');
    const section6 = deployDoc.slice(section6Start);
    assert.ok(/PM2_SERVE_PATH/.test(section6) || /STATIC_API_PROXY/.test(section6));
    assert.equal(
      tableNames.has('PM2_SERVE_PATH'),
      false,
      '§6 名不得因未进 §3 而自动进入 T（且 example 无该键时主路径不因此失败）',
    );
  });

  it('UT-DOC-DEPLOY-15: 不做：不要求业务代码新增环境变量', () => {
    // 表中出现从未读取的名 → 表→代码失败；修法改表/example，不强制加读取
    const result = validateDeployEnvConsistency({
      tableNames: new Set(['BRAND_NEW_ENV_NEVER_READ_XYZ']),
      backendExampleKeys: new Set(['BRAND_NEW_ENV_NEVER_READ_XYZ']),
      frontendExampleKeys: new Set(),
      backendCorpus,
      frontendCorpus,
    });
    assert.equal(result.ok, false);
    assert.match(result.errors.join(';'), /表中有但代码无/);
    assert.match(result.errors.join(';'), /BRAND_NEW_ENV_NEVER_READ_XYZ/);
  });

  it('UT-DOC-DEPLOY-16: residual：两份 example 都没有的内部开关不要求进表', () => {
    const internal = 'AI_GUARD_DEBUG';
    assert.ok(
      hasProcessEnvAccess(backendCorpus, internal),
      '现网候选内部开关须仍在业务源码中',
    );
    assert.equal(backendExampleKeys.has(internal), false);
    assert.equal(frontendExampleKeys.has(internal), false);
    assert.equal(tableNames.has(internal), false);
    // 主路径不得仅因「代码有读、§3 无该名」失败
    const result = validateDeployEnvConsistency({
      tableNames,
      backendExampleKeys,
      frontendExampleKeys,
      backendCorpus,
      frontendCorpus,
    });
    assert.equal(result.ok, true);
  });

  it('UT-DOC-DEPLOY-17: .env.example 解析忽略注释与空行', () => {
    const fixture = [
      '',
      '# PORT=ignore',
      'PORT=3000',
      'garbage-without-equals',
      'JWT_SECRET=abc#def',
      '  ',
    ].join('\n');
    const keys = parseEnvExampleKeys(fixture);
    assert.ok(keys.has('PORT'));
    assert.ok(keys.has('JWT_SECRET'));
    assert.equal(keys.has('ignore'), false);
    assert.equal(keys.size, 2);
  });

  it('UT-DOC-DEPLOY-18: §3 范围：不得把 §4/§6 表误并入 T', () => {
    assert.equal(/^##\s+4\./m.test(section3), false);
    assert.equal(/全量环境变量字典/.test(section3), false);
    // 人为把 §6 名排除在 §3 外且不在 example → 主路径不失败
    assert.equal(backendExampleKeys.has('PM2_SERVE_PORT'), false);
    assert.equal(tableNames.has('PM2_SERVE_PORT'), false);
  });

  it('UT-DOC-DEPLOY-19: 与 E13/E14 分界：本表不锁密钥扫描或覆盖率门禁', () => {
    // 范围 = 部署 §3 变量名 ↔ 代码 ↔ .env.example；不得以 E13/E14 的 PASS 替代本表
    const thisFile = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
    assert.match(thisFile, /E17/);
    assert.match(thisFile, /deployment-and-operations\.md/);
    // 本表不 import / 不 spawn 密钥扫描脚本或覆盖率报告脚本
    assert.equal(
      /from ['"].*qa-report|spawnSync\([^)]*qa-report|require\([^)]*pre-commit/.test(thisFile),
      false,
    );
  });

  it('UT-DOC-DEPLOY-20: 失败信息可判定：点名缺失侧与标识符', () => {
    const a = validateDeployEnvConsistency({
      tableNames: new Set(['NOT_A_REAL_ENV_VAR_XYZ']),
      backendExampleKeys: new Set(),
      frontendExampleKeys: new Set(),
      backendCorpus: '',
      frontendCorpus: '',
    });
    const b = validateDeployEnvConsistency({
      tableNames: new Set(['PORT']),
      backendExampleKeys: new Set(['ORPHAN_EXAMPLE_KEY_XYZ']),
      frontendExampleKeys: new Set(),
      backendCorpus: 'process.env.PORT',
      frontendCorpus: '',
    });
    assert.match(a.errors.join(';'), /表中有但代码无/);
    assert.match(a.errors.join(';'), /NOT_A_REAL_ENV_VAR_XYZ/);
    assert.match(b.errors.join(';'), /example 有但表无/);
    assert.match(b.errors.join(';'), /ORPHAN_EXAMPLE_KEY_XYZ/);
  });
});

/** S332：RUM endpoint 键三方一致（默认空=禁用） */
const RUM_KEY = 'VITE_RUM_ENDPOINT';
const LIVE_RUM_MARKER = 'log.aliyuncs.com/rum';
const FRONTEND_INDEX_HTML = path.join(REPO_ROOT, 'frontend/index.html');
const frontendExampleText = fs.readFileSync(FRONTEND_EXAMPLE, 'utf8');
const indexHtmlText = fs.readFileSync(FRONTEND_INDEX_HTML, 'utf8');

/**
 * 解析 `.env.example` 中指定 KEY 的赋值（trim 后）；无该 KEY= 行则返回 null。
 * @param {string} text
 * @param {string} key
 * @returns {string | null}
 */
function parseEnvExampleValue(text, key) {
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Z][A-Z0-9_]*)\s*=(.*)$/);
    if (m && m[1] === key) return m[2].trim();
  }
  return null;
}

/**
 * 取 KEY= 行及其前连续 `#` 注释块与同行尾注文本。
 * @param {string} text
 * @param {string} key
 * @returns {string}
 */
function collectKeyAdjacentComments(text, key) {
  const lines = text.split('\n');
  let keyIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (new RegExp(`^${key}\\s*=`).test(trimmed)) {
      keyIdx = i;
      break;
    }
  }
  if (keyIdx < 0) return '';
  const chunks = [];
  const same = lines[keyIdx];
  const hashInLine = same.indexOf('#');
  if (hashInLine >= 0) chunks.push(same.slice(hashInLine));
  for (let i = keyIdx - 1; i >= 0; i -= 1) {
    const t = lines[i].trim();
    if (!t) break;
    if (t.startsWith('#')) chunks.unshift(lines[i]);
    else break;
  }
  return chunks.join('\n');
}

/**
 * 定位 §3 表中第一列为指定名的数据行全文。
 * @param {string} sectionMd
 * @param {string} name
 * @returns {string | null}
 */
function findTableRowForName(sectionMd, name) {
  for (const line of sectionMd.split('\n')) {
    if (!/^\|/.test(line) || /^\|\s*:?-+:?\s*\|/.test(line)) continue;
    const parts = line.split('|').slice(1, -1).map((c) => c.trim());
    if (parts.length === 0) continue;
    const first = parts[0];
    if (!first || /配置项|环境变量|必填/.test(first)) continue;
    if (first.includes(name) || first === name || first === `\`${name}\``) {
      return line;
    }
  }
  return null;
}

describe('2.67 S332 RUM VITE_RUM_ENDPOINT 纳入 example 与部署 §3（E17）', () => {
  it('UT-DOC-RUM-01: frontend/.env.example 含 VITE_RUM_ENDPOINT 且默认空', () => {
    assert.ok(
      frontendExampleKeys.has(RUM_KEY),
      `F 须含 ${RUM_KEY}（纯注释行不算；须为可解析 KEY= 行）`,
    );
    const value = parseEnvExampleValue(frontendExampleText, RUM_KEY);
    assert.notEqual(value, null, `${RUM_KEY} 须为可解析 KEY= 行`);
    assert.equal(
      value.length,
      0,
      `${RUM_KEY} 默认须留空（trim 后长度 0），不得填非空现网/占位 URL`,
    );
  });

  it('UT-DOC-RUM-02: example 注释写明留空则禁用 RUM', () => {
    const comments = collectKeyAdjacentComments(frontendExampleText, RUM_KEY);
    assert.ok(comments.length > 0, `${RUM_KEY} 须有紧邻注释`);
    const emptySem = /留空|为空|空\s*则|未设|默认[:：]?\s*空/;
    const disableSem = /禁用|不加载|不开启|不启用/;
    assert.ok(
      emptySem.test(comments) && disableSem.test(comments),
      '注释须同时表达「留空/空/未设」与「禁用/不加载/不开启」RUM',
    );
    assert.equal(
      /未配置仍默认上报|默认启用/.test(comments),
      false,
      '不得写「未配置仍默认上报 / 默认启用」',
    );
  });

  it('UT-DOC-RUM-03: 部署文档 §3 前端表第一列含 VITE_RUM_ENDPOINT', () => {
    assert.ok(tableNames.has(RUM_KEY), `§3 表缺失键: ${RUM_KEY}`);
  });

  it('UT-DOC-RUM-04: §3 同行说明：默认空=禁用；生产由宿主/CI 填写', () => {
    const row = findTableRowForName(section3, RUM_KEY);
    assert.ok(row, `§3 表须有第一列为 ${RUM_KEY} 的数据行`);
    assert.ok(
      /空则禁用|留空.*禁用|默认空\s*=\s*禁用|留空不启用/.test(row),
      '说明须可判定默认空则禁用',
    );
    assert.ok(
      /\.env\.production|CI\s*注入|宿主.*注入|CI\/宿主/.test(row),
      '须写明生产由 frontend/.env.production 或 CI/宿主注入同名键填写',
    );
    assert.equal(
      /必须把真实 endpoint 写入仓库|须写入 example/.test(row),
      false,
      '不得要求把真实 endpoint 写入仓库',
    );
  });

  it('UT-DOC-RUM-05: 前端源码存在 import.meta.env.VITE_RUM_ENDPOINT 访问形', () => {
    assert.ok(
      hasImportMetaEnvAccess(frontendCorpus, RUM_KEY),
      `frontend/src/** 须出现 import.meta.env.${RUM_KEY}（仅 index.html 占位不足）`,
    );
  });

  it('UT-DOC-RUM-06: 三方合取：example、§3、import.meta.env 同时含该键', () => {
    assert.ok(frontendExampleKeys.has(RUM_KEY), `example 缺失: ${RUM_KEY}`);
    assert.ok(tableNames.has(RUM_KEY), `§3 表缺失: ${RUM_KEY}`);
    assert.ok(
      hasImportMetaEnvAccess(frontendCorpus, RUM_KEY),
      `前端源码缺失 import.meta.env.${RUM_KEY}`,
    );
  });

  it('UT-DOC-RUM-07: 既有 VITE_SENTRY_* 等行不破', () => {
    for (const key of ['VITE_SENTRY_DSN', 'VITE_API_BASE_URL']) {
      assert.ok(frontendExampleKeys.has(key), `example 须仍含 ${key}`);
      assert.ok(tableNames.has(key), `§3 表须仍含 ${key}`);
      assert.ok(
        hasImportMetaEnvAccess(frontendCorpus, key),
        `前端源码须仍有 import.meta.env.${key}`,
      );
    }
  });

  it('UT-DOC-RUM-08: example/§3 无完整现网 rum endpoint；index.html 仍保留 %VITE_RUM_ENDPOINT%', () => {
    assert.equal(
      frontendExampleText.includes(LIVE_RUM_MARKER),
      false,
      `frontend/.env.example 不得含 ${LIVE_RUM_MARKER}`,
    );
    assert.equal(
      section3.includes(LIVE_RUM_MARKER),
      false,
      `部署文档 §3 不得含 ${LIVE_RUM_MARKER}`,
    );
    assert.ok(
      indexHtmlText.includes('%VITE_RUM_ENDPOINT%'),
      'frontend/index.html 须仍保留 %VITE_RUM_ENDPOINT% 占位',
    );
  });
});

/** S30：AI_APPROX_CACHE_ENABLED 三方一致（默认 false） */
const APPROX_KEY = 'AI_APPROX_CACHE_ENABLED';
const BACKEND_EXAMPLE_TEXT = fs.readFileSync(BACKEND_EXAMPLE, 'utf8');
const SECURITY_AI_GUARD_DOC = path.join(REPO_ROOT, 'docs/security-ai-guard.md');
const securityAiGuardText = fs.readFileSync(SECURITY_AI_GUARD_DOC, 'utf8');
const APPROX_CACHE_SRC_PATH = path.join(BACKEND_SRC, 'answer-approx-cache.js');
const SERVER_EXPRESS_SRC_PATH = path.join(BACKEND_SRC, 'server-express.js');
const approxCacheSrc = fs.readFileSync(APPROX_CACHE_SRC_PATH, 'utf8');
const serverExpressSrc = fs.readFileSync(SERVER_EXPRESS_SRC_PATH, 'utf8');

/**
 * 去掉块注释与行注释，避免注释里的口头访问形被当成读路径。
 * @param {string} src
 * @returns {string}
 */
function stripJsComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/**
 * 按花括号配对取出 `export function <name>` 源码切片。
 * @param {string} src
 * @param {string} name
 * @returns {string}
 */
export function extractExportedFunction(src, name) {
  const re = new RegExp(`export function ${name}\\s*\\(`);
  const m = re.exec(src);
  if (!m) return '';
  const braceStart = src.indexOf('{', m.index);
  if (braceStart < 0) return '';
  let depth = 0;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(m.index, i + 1);
    }
  }
  return '';
}

/**
 * 近似缓存开关真实读路径是否含 process.env 访问形。
 * 无调用方的导出函数字面不算命中。
 * @param {string} src
 * @param {string} [key]
 * @returns {boolean}
 */
export function approxCacheSwitchHasProcessEnvAccess(src, key = APPROX_KEY) {
  const enableFn = extractExportedFunction(src, 'isApproxCacheEnabled');
  if (!enableFn) return false;
  const strippedEnable = stripJsComments(enableFn);
  if (hasProcessEnvAccess(strippedEnable, key)) return true;

  const called = [...strippedEnable.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)]
    .map((m) => m[1])
    .filter((name) => name !== 'isApproxCacheEnabled');
  for (const helperName of called) {
    const helper = extractExportedFunction(src, helperName);
    if (!helper) continue;
    if (hasProcessEnvAccess(stripJsComments(helper), key)) return true;
  }
  return false;
}

/**
 * 白皮书相邻句是否写明代码默认关闭（对齐 §2.68 / UT-DOC-ALIGN-08 语义）。
 * @param {string} doc
 * @returns {boolean}
 */
function approxCacheDocDefaultOff(doc) {
  const idx = doc.indexOf(APPROX_KEY);
  if (idx < 0) return false;
  const window = doc.slice(Math.max(0, idx - 120), idx + 280);
  return (
    (/默认/.test(window) && /false|未开启|关闭/.test(window))
    || /未设[\s\S]{0,40}关闭/.test(window)
    || /非\s*`?true`?\/`?1`?[\s\S]{0,20}关闭/.test(window)
  );
}

describe('2.68 S30 AI_APPROX_CACHE_ENABLED 纳入 example、部署 §3 与白皮书（E17）', () => {
  it('UT-DOC-APPROX-01: backend/.env.example 含 AI_APPROX_CACHE_ENABLED 且仓库默认非开启', () => {
    assert.ok(
      backendExampleKeys.has(APPROX_KEY),
      `B 须含 ${APPROX_KEY}（纯注释行不算；须为可解析 KEY= 行）`,
    );
    const value = parseEnvExampleValue(BACKEND_EXAMPLE_TEXT, APPROX_KEY);
    assert.notEqual(value, null, `${APPROX_KEY} 须为可解析 KEY= 行`);
    const lowered = value.trim().toLowerCase();
    assert.notEqual(lowered, 'true', `${APPROX_KEY} 仓库默认不得为 true`);
    assert.notEqual(lowered, '1', `${APPROX_KEY} 仓库默认不得为 1`);
  });

  it('UT-DOC-APPROX-02: example 注释写明未设或非 true/1 时关闭', () => {
    const comments = collectKeyAdjacentComments(BACKEND_EXAMPLE_TEXT, APPROX_KEY);
    assert.ok(comments.length > 0, `${APPROX_KEY} 须有紧邻注释`);
    const unsetSem = /未设|未设置|缺省/;
    const offSem = /关闭|未开启|默认\s*`?false`?/;
    assert.ok(unsetSem.test(comments), '注释须含「未设 / 未设置 / 缺省」类语义');
    assert.ok(/true/.test(comments), '注释须点名 true');
    assert.ok(/1/.test(comments), '注释须点名 1');
    assert.ok(offSem.test(comments), '注释须含「关闭 / 未开启 / 默认 false」之一');
    assert.equal(
      /未设即开启|默认\s*`?true`?|默认已开启/.test(comments),
      false,
      '不得写「未设即开启 / 默认 true / 默认已开启」',
    );
  });

  it('UT-DOC-APPROX-03: 部署文档 §3 后端表第一列含 AI_APPROX_CACHE_ENABLED', () => {
    assert.ok(
      tableNames.has(APPROX_KEY),
      `§3 表缺失键: ${APPROX_KEY}（须进 §3 表第一列，散文/§6 不足）`,
    );
  });

  it('UT-DOC-APPROX-04: §3 同行说明：默认关闭；生产是否打开属运维', () => {
    const row = findTableRowForName(section3, APPROX_KEY);
    assert.ok(row, `§3 表须有第一列为 ${APPROX_KEY} 的数据行`);
    assert.ok(
      /默认关闭|默认\s*`?false`?|未设.*关闭|非\s*`?true`?\/`?1`?\s*关闭/.test(row),
      '说明须可判定默认关闭',
    );
    assert.ok(/运维|S32/.test(row), '须写明生产是否打开属运维或点名 S32');
    assert.equal(
      /生产必须打开|必须设为\s*`?true`?/.test(row),
      false,
      '不得写生产必须打开 / 必须设为 true',
    );
    assert.equal(
      /代码默认已开启|默认已开启/.test(row),
      false,
      '不得把代码默认写成已开启',
    );
  });

  it('UT-DOC-APPROX-05: 白皮书含键名与同一默认关闭语义', () => {
    assert.ok(securityAiGuardText.includes(APPROX_KEY), `白皮书须出现 ${APPROX_KEY}`);
    assert.ok(
      approxCacheDocDefaultOff(securityAiGuardText),
      '同一段落或相邻句须写明代码默认未开启',
    );
    assert.equal(
      /默认已开启/.test(securityAiGuardText),
      false,
      '不得写默认已开启',
    );
  });

  it('UT-DOC-APPROX-06: 后端业务源码存在 process.env.AI_APPROX_CACHE_ENABLED 访问形，且落在开关真实读路径', () => {
    assert.ok(
      hasProcessEnvAccess(backendCorpus, APPROX_KEY),
      `backend/src/**（排除 tests）须出现 process.env.${APPROX_KEY}；仅 env. 属性读不足`,
    );

    const deadFixture = [
      'export function readApproxCacheEnabledEnv() {',
      '  return process.env.AI_APPROX_CACHE_ENABLED;',
      '}',
      'export function isApproxCacheEnabled(env = process.env) {',
      '  const raw = env.AI_APPROX_CACHE_ENABLED;',
      '  return raw === \'true\';',
      '}',
    ].join('\n');
    assert.equal(
      approxCacheSwitchHasProcessEnvAccess(deadFixture),
      false,
      '夹具 A：无调用方导出函数内的 process.env 字面不得 PASS',
    );

    const liveFixture = [
      'export function isApproxCacheEnabled(env = process.env) {',
      '  const raw = (env == null || env === process.env)',
      '    ? process.env.AI_APPROX_CACHE_ENABLED',
      '    : env.AI_APPROX_CACHE_ENABLED;',
      '  return raw === \'true\' || raw === \'1\';',
      '}',
    ].join('\n');
    assert.equal(
      approxCacheSwitchHasProcessEnvAccess(liveFixture),
      true,
      '夹具 B：isApproxCacheEnabled 函数体内的访问形须 PASS',
    );

    const commentOnlyFixture = [
      'export function isApproxCacheEnabled(env = process.env) {',
      '  // process.env.AI_APPROX_CACHE_ENABLED',
      '  const raw = env.AI_APPROX_CACHE_ENABLED;',
      '  return Boolean(raw);',
      '}',
    ].join('\n');
    assert.equal(
      approxCacheSwitchHasProcessEnvAccess(commentOnlyFixture),
      false,
      '注释口头访问形不得 PASS',
    );

    assert.equal(
      approxCacheSwitchHasProcessEnvAccess(approxCacheSrc),
      true,
      `${APPROX_CACHE_SRC_PATH} 的 isApproxCacheEnabled 读路径须含 process.env.${APPROX_KEY}`,
    );
  });

  it('UT-DOC-APPROX-07: 三方合取：example、§3、白皮书同时含该键；开关读路径访问形齐全', () => {
    assert.ok(backendExampleKeys.has(APPROX_KEY), `example 缺失: ${APPROX_KEY}`);
    assert.ok(tableNames.has(APPROX_KEY), `§3 表缺失: ${APPROX_KEY}`);
    assert.ok(securityAiGuardText.includes(APPROX_KEY), `白皮书缺失: ${APPROX_KEY}`);
    assert.ok(
      hasProcessEnvAccess(backendCorpus, APPROX_KEY),
      `后端源码缺失 process.env.${APPROX_KEY}`,
    );
    assert.equal(
      approxCacheSwitchHasProcessEnvAccess(approxCacheSrc),
      true,
      `开关读路径缺失 process.env.${APPROX_KEY}（死函数字面不算）`,
    );
  });

  it('UT-DOC-APPROX-08: 既有 AI_REQUIRE_SIGNED_HEADERS 等行不破', () => {
    for (const key of ['AI_REQUIRE_SIGNED_HEADERS', 'AI_METRICS_TOKEN']) {
      assert.ok(backendExampleKeys.has(key), `example 须仍含 ${key}`);
      assert.ok(tableNames.has(key), `§3 表须仍含 ${key}`);
      assert.ok(
        hasProcessEnvAccess(backendCorpus, key),
        `业务源码须仍有 process.env.${key}`,
      );
    }
  });

  it('UT-DOC-APPROX-09: isApproxCacheEnabled 默认返回值保持关闭', async () => {
    const { isApproxCacheEnabled, setApproxCacheEnabledOverride } = await import(
      '../../backend/src/answer-approx-cache.js'
    );
    const saved = process.env.AI_APPROX_CACHE_ENABLED;
    try {
      setApproxCacheEnabledOverride(null);
      delete process.env.AI_APPROX_CACHE_ENABLED;
      assert.equal(isApproxCacheEnabled(), false, '未设 env 时须返回 false');

      for (const v of ['false', '0', '', 'yes']) {
        process.env.AI_APPROX_CACHE_ENABLED = v;
        assert.equal(
          isApproxCacheEnabled(),
          false,
          `非 true/1 须关闭: ${JSON.stringify(v)}`,
        );
      }
      for (const v of ['true', '1', 'TRUE']) {
        process.env.AI_APPROX_CACHE_ENABLED = v;
        assert.equal(
          isApproxCacheEnabled(),
          true,
          `trim 后小写 ∈ {true,1} 须开启: ${JSON.stringify(v)}`,
        );
      }
    } finally {
      setApproxCacheEnabledOverride(null);
      if (saved === undefined) delete process.env.AI_APPROX_CACHE_ENABLED;
      else process.env.AI_APPROX_CACHE_ENABLED = saved;
    }
  });

  it('UT-DOC-APPROX-10: 边界：不改 S27 命中契约；不要求生产打开；不改 qa.yml', async () => {
    const { isApproxCacheEnabled, setApproxCacheEnabledOverride } = await import(
      '../../backend/src/answer-approx-cache.js'
    );
    const thisSrc = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
    assert.equal(
      /qa\.yml/.test(thisSrc) && /须改\s*qa\.yml|readFileSync\([^)]*qa\.yml/.test(thisSrc),
      false,
      '本表 PASS 不要求改 qa.yml',
    );
    assert.ok(
      thisSrc.includes('backend/.env.example') || BACKEND_EXAMPLE.includes('.env.example'),
      '本表额外锁 example',
    );
    assert.ok(DEPLOY_DOC.endsWith('deployment-and-operations.md'), '本表额外锁部署 §3');
    assert.ok(
      backendExampleKeys.has(APPROX_KEY) && tableNames.has(APPROX_KEY),
      '不得以白皮书点名替代 example / §3 缺键',
    );
    assert.ok(securityAiGuardText.includes(APPROX_KEY), '白皮书仍须点名该键（对齐 §2.66）');

    const saved = process.env.AI_APPROX_CACHE_ENABLED;
    try {
      setApproxCacheEnabledOverride(null);
      delete process.env.AI_APPROX_CACHE_ENABLED;
      assert.equal(
        isApproxCacheEnabled(),
        false,
        'PASS 不要求进程把开关设为 true；未设时保持关闭',
      );
    } finally {
      if (saved === undefined) delete process.env.AI_APPROX_CACHE_ENABLED;
      else process.env.AI_APPROX_CACHE_ENABLED = saved;
    }
  });

  it('UT-DOC-APPROX-11: generate 路径经 isApproxCacheEnabled() 读开关，禁止死函数凑绿', () => {
    assert.ok(
      /from\s+['"]\.\/answer-approx-cache\.js['"]/.test(serverExpressSrc),
      'generate 入口须从 answer-approx-cache.js 导入开关判定',
    );
    assert.ok(
      /\bisApproxCacheEnabled\s*\(\s*\)/.test(serverExpressSrc),
      'server-express.js 的 generate 路径须调用 isApproxCacheEnabled()',
    );
    assert.equal(
      approxCacheSwitchHasProcessEnvAccess(approxCacheSrc),
      true,
      '仓库真实 answer-approx-cache.js 的开关读路径须含 process.env 访问形',
    );

    const deadReader = extractExportedFunction(approxCacheSrc, 'readApproxCacheEnabledEnv');
    if (deadReader) {
      const enableFn = stripJsComments(extractExportedFunction(approxCacheSrc, 'isApproxCacheEnabled'));
      assert.ok(
        /\breadApproxCacheEnabledEnv\s*\(/.test(enableFn),
        '若存在只读 process.env 的导出函数，则须被 isApproxCacheEnabled 调用',
      );
    } else {
      const stripped = stripJsComments(approxCacheSrc);
      assert.equal(
        /export function readApproxCacheEnabledEnv/.test(stripped),
        false,
        '不得保留无调用方的 readApproxCacheEnabledEnv 死导出',
      );
    }
  });
});

