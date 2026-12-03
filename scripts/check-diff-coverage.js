/**
 * E16：PR 新增可执行行的行覆盖率门禁。
 *
 * 口径：只看 `base...head` diff 新版本侧的新增行；其中在 lcov 里带 `DA:` 记录的行才是可执行行，
 * 前后端合并成一个比例。`covered / total * 100` 严格小于阈值则失败，恰好等于放行；
 * 没有任何新增可执行行时直接放行（不把 0/0 当作 0%）。
 * 只认 Lines，不读取其它覆盖率指标；不补已有代码存量（未改动的行不进分母）。
 *
 * 用法（在仓库根目录执行）：
 *   PR_BASE_SHA=<sha> PR_HEAD_SHA=<sha> node scripts/check-diff-coverage.js \
 *     --backend-lcov backend/coverage/lcov.info --frontend-lcov frontend/coverage/lcov.info
 * 可选 `--root <dir>` 指定仓库根（默认当前目录）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/** PR 新增可执行行覆盖率门槛（百分比，唯一定义处）。 */
export const DIFF_COVERAGE_THRESHOLD = 80;

/** 参与统计的包；key 同时是仓库根下的目录名。 */
const PACKAGES = ['backend', 'frontend'];

/**
 * 去掉 diff 头里可能出现的引号与 `b/` 前缀，得到仓库根相对路径。
 * @param {string} raw `+++ ` 之后的文本
 * @returns {string | null} `/dev/null`（整文件删除）返回 null
 */
function normalizeDiffPath(raw) {
  let p = raw.replace(/\t.*$/, '').trim();
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  if (p === '/dev/null') return null;
  return p.replace(/^b\//, '');
}

/**
 * 解析 `git diff -U0` 输出，返回每个文件在新版本里的新增行号。
 * 用 hunk 头里的行数计数来界定 hunk，避免把内容以 `++` 开头的新增行误当文件头。
 * @param {string} diffText
 * @returns {Map<string, number[]>} 仓库根相对路径 → 升序行号；没有新增行的文件不出现
 */
export function parseAddedLines(diffText) {
  const result = new Map();
  let file = null;
  let oldLeft = 0;
  let newLeft = 0;
  let newLine = 0;

  for (const line of String(diffText).replace(/\r\n/g, '\n').split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith('+')) {
        newLeft -= 1;
        if (file) {
          if (!result.has(file)) result.set(file, []);
          result.get(file).push(newLine);
        }
        newLine += 1;
        continue;
      }
      if (line.startsWith('-')) {
        oldLeft -= 1;
        continue;
      }
      if (line.startsWith('\\')) continue;
    }
    if (line.startsWith('diff --git ')) {
      file = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      file = normalizeDiffPath(line.slice(4));
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
      newLine = Number(hunk[2]);
    }
  }
  return result;
}

/**
 * 把 lcov `SF:` 路径归一成仓库根相对路径。
 * @param {string} sf
 * @param {string} root 包目录名（backend / frontend）
 * @param {string} [repoRoot] 仓库根绝对路径；缺省时按 `/<root>/src/` 段截取
 * @returns {string}
 */
function normalizeLcovPath(sf, root, repoRoot) {
  const posix = sf.replace(/\\/g, '/');
  if (path.posix.isAbsolute(posix)) {
    if (repoRoot) {
      const rel = path.posix.relative(repoRoot.replace(/\\/g, '/'), posix);
      if (!rel.startsWith('..')) return rel;
    }
    const marker = `/${root}/src/`;
    const idx = posix.lastIndexOf(marker);
    return idx >= 0 ? posix.slice(idx + 1) : posix;
  }
  const rel = posix.replace(/^\.\//, '');
  return rel.startsWith(`${root}/`) ? rel : `${root}/${rel}`;
}

/**
 * 解析 lcov：只读 `SF:` 与 `DA:`，`DA` 才是可执行行。
 * @param {string} lcovText
 * @param {{ root: string, repoRoot?: string }} options root 为包目录名
 * @returns {Map<string, Map<number, number>>} 仓库根相对路径 → (行号 → 命中次数)
 * @throws {Error} 没有任何 `SF:` 记录（空文件或非 lcov 内容）
 */
export function parseLcov(lcovText, { root, repoRoot } = {}) {
  const files = new Map();
  let current = null;
  let sawSource = false;
  for (const raw of String(lcovText).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      sawSource = true;
      const key = normalizeLcovPath(line.slice(3), root, repoRoot);
      if (!files.has(key)) files.set(key, new Map());
      current = files.get(key);
    } else if (line === 'end_of_record') {
      current = null;
    } else if (current && line.startsWith('DA:')) {
      const [lineNo, hits] = line.slice(3).split(',');
      const n = Number(lineNo);
      const h = Number(hits);
      if (!Number.isInteger(n) || !Number.isFinite(h)) continue;
      // 同一文件出现多条记录时取较大命中数
      current.set(n, Math.max(current.get(n) ?? 0, h));
    }
  }
  if (!sawSource) throw new Error('lcov 中没有任何 SF 记录');
  return files;
}

