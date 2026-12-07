/**
 * 已合入 main 的 PR 若对应仍为 todo/waiting_ack 的队列项，写入「ID 完成」并改 done。
 * 覆盖：auto-* 日修/手合 Draft、标题带 [V1]/旁支 osv 按包名匹配（如 fix/proxy-addr 无 ID）。
 *
 * 用法:
 *   node scripts/automation/close-queue-from-merged-prs.js [--dry-run] [--days 14]
 *   node scripts/automation/close-queue-from-merged-prs.js --backlog <md> --prs <json>
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AUTO_BRANCH_RE = /^auto-(?:fix|feat)\/([a-z][0-9]+)-[0-9]{8}$/i;
const BRACKET_ID_RE = /\[([A-Z][0-9]+)\]/g;
/** 分拣脚本写入的任务列：升级 <lock> 的 <pkg> <from>→<to> */
const OSV_TASK_RE = /升级\s+\S+\s+的\s+([^\s；;]+)\s+(\S+)→(\S+)/;

/**
 * 从已合并 PR 元数据提取 backlog ID（分支名 + 标题/正文方括号）。
 * @param {{ headRefName?: string, title?: string, body?: string }} pr
 * @returns {string[]}
 */
export function extractIdsFromPr(pr) {
  const ids = new Set();
  const head = String(pr.headRefName || '');
  const branchMatch = AUTO_BRANCH_RE.exec(head);
  if (branchMatch) ids.add(branchMatch[1].toUpperCase());

  const text = `${pr.title || ''}\n${pr.body || ''}`;
  for (const match of text.matchAll(BRACKET_ID_RE)) {
    ids.add(match[1].toUpperCase());
  }
  return [...ids];
}

/**
 * 从 osv 任务列解析包名与目标版本。
 * @param {string} task
 * @returns {{ name: string, current: string, target: string } | null}
 */
export function parseOsvTask(task) {
  const match = OSV_TASK_RE.exec(String(task || ''));
  if (!match) return null;
  return { name: match[1], current: match[2], target: match[3].replace(/[；;].*$/, '') };
}

/**
 * 旁支 PR（无 backlog ID）是否像在修该 osv 包。
 * @param {{ title?: string, body?: string, files?: Array<{ path?: string }> }} pr
 * @param {{ name: string, target: string }} pkg
 * @returns {boolean}
 */
export function prMatchesOsvPackage(pr, pkg) {
  const text = `${pr.title || ''}\n${pr.body || ''}`;
  if (!text.includes(pkg.name)) return false;
  if (!text.includes(pkg.target)) return false;
  // 排除「不升级」等否定措辞，避免文档提及包名误销账。
  const upgradeCue = /升到|升至|(?<!不)升级|bump|upgrade|→|->/.test(text);
  if (!upgradeCue) return false;
  const files = Array.isArray(pr.files) ? pr.files : [];
  if (files.length === 0) return true;
  return files.some((file) => {
    const p = file.path || file.filename || '';
    return /package-lock\.json$|pnpm-lock\.yaml$|yarn\.lock$/.test(p);
  });
}

/**
 * @param {string} markdown
 * @returns {Array<{ id: string, source: string, status: string, task: string, lineIndex: number }>}
 */
export function listOpenQueueRows(markdown) {
  const lines = markdown.split('\n');
  const rows = [];
  let inQueue = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('## ')) {
      inQueue = /队列表/.test(line);
      continue;
    }
    if (!inQueue) continue;
    if (!/^\|\s*[A-Z][0-9]+\s*\|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 8) continue;
    const status = cells[4];
    if (status !== 'todo' && status !== 'waiting_ack') continue;
    rows.push({
      id: cells[0],
      source: cells[2],
      status,
      task: cells[7],
      lineIndex: i,
    });
  }
  return rows;
}

/**
 * 修订记录是否已有「ID 完成」。
 * @param {string} markdown
 * @param {string} id
 * @returns {boolean}
 */
