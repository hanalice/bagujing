/**
 * E16：PR 新增可执行行行覆盖率 <80% 则 CI 失败。
 * 用例 ID 与 docs/test_cases.md §2.62 对齐。
 * 纯函数用内联 unified diff / lcov 夹具；CLI 用 os.tmpdir() 下的临时 git 仓库，不联网、不碰工作区历史。
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  DIFF_COVERAGE_THRESHOLD,
  parseAddedLines,
  parseLcov,
  evaluateDiffCoverage,
  formatResult,
} from '../../../scripts/check-diff-coverage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'check-diff-coverage.js');
const QA_YML = path.join(PROJECT_ROOT, '.github', 'workflows', 'qa.yml');
const PRE_COMMIT = path.join(PROJECT_ROOT, '.githooks', 'pre-commit');
const QA_REPORT_SH = path.join(PROJECT_ROOT, 'scripts', 'qa-report.sh');
const FORMAT_QA_REPORT_JS = path.join(PROJECT_ROOT, 'scripts', 'format-qa-report.js');
const BACKEND_PACKAGE_JSON = path.join(PROJECT_ROOT, 'backend', 'package.json');
const FRONTEND_VITEST_CONFIG = path.join(PROJECT_ROOT, 'frontend', 'vitest.config.ts');

const tmpDirs = [];
after(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * 构造只含纯新增 hunk 的 -U0 diff。
 * @param {string} file 仓库根相对路径
 * @param {number[]} lines 新版本新增行号（需连续）
 * @returns {string}
 */