/**
 * 判断文件是否在统计范围：前后端 `src/` 下的源码，排除测试文件与 `.d.ts`。
 * @param {string} file 仓库根相对路径
 * @returns {boolean}
 */
export function isInScope(file) {
  if (!/^(?:backend|frontend)\/src\//.test(file)) return false;
  if (!/\.(?:js|mjs|cjs|ts|tsx|vue)$/.test(file)) return false;
  if (/\.d\.ts$/.test(file)) return false;
  if (/^backend\/src\/tests\//.test(file)) return false;
  if (/\.(?:test|spec)\.[^./]+$/.test(file)) return false;
  return true;
}

/**
 * 计算 PR 新增可执行行覆盖率。
 * @param {{ diffText: string, lcov: Map<string, Map<number, number>> }} input
 *   lcov 为前后端合并后的 {@link parseLcov} 结果
 * @returns {{
 *   ok: boolean, pct: number | null, covered: number, total: number,
 *   files: Array<{ file: string, covered: number, total: number, uncovered: number[] }>,
 *   packages: Record<string, { covered: number, total: number }>,
 *   errors: string[]
 * }}
 */
export function evaluateDiffCoverage({ diffText, lcov }) {
  const added = parseAddedLines(diffText);
  const files = [];
  const errors = [];
  const packages = { backend: { covered: 0, total: 0 }, frontend: { covered: 0, total: 0 } };
  let covered = 0;
  let total = 0;

  for (const [file, lines] of added) {
    if (!isInScope(file)) continue;
    const record = lcov.get(file);
    if (!record) {
      errors.push(`${file} 有新增行但未出现在覆盖率报告中（可能没有任何测试加载过它）`);
      continue;
    }
    const executable = lines.filter((n) => record.has(n));
    const uncovered = executable.filter((n) => record.get(n) === 0);
    const fileCovered = executable.length - uncovered.length;
    covered += fileCovered;
    total += executable.length;
    const pkg = file.split('/')[0];
    packages[pkg].covered += fileCovered;
    packages[pkg].total += executable.length;
    files.push({ file, covered: fileCovered, total: executable.length, uncovered });
  }

  // 先乘后除，避免浮点误差把边界值推到阈值另一侧
  const pct = total === 0 ? null : (covered * 100) / total;
  const ok = errors.length === 0 && (pct === null || !(pct < DIFF_COVERAGE_THRESHOLD));
  return { ok, pct, covered, total, files, packages, errors };
}

/**
 * 百分比展示：最多两位小数，不做进位到阈值的取整。
 * @param {number} pct
 * @returns {string}
 */
function formatPct(pct) {
  return `${Number(pct.toFixed(2))}%`;
}

/**
 * 把评估结果渲染为 CLI 输出行。
 * @param {ReturnType<typeof evaluateDiffCoverage>} result
 * @returns {string[]}
 */
export function formatResult(result) {
  const lines = [];
  for (const error of result.errors) lines.push(`❌ ${error}`);
  if (result.pct === null) {
    if (result.errors.length === 0) lines.push('✅ 无新增可执行行（N/A），跳过 PR 新增行覆盖率检查');
    return lines;
  }
  const detail = PACKAGES.map(
    (name) => `${name} ${result.packages[name].covered}/${result.packages[name].total}`,
  ).join('，');
  const summary = `新增可执行行覆盖 ${result.covered}/${result.total} = ${formatPct(result.pct)}（${detail}）`;
  if (result.pct < DIFF_COVERAGE_THRESHOLD) {
    lines.push(`❌ ${summary}，低于 ${DIFF_COVERAGE_THRESHOLD}%`);
    for (const f of result.files) {
      for (const n of f.uncovered) lines.push(`   未覆盖新增行 ${f.file}:${n}`);
    }
  } else if (result.errors.length === 0) {
    lines.push(`✅ ${summary}，达到 ${DIFF_COVERAGE_THRESHOLD}% 门槛`);
  } else {
    lines.push(`ℹ️ ${summary}`);
  }
  return lines;
}

/**
 * 读取并解析某一侧的 lcov。
 * @param {string} lcovPath
 * @param {string} pkg backend / frontend
 * @param {string} repoRoot
 * @returns {Map<string, Map<number, number>>}
 * @throws {Error} 文件缺失、为空或无法解析
 */
function loadLcov(lcovPath, pkg, repoRoot) {
  const abs = path.resolve(repoRoot, lcovPath);
  let text;
  try {
    text = fs.readFileSync(abs, 'utf8');
  } catch (err) {
    throw new Error(`无法读取覆盖率文件 ${lcovPath}：${err.code || err.message}`);
  }
  try {
    return parseLcov(text, { root: pkg, repoRoot });
  } catch (err) {
    throw new Error(`无法解析覆盖率文件 ${lcovPath}：${err.message}`);
  }
}

/**
 * 解析命令行参数。
 * @param {string[]} argv
 * @returns {{ backendLcov: string, frontendLcov: string, root: string }}
 */
function parseArgs(argv) {
  const opts = {
    backendLcov: 'backend/coverage/lcov.info',
    frontendLcov: 'frontend/coverage/lcov.info',
    root: process.cwd(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === '--backend-lcov' && value) opts.backendLcov = argv[++i];
    else if (argv[i] === '--frontend-lcov' && value) opts.frontendLcov = argv[++i];
    else if (argv[i] === '--root' && value) opts.root = path.resolve(argv[++i]);
  }
  return opts;
}

/**
 * 取 `base...head` 的 `-U0` diff。
 * @param {string} base
 * @param {string} head
 * @param {string} repoRoot
 * @returns {string}
 */
function readDiff(base, head, repoRoot) {
  const run = spawnSync(
    'git',
    [
      '-c', 'core.quotepath=false',
      'diff', '-U0', '-M', '--no-color', '--no-ext-diff',
      '--src-prefix=a/', '--dst-prefix=b/',
      `${base}...${head}`,
    ],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    throw new Error(`git diff ${base}...${head} 失败：${(run.stderr || '').trim()}`);
  }
  return run.stdout;
}

/** CLI 入口：任何失败（含无法读取覆盖率）都 exit 1。 */
function main() {
  const opts = parseArgs(process.argv.slice(2));
  const base = process.env.PR_BASE_SHA;
  const head = process.env.PR_HEAD_SHA;
  if (!base || !head) {
    console.error('❌ 缺少 PR_BASE_SHA / PR_HEAD_SHA，无法计算 PR 新增行覆盖率');
    process.exit(1);
  }

  let diffText;
  try {
    diffText = readDiff(base, head, opts.root);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }

  // 只有该侧存在范围内源码新增行时才要求对应 lcov，避免仅改文档/单侧 PR 被无关产物拖累
  const needed = new Set();
  for (const file of parseAddedLines(diffText).keys()) {
    if (isInScope(file)) needed.add(file.split('/')[0]);
  }

  const lcov = new Map();
  const lcovPaths = { backend: opts.backendLcov, frontend: opts.frontendLcov };
  try {
    for (const pkg of PACKAGES) {
      if (!needed.has(pkg)) continue;
      for (const [file, lines] of loadLcov(lcovPaths[pkg], pkg, opts.root)) lcov.set(file, lines);
    }
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }

  const result = evaluateDiffCoverage({ diffText, lcov });
  for (const line of formatResult(result)) console.log(line);
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && process.argv[1].endsWith('check-diff-coverage.js')) main();