export function hasCompletionNote(markdown, id) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\|\\s*20[0-9]{2}-[0-9]{2}-[0-9]{2}\\s*\\|\\s*${escaped}\\s+完成`);
  return re.test(markdown);
}

/**
 * 计划：哪些未完成项可因已合 PR 销账。
 * @param {string} backlogText
 * @param {Array<object>} mergedPrs
 * @returns {Array<{ id: string, prNumber: number | string, reason: string, task: string }>}
 */
export function planClosures(backlogText, mergedPrs) {
  const open = listOpenQueueRows(backlogText);
  const byId = new Map(open.map((row) => [row.id, row]));
  /** @type {Map<string, { id: string, prNumber: number | string, reason: string, task: string }>} */
  const planned = new Map();

  const remember = (id, pr, reason) => {
    if (!byId.has(id)) return;
    if (hasCompletionNote(backlogText, id)) return;
    if (planned.has(id)) return;
    const row = byId.get(id);
    planned.set(id, {
      id,
      prNumber: pr.number,
      reason,
      task: row.task,
    });
  };

  for (const pr of mergedPrs) {
    for (const id of extractIdsFromPr(pr)) {
      remember(id, pr, 'pr-id');
    }
  }

  for (const row of open) {
    if (row.source !== 'osv') continue;
    if (planned.has(row.id)) continue;
    if (hasCompletionNote(backlogText, row.id)) continue;
    const pkg = parseOsvTask(row.task);
    if (!pkg) continue;
    for (const pr of mergedPrs) {
      if (prMatchesOsvPackage(pr, pkg)) {
        remember(row.id, pr, `osv-package:${pkg.name}`);
        break;
      }
    }
  }

  return [...planned.values()];
}

/**
 * 把计划中的 ID 改为 done，并追加「ID 完成」修订行。
 * @param {string} markdown
 * @param {Array<{ id: string, prNumber: number | string, task: string }>} closures
 * @param {string} today
 * @returns {{ text: string, changed: boolean }}
 */
export function applyClosures(markdown, closures, today) {
  if (!closures.length) return { text: markdown, changed: false };
  let text = markdown;
  const lines = text.split('\n');

  for (const item of closures) {
    for (let i = 0; i < lines.length; i += 1) {
      if (!lines[i].startsWith(`| ${item.id} |`) && !new RegExp(`^\\|\\s*${item.id}\\s*\\|`).test(lines[i])) {
        continue;
      }
      if (!/\|\s*(todo|waiting_ack)\s*\|/.test(lines[i])) continue;
      lines[i] = lines[i]
        .replace(/\|\s*todo\s*\|/, '| done |')
        .replace(/\|\s*waiting_ack\s*\|/, '| done |');
    }
  }

  text = lines.join('\n');
  const revLines = text.split('\n');
  const revStart = revLines.findIndex((line) => line.startsWith('## 修订记录'));
  if (revStart < 0) return { text, changed: true };

  let lastRev = revStart;
  for (let i = revStart + 1; i < revLines.length; i += 1) {
    if (revLines[i].startsWith('|') && !revLines[i].includes('---')) lastRev = i;
  }

  const notes = [];
  for (const item of closures) {
    if (hasCompletionNote(text, item.id)) continue;
    const task = String(item.task || '').replace(/\n/g, ' ').replace(/\|/g, '/');
    notes.push(`| ${today} | ${item.id} 完成：${task}（PR #${item.prNumber} 已合入） |`);
  }
  if (notes.length) {
    revLines.splice(lastRev + 1, 0, ...notes);
  }
  return { text: revLines.join('\n'), changed: true };
}

/**
 * @param {number} days
 * @returns {string} YYYY-MM-DD
 */
export function mergedSinceDate(days, now = new Date()) {
  const d = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * 通过 gh 拉取近期已合入 main 的 PR。
 * @param {{ days?: number, cwd?: string }} options
 * @returns {Array<object>}
 */
export function fetchMergedPrs(options = {}) {
  const days = options.days ?? 14;
  const since = mergedSinceDate(days);
  const result = spawnSync(
    'gh',
    [
      'pr', 'list',
      '--base', 'main',
      '--state', 'merged',
      '--limit', '100',
      '--json', 'number,title,body,headRefName,mergedAt,files',
    ],
    {
      cwd: options.cwd,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  if (result.status !== 0) {
    throw new Error(`gh pr list 失败：${result.stderr || result.stdout || result.status}`);
  }
  const all = JSON.parse(result.stdout || '[]');
  return all.filter((pr) => {
    const mergedAt = pr.mergedAt ? String(pr.mergedAt).slice(0, 10) : '';
    return mergedAt >= since;
  });
}

/**
 * @param {{ backlogPath: string, dryRun?: boolean, today?: string, mergedPrs?: Array<object>, days?: number, cwd?: string }} options
 * @returns {{ action: string, closures: Array<object> }}
 */
export function closeQueueFromMergedPrs(options) {
  const backlog = fs.readFileSync(options.backlogPath, 'utf8');
  const mergedPrs = options.mergedPrs || fetchMergedPrs({
    days: options.days ?? 14,
    cwd: options.cwd || path.dirname(options.backlogPath),
  });
  const closures = planClosures(backlog, mergedPrs);
  if (closures.length === 0) {
    return { action: 'none', closures };
  }
  if (options.dryRun) {
    return { action: 'dry-run', closures };
  }
  const today = options.today || new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const applied = applyClosures(backlog, closures, today);
  fs.writeFileSync(options.backlogPath, applied.text);
  return { action: 'closed', closures };
}

function main(argv = process.argv.slice(2)) {
  const root = path.resolve(
    argv.includes('--root') ? argv[argv.indexOf('--root') + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  );
  const backlogPath = argv.includes('--backlog')
    ? argv[argv.indexOf('--backlog') + 1]
    : path.join(root, 'docs/backlog.md');
  let mergedPrs;
  if (argv.includes('--prs')) {
    mergedPrs = JSON.parse(fs.readFileSync(argv[argv.indexOf('--prs') + 1], 'utf8'));
  }
  const days = argv.includes('--days') ? Number(argv[argv.indexOf('--days') + 1]) : 14;
  const result = closeQueueFromMergedPrs({
    backlogPath,
    dryRun: argv.includes('--dry-run'),
    mergedPrs,
    days,
    cwd: root,
  });
  if (result.closures.length === 0) {
    console.log('没有可因已合 PR 销账的队列项');
    return;
  }
  const verb = result.action === 'dry-run' ? '将销账' : '已销账';
  for (const item of result.closures) {
    console.log(`${verb} ${item.id} ← PR #${item.prNumber} (${item.reason})`);
  }
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry && fileURLToPath(import.meta.url) === entry) {
  main();
}