function addDiff(file, lines) {
  const first = lines[0];
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${first - 1},0 +${first},${lines.length} @@`,
    ...lines.map((n) => `+line ${n}`),
    '',
  ].join('\n');
}

/**
 * 直接构造 lcov Map（仓库根相对路径 → 行号 → 命中数）。
 * @param {Record<string, Record<number, number>>} spec
 * @returns {Map<string, Map<number, number>>}
 */
function lcovMap(spec) {
  return new Map(
    Object.entries(spec).map(([file, lines]) => [
      file,
      new Map(Object.entries(lines).map(([n, hits]) => [Number(n), hits])),
    ]),
  );
}

/**
 * 生成「前 hit 行命中、其余未命中」的行 → 命中数映射。
 * @param {number} from 起始行号
 * @param {number} count 可执行行总数
 * @param {number} hit 命中行数
 * @returns {Record<number, number>}
 */
function hitSpec(from, count, hit) {
  const out = {};
  for (let i = 0; i < count; i += 1) out[from + i] = i < hit ? 1 : 0;
  return out;
}

/**
 * 去掉整行注释，便于对脚本做「代码里只出现一次」类静态断言。
 * @param {string} source
 * @returns {string}
 */
function stripComments(source) {
  return source
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
    .join('\n');
}

/** 去掉所有 GIT_* 环境变量，防止在 pre-commit 钩子里运行时操作到真实仓库。 */
function cleanGitEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  return env;
}

/**
 * 在临时目录执行 git。
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string}
 */
function git(cwd, args) {
  const run = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd, encoding: 'utf8', env: cleanGitEnv() },
  );
  assert.equal(run.status, 0, `git ${args.join(' ')} 失败：${run.stderr}`);
  return run.stdout.trim();
}

/**
 * 建临时仓库：base 提交与 head 提交各写入一组文件。
 * @param {Record<string, string>} baseFiles
 * @param {Record<string, string>} headFiles head 提交里新增/覆盖的文件
 * @returns {{ dir: string, base: string, head: string }}
 */
function makeRepo(baseFiles, headFiles) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diff-cov-'));
  tmpDirs.push(dir);
  git(dir, ['init', '-q']);
  const write = (files) => {
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), content, 'utf8');
    }
  };
  write({ 'README.md': 'init\n', ...baseFiles });
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--no-verify', '-m', 'base']);
  const base = git(dir, ['rev-parse', 'HEAD']);
  write(headFiles);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--no-verify', '--allow-empty', '-m', 'head']);
  const head = git(dir, ['rev-parse', 'HEAD']);
  return { dir, base, head };
}

/**
 * 写出 lcov 文件（相对仓库目录）。
 * @param {string} dir
 * @param {string} rel
 * @param {string} content
 */
function writeLcov(dir, rel, content) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content, 'utf8');
}

/**
 * 构造 lcov 文本。
 * @param {string} sf SF 路径
 * @param {Record<number, number>} lines 行号 → 命中数
 * @param {string[]} [extra] 额外记录行（如 BRF/FNF）
 * @returns {string}
 */
function lcovText(sf, lines, extra = []) {
  const da = Object.entries(lines).map(([n, h]) => `DA:${n},${h}`);
  return ['TN:', `SF:${sf}`, ...da, ...extra, 'end_of_record', ''].join('\n');
}

/**
 * 以临时仓库为 cwd 运行 CLI。
 * @param {{ dir: string, base: string, head: string }} repo
 * @param {string[]} [args]
 * @returns {{ status: number | null, out: string }}
 */
function runCli(repo, args = ['--backend-lcov', 'backend/coverage/lcov.info', '--frontend-lcov', 'frontend/coverage/lcov.info']) {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: { ...cleanGitEnv(), PR_BASE_SHA: repo.base, PR_HEAD_SHA: repo.head },
  });
  return { status: run.status, out: `${run.stdout || ''}\n${run.stderr || ''}` };
}

/** 构造 base 5 行、head 追加 10 行的 backend/src/a.js 仓库。 */
function makeAppendRepo() {
  const five = Array.from({ length: 5 }, (_, i) => `const a${i + 1} = ${i + 1};`).join('\n') + '\n';
  const ten = Array.from({ length: 10 }, (_, i) => `const b${i + 1} = ${i + 1};`).join('\n') + '\n';
  return makeRepo({ 'backend/src/a.js': five }, { 'backend/src/a.js': five + ten });
}

describe('2.62 PR 新增可执行行行覆盖率 <80% 则 CI 失败（E16）', () => {
  it('UT-DIFF-COV-01: 解析 diff 新增行（新版本行号）', () => {
    const diff = [
      'diff --git a/backend/src/a.js b/backend/src/a.js',
      '--- a/backend/src/a.js',
      '+++ b/backend/src/a.js',
      '@@ -3,0 +4,2 @@',
      '+x4',
      '+x5',
      '@@ -10 +12,3 @@',
      '-old10',
      '+x12',
      '+x13',
      '+x14',
      // B：仅删行
      'diff --git a/backend/src/b.js b/backend/src/b.js',
      '--- a/backend/src/b.js',
      '+++ b/backend/src/b.js',
      '@@ -5,2 +4,0 @@',
      '-gone1',
      '-gone2',
      // C：整文件删除
      'diff --git a/backend/src/c.js b/backend/src/c.js',
      'deleted file mode 100644',
      '--- a/backend/src/c.js',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-c1',
      '-c2',
      // D：纯重命名
      'diff --git a/backend/src/d.js b/backend/src/d2.js',
      'similarity index 100%',
      'rename from backend/src/d.js',
      'rename to backend/src/d2.js',
      '',
    ].join('\n');
    const added = parseAddedLines(diff);
    assert.deepEqual(added.get('backend/src/a.js'), [4, 5, 12, 13, 14]);
    assert.deepEqual([...added.keys()], ['backend/src/a.js'], 'B/C/D 不产生新增行');

    // 内容以 `++` 开头的新增行（diff 里呈现为 `+++ ...`）不得被当成文件头
    const tricky = [
      'diff --git a/backend/src/e.js b/backend/src/e.js',
      '--- a/backend/src/e.js',
      '+++ b/backend/src/e.js',
      '@@ -0,0 +1,2 @@',
      '+++ not a header',
      '+ok',
      '',
    ].join('\n');
    assert.deepEqual(parseAddedLines(tricky).get('backend/src/e.js'), [1, 2]);
  });

  it('UT-DIFF-COV-02: 解析 lcov：DA 才是可执行行，路径归一到仓库根', () => {
    const be = parseLcov(lcovText('src/a.js', { 1: 3, 2: 0 }), { root: 'backend' });
    const fe = parseLcov(lcovText('/abs/ws/frontend/src/b.ts', { 1: 3, 2: 0 }), { root: 'frontend' });
    assert.deepEqual([...be.keys()], ['backend/src/a.js']);
    assert.deepEqual([...fe.keys()], ['frontend/src/b.ts']);
    for (const [map, key] of [
      [be, 'backend/src/a.js'],
      [fe, 'frontend/src/b.ts'],
    ]) {
      const record = map.get(key);
      assert.ok(record.get(1) > 0, '第 1 行已覆盖');
      assert.equal(record.get(2), 0, '第 2 行未覆盖');
      assert.equal(record.has(3), false, '无 DA 的第 3 行不是可执行行');
    }
    // 已知仓库根时按其相对化，不依赖路径里的 /frontend/src/ 片段
    const abs = parseLcov(lcovText('/ws/proj/backend/src/x.js', { 1: 1 }), {
      root: 'backend',
      repoRoot: '/ws/proj',
    });
    assert.deepEqual([...abs.keys()], ['backend/src/x.js']);
  });

  it('UT-DIFF-COV-03: 只数可执行行：空行/注释行不进分母', () => {
    const lines = Array.from({ length: 10 }, (_, i) => i + 1);
    const result = evaluateDiffCoverage({
      diffText: addDiff('backend/src/a.js', lines),
      lcov: lcovMap({ 'backend/src/a.js': { 2: 1, 4: 1, 6: 1, 8: 1, 10: 0 } }),
    });
    assert.equal(result.total, 5);
    assert.equal(result.covered, 4);
    assert.equal(result.pct, 80);
    assert.equal(result.ok, true);
    assert.deepEqual(result.files[0].uncovered, [10], '奇数行不计入分子分母');
  });

  it('UT-DIFF-COV-04: 低于 80% 失败并指出未覆盖行', () => {
    const repo = makeAppendRepo();
    writeLcov(repo.dir, 'backend/coverage/lcov.info', lcovText('src/a.js', hitSpec(6, 10, 7)));
    const cli = runCli(repo);
    assert.equal(cli.status, 1);
    assert.match(cli.out, /70%/);
    assert.match(cli.out, /80%/);
    assert.match(cli.out, /新增/);
    for (const n of [13, 14, 15]) assert.match(cli.out, new RegExp(`backend/src/a\\.js:${n}\\b`));
    assert.doesNotMatch(cli.out, /backend\/src\/a\.js:(?:[6-9]|1[0-2])\b/, '已覆盖行不得列为未覆盖');

    const result = evaluateDiffCoverage({
      diffText: addDiff('backend/src/a.js', Array.from({ length: 10 }, (_, i) => i + 1)),
      lcov: lcovMap({ 'backend/src/a.js': hitSpec(1, 10, 7) }),
    });
    assert.equal(result.ok, false);
    assert.match(formatResult(result).join('\n'), /低于 80%/);
  });

  it('UT-DIFF-COV-05: 阈值边界：80 放行，79.5 失败', () => {
    const run = (count, hit) =>
      evaluateDiffCoverage({
        diffText: addDiff('backend/src/a.js', Array.from({ length: count }, (_, i) => i + 1)),
        lcov: lcovMap({ 'backend/src/a.js': hitSpec(1, count, hit) }),
      });
    assert.equal(run(5, 4).ok, true);
    const b = run(200, 159);
    assert.equal(b.pct, 79.5);
    assert.equal(b.ok, false, '79.5 不得被进位成 80');
    assert.equal(run(9, 7).ok, false);

    const src = fs.readFileSync(SCRIPT, 'utf8');
    const code = stripComments(src);
    assert.equal(DIFF_COVERAGE_THRESHOLD, 80);
    assert.match(code, /pct\s*<\s*DIFF_COVERAGE_THRESHOLD/);
    assert.equal(code.match(/\b80\b/g)?.length, 1, '数值 80 在脚本里只定义一处');
    assert.doesNotMatch(code, /Math\.(?:round|ceil|floor)|toFixed\([^)]*\)\s*[<>]/, '比较前不得取整');
  });

  it('UT-DIFF-COV-06: 命中数为 0 视为未覆盖，>0 视为已覆盖', () => {
    const result = evaluateDiffCoverage({
      diffText: addDiff('backend/src/a.js', [7, 8, 9]),
      lcov: lcovMap({ 'backend/src/a.js': { 7: 0, 8: 1, 9: 250 } }),
    });
    assert.deepEqual(result.files[0].uncovered, [7]);
    assert.equal(result.covered, 2);
    assert.equal(result.total, 3);
  });

  it('UT-DIFF-COV-07: 测试文件与 E2E 不计入', () => {
    const testFiles = [
      'backend/src/tests/x.test.js',
      'frontend/e2e/main.spec.ts',
      'frontend/src/utils/x.test.ts',
      'frontend/src/utils/x.spec.ts',
    ];
    const lcov = {};
    let diff = '';
    for (const f of testFiles) {
      diff += addDiff(f, [1, 2, 3]);
      lcov[f] = { 1: 0, 2: 0, 3: 0 };
    }
    const only = evaluateDiffCoverage({ diffText: diff, lcov: lcovMap(lcov) });
    assert.equal(only.total, 0);
    assert.equal(only.ok, true);

    const mixed = evaluateDiffCoverage({
      diffText: diff + addDiff('backend/src/biz.js', [1, 2, 3, 4]),
      lcov: lcovMap({ ...lcov, 'backend/src/biz.js': { 1: 1, 2: 1, 3: 1, 4: 1 } }),
    });
    assert.equal(mixed.total, 4);
    assert.equal(mixed.covered, 4);
    assert.equal(mixed.ok, true);
  });

  it('UT-DIFF-COV-08: 非源码文件不计入', () => {
    const files = [
      'docs/test_cases.md',
      'scripts/foo.sh',
      '.github/workflows/qa.yml',
      'backend/package.json',
      'frontend/src/assets/a.css',
    ];
    const result = evaluateDiffCoverage({
      diffText: files.map((f) => addDiff(f, [1, 2])).join(''),
      lcov: new Map(),
    });
    assert.equal(result.total, 0);
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
  });

  it('UT-DIFF-COV-09: 无新增可执行行不是 0%，直接放行', () => {
    // A：diff 为空，且 lcov 文件不存在
    const a = makeRepo({}, {});
    const ra = runCli(a);
    assert.equal(ra.status, 0);
    assert.match(ra.out, /无新增可执行行|N\/A/);

    // B：新增的全是注释/空行（lcov 对这些行没有 DA）
    const code = 'const a = 1;\nconst b = 2;\n';
    const b = makeRepo(
      { 'backend/src/a.js': code },
      { 'backend/src/a.js': `${code}// 只是注释\n\n/* 另一段注释 */\n` },
    );
    writeLcov(b.dir, 'backend/coverage/lcov.info', lcovText('src/a.js', { 1: 1, 2: 1 }));
    const rb = runCli(b);
    assert.equal(rb.status, 0);
    assert.match(rb.out, /无新增可执行行|N\/A/);
    assert.doesNotMatch(rb.out, /\b0%/);

    // C：只改文档，lcov 文件不存在
    const c = makeRepo({}, { 'docs/a.md': '新增文档\n' });
    const rc = runCli(c);
    assert.equal(rc.status, 0);
    assert.match(rc.out, /无新增可执行行|N\/A/);
  });

  it('UT-DIFF-COV-10: 不补存量：未改动行的低覆盖不计入', () => {
    const result = evaluateDiffCoverage({
      diffText: addDiff('backend/src/old.js', [101, 102, 103, 104, 105]),
      lcov: lcovMap({
        'backend/src/old.js': { ...hitSpec(1, 100, 0), ...hitSpec(101, 5, 5) },
      }),
    });
    assert.equal(result.total, 5);
    assert.equal(result.covered, 5);
    assert.equal(result.pct, 100);
    assert.equal(result.ok, true);
  });

  it('UT-DIFF-COV-11: 前后端合并成一个比例', () => {
    const run = (be, fe) =>
      evaluateDiffCoverage({
        diffText:
          addDiff('backend/src/a.js', Array.from({ length: be[1] }, (_, i) => i + 1)) +
          addDiff('frontend/src/b.ts', Array.from({ length: fe[1] }, (_, i) => i + 1)),
        lcov: lcovMap({
          'backend/src/a.js': hitSpec(1, be[1], be[0]),
          'frontend/src/b.ts': hitSpec(1, fe[1], fe[0]),
        }),
      });
    const a = run([10, 10], [6, 10]);
    assert.equal(a.pct, 80);
    assert.equal(a.ok, true, '前端单独 60% 不单独失败');
    const b = run([4, 4], [1, 6]);
    assert.equal(b.pct, 50);
    assert.equal(b.ok, false, '后端 100% 不掩盖前端');
    const c = run([8, 10], [8, 10]);
    assert.equal(c.pct, 80);
    assert.equal(c.ok, true);
    assert.deepEqual(a.packages, {
      backend: { covered: 10, total: 10 },
      frontend: { covered: 6, total: 10 },
    });
    assert.match(formatResult(a).join('\n'), /backend 10\/10.*frontend 6\/10/);
  });

  it('UT-DIFF-COV-12: 新增源码文件全无测试 → 0% 失败；不在 lcov 中也失败', () => {
    const lines = Array.from({ length: 20 }, (_, i) => i + 1);
    const a = evaluateDiffCoverage({
      diffText: addDiff('backend/src/new.js', lines),
      lcov: lcovMap({ 'backend/src/new.js': hitSpec(1, 20, 0) }),
    });
    assert.equal(a.pct, 0);
    assert.equal(a.ok, false);

    const b = evaluateDiffCoverage({
      diffText: addDiff('frontend/src/utils/new.ts', [1, 2, 3]),
      lcov: new Map(),
    });
    assert.equal(b.ok, false);
    assert.match(b.errors.join('\n'), /frontend\/src\/utils\/new\.ts/);
    assert.match(b.errors.join('\n'), /未出现在覆盖率报告/);
  });

  it('UT-DIFF-COV-13: 覆盖率产物缺失/无法解析与比例过低可区分', () => {
    const cases = {
      A: null,
      B: '',
      C: 'this is not lcov\n',
    };
    for (const [name, content] of Object.entries(cases)) {
      const repo = makeAppendRepo();
      if (content !== null) writeLcov(repo.dir, 'backend/coverage/lcov.info', content);
      const cli = runCli(repo);
      assert.equal(cli.status, 1, `${name} 退出码`);
      assert.match(cli.out, /无法读取|无法解析/, `${name} 提示`);
      assert.doesNotMatch(cli.out, /低于 80%/, `${name} 不得当作比例过低`);
      assert.doesNotMatch(cli.out, /\b0%/, `${name} 不得当作 0%`);
    }
    const low = makeAppendRepo();
    writeLcov(low.dir, 'backend/coverage/lcov.info', lcovText('src/a.js', hitSpec(6, 10, 7)));
    const out = runCli(low).out;
    assert.match(out, /低于 80%/);
    assert.doesNotMatch(out, /无法读取|无法解析/);
  });

  it('UT-DIFF-COV-14: Branch/Stmts/Funcs 不参与裁决', () => {
    const diffText = addDiff('backend/src/a.js', Array.from({ length: 10 }, (_, i) => i + 1));
    const evalWith = (hit, extra) =>
      evaluateDiffCoverage({
        diffText,
        lcov: parseLcov(lcovText('src/a.js', hitSpec(1, 10, hit), extra), { root: 'backend' }),
      });
    const good = evalWith(10, ['FNF:10', 'FNH:0', 'BRF:10', 'BRH:0']);
    assert.equal(good.ok, true);
    const bad = evalWith(7, ['FNF:10', 'FNH:10', 'BRF:10', 'BRH:10']);
    assert.equal(bad.ok, false);

    const code = stripComments(fs.readFileSync(SCRIPT, 'utf8'));
    assert.doesNotMatch(code, /BRDA|BRF|BRH|FNF|FNH|FNDA/);
  });

  it('UT-DIFF-COV-15: CLI 端到端：临时仓库 base→head 的真实 diff', () => {
    const repo = makeAppendRepo();
    // 故意让 base 里已有的 1–5 行全未覆盖：只统计 head 追加的 6–15 行
    const baseLines = hitSpec(1, 5, 0);
    writeLcov(repo.dir, 'backend/coverage/lcov.info', lcovText('src/a.js', { ...baseLines, ...hitSpec(6, 10, 7) }));
    const low = runCli(repo);
    assert.equal(low.status, 1);
    assert.match(low.out, /70%/);

    writeLcov(repo.dir, 'backend/coverage/lcov.info', lcovText('src/a.js', { ...baseLines, ...hitSpec(6, 10, 8) }));
    const ok = runCli(repo);
    assert.equal(ok.status, 0);
    assert.match(ok.out, /8\/10/);
  });

  it('UT-DIFF-COV-16: qa.yml 仅在 PR 上执行，且不可忽略失败', () => {
    const yml = fs.readFileSync(QA_YML, 'utf8');
    const steps = yml.split(/\n(?=\s*- name:)/);
    const stepIdx = steps.findIndex((s) => s.includes('check-diff-coverage.js'));
    assert.ok(stepIdx >= 0, '须有调用 check-diff-coverage.js 的步骤');
    const step = steps[stepIdx];
    assert.match(step, /^\s*if:\s*github\.event_name == 'pull_request'\s*$/m);
    assert.match(step, /PR_BASE_SHA:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/);
    assert.match(step, /PR_HEAD_SHA:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
    assert.doesNotMatch(step, /continue-on-error:\s*true/);
    assert.match(yml, /fetch-depth:\s*0/);
    const gateIdx = steps.findIndex((s) => s.includes('- name: 运行全栈质量门禁'));
    assert.ok(gateIdx >= 0 && stepIdx > gateIdx, '须在「运行全栈质量门禁」之后');
    assert.equal(steps.filter((s) => s.includes('check-diff-coverage.js')).length, 1);
  });

  it('UT-DIFF-COV-17: 本地不跑 diff 覆盖率，且与 E15 历史门槛互不侵入', () => {
    assert.doesNotMatch(fs.readFileSync(PRE_COMMIT, 'utf8'), /check-diff-coverage/);
    assert.doesNotMatch(fs.readFileSync(QA_REPORT_SH, 'utf8'), /check-diff-coverage/);

    const format = fs.readFileSync(FORMAT_QA_REPORT_JS, 'utf8');
    assert.match(format, /const COVERAGE_LINES_MIN = 60;/);
    assert.equal(/[<>]=?\s*80\b/.test(format), false);

    const script = fs.readFileSync(SCRIPT, 'utf8');
    assert.doesNotMatch(script, /results\.json|qa_report/);
    assert.doesNotMatch(script, /\b60\b/);
  });

  it('UT-DIFF-COV-18: lcov 产物来自既有覆盖率口径，不缩范围、不含 E2E', () => {
    const pkg = JSON.parse(fs.readFileSync(BACKEND_PACKAGE_JSON, 'utf8'));
    const beCmd = pkg.scripts['test:coverage'];
    assert.match(beCmd, /--test-coverage-include=src\/\*\*/);
    assert.match(beCmd, /--test-coverage-exclude=src\/tests\/\*\*/);
    assert.match(beCmd, /--test-reporter=lcov/);
    assert.match(beCmd, /--test-reporter-destination=coverage\/lcov\.info/);

    const vitest = fs.readFileSync(FRONTEND_VITEST_CONFIG, 'utf8');
    const coverageBlock = vitest.slice(vitest.indexOf('coverage:'));
    assert.match(coverageBlock.match(/include:\s*\[([^\]]*)\]/)?.[1] || '', /src\/\*\*/);
    assert.match(coverageBlock.match(/reporter:\s*\[([^\]]*)\]/)?.[1] || '', /'lcov'/);
    assert.doesNotMatch(coverageBlock, /reportsDirectory/, 'lcov 须落在 vitest 默认的 coverage/');
    const exclude = coverageBlock.match(/exclude:\s*\[([^\]]*)\]/)?.[1] || '';
    for (const [, entry] of exclude.matchAll(/'([^']+)'/g)) {
      assert.match(
        entry,
        /^\*\*\/(?:node_modules|dist|e2e)\/\*\*$|^\*\*\/\*\.\{test,spec\}\.\{ts,js\}$/,
        `coverage.exclude 出现非常规项：${entry}`,
      );
    }

    const yml = fs.readFileSync(QA_YML, 'utf8');
    const step = yml.split(/\n(?=\s*- name:)/).find((s) => s.includes('check-diff-coverage.js')) || '';
    assert.match(step, /--backend-lcov backend\/coverage\/lcov\.info/);
    assert.match(step, /--frontend-lcov frontend\/coverage\/lcov\.info/);
    assert.doesNotMatch(step, /e2e|playwright/i);
  });
});
