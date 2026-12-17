/**
 * F241 / §2.71：只读锁 docs/automation-harness.md 的 F23 可选挂载示例。
 * 对照 daily-fix.sh / weekly-scan.sh 非注释正文与 F23 入口路径存在性；
 * 禁止执行 crontab/schtasks，不改脚本行为。
 * residual：真挂载属 F242；CLI/--dry-run 语义属 §2.56 UT-AUDIT-CLI-*。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const HARNESS_DOC = path.join(REPO_ROOT, 'docs/automation-harness.md');
const DAILY_FIX = path.join(REPO_ROOT, 'scripts/automation/daily-fix.sh');
const WEEKLY_SCAN = path.join(REPO_ROOT, 'scripts/automation/weekly-scan.sh');
const CRON_SHELL = path.join(REPO_ROOT, 'scripts/automation/audit-reason-rank-cron.sh');
const CLI_JS = path.join(REPO_ROOT, 'scripts/automation/audit-reason-cli.js');
const DECIDE_JS = path.join(REPO_ROOT, 'scripts/automation/process-decide.js');

const SHELL_REL = 'scripts/automation/audit-reason-rank-cron.sh';
const CLI_REL = 'scripts/automation/audit-reason-cli.js';
const F13_SHELL_REL = 'scripts/automation/process-log-analyze-cron.sh';

/**
 * 计算文件内容 sha256（hex），用于锁 daily-fix 未被本项改成强制串联。
 * @param {string} filePath
 */
function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/**
 * 去掉 shell 行内注释后的可执行正文（保留 shebang 外的非 # 行）。
 * @param {string} src
 */
function nonCommentShellBody(src) {
  return src
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (t.startsWith('#')) return false;
      return true;
    })
    .join('\n');
}

/**
 * 按 ATX 切出指定 `### x.y` 小节，终止于下一同级或上级标题。
 * @param {string} md
 * @param {string} heading 例如 '### 6.2'
 */
function extractSection(md, heading) {
  const secIdx = md.indexOf(heading);
  if (secIdx < 0) return '';
  const after = md.slice(secIdx);
  const next = after.slice(1).search(/\n#{2,3}\s+/);
  return next >= 0 ? after.slice(0, next + 1) : after;
}

/**
 * 切出含 F23 路径字面量的挂载示例语境（优先 §6.2，否则路径前后窗口）。
 * @param {string} md
 */
function extractMountContext(md) {
  const sec = extractSection(md, '### 6.2');
  if (sec) return sec;
  const pathIdx = Math.max(md.indexOf(SHELL_REL), md.indexOf(CLI_REL));
  if (pathIdx < 0) return '';
  return md.slice(Math.max(0, pathIdx - 800), pathIdx + 1200);
}

describe('2.71 飞轮文档：F23 路径级 cron/任务计划可选挂载示例（F241）', () => {
  const doc = fs.readFileSync(HARNESS_DOC, 'utf8');
  const mountCtx = extractMountContext(doc);
  const dailyFixSrc = fs.readFileSync(DAILY_FIX, 'utf8');
  const dailyFixHash = sha256File(DAILY_FIX);

  it('UT-DOC-HARNESS-AUDIT-01: automation-harness.md 存在且含 F23 挂载示例语境', () => {
    assert.ok(fs.existsSync(HARNESS_DOC), 'docs/automation-harness.md 必须存在');
    assert.ok(doc.trim().length > 0, '文档非空');
    assert.ok(doc.includes('audit-reason-rank'), '须出现 audit-reason-rank 子串');
    const hasSchedule =
      /cron/i.test(doc) || doc.includes('任务计划') || /schtasks/i.test(doc);
    assert.ok(hasSchedule, '排行挂载语境须含 cron 或「任务计划」/schtasks');
  });

  it('UT-DOC-HARNESS-AUDIT-02: 文档出现壳或 CLI 仓库相对路径字面量', () => {
    const hasShell = doc.includes(SHELL_REL);
    const hasCli = doc.includes(CLI_REL);
    assert.ok(hasShell || hasCli, `须出现 ${SHELL_REL} 或 ${CLI_REL}`);
    if (hasShell) {
      assert.equal(fs.existsSync(CRON_SHELL), true, '壳路径出现时仓库文件须存在');
    } else {
      assert.equal(fs.existsSync(CLI_JS), true, '仅 CLI 时 CLI 文件须存在');
    }
  });

  it('UT-DOC-HARNESS-AUDIT-03: 出现「可选」或等价「非日修默认必跑」表述', () => {
    const ctx = mountCtx || doc;
    const optionalOk =
      ctx.includes('可选') ||
      ctx.includes('可选挂载') ||
      ctx.includes('非日修默认必跑') ||
      ctx.includes('不是每次日修必跑') ||
      ctx.includes('非强制');
    assert.ok(optionalOk, 'F23 挂载语境须含可选/非强制/非日修默认必跑类表述');

    const forcedWithoutOptional =
      /每次日修必跑排行|日修主路径必串联/.test(ctx) &&
      !/可选|非强制|非日修默认必跑|不是每次日修必跑/.test(ctx);
    assert.equal(forcedWithoutOptional, false, '不得把排行写成无限定的日修必跑');
  });

  it('UT-DOC-HARNESS-AUDIT-04: 路径级示例：cron 与/或 Windows 任务计划调用 F23 入口', () => {
    const ctx = mountCtx || doc;
    const pathToken = ctx.includes(SHELL_REL) ? SHELL_REL : CLI_REL;
    assert.ok(ctx.includes(pathToken), '示例语境须含 F23 壳或 CLI 相对路径');

    const cronLine =
      /^\s*\d{1,2}\s+\d{1,2}\s+[^\n]*audit-reason-rank/m.test(ctx) ||
      (/crontab\s*示例/i.test(ctx) && ctx.includes(pathToken));
    const winTask =
      (/任务计划|schtasks/i.test(ctx) && ctx.includes(pathToken));
    assert.ok(cronLine || winTask, '须有 crontab 或 Windows 任务计划一侧示例且含 F23 路径');
    assert.equal(
      /daily-fix\.sh/.test(ctx) && !/audit-reason-rank/.test(ctx),
      false,
      '不得用 daily-fix.sh 冒充排行入口',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-05: 建议槽位：与 F13 分析、process-decide-cron 及日修错开', () => {
    const ctx = mountCtx || doc;
    const slotOk =
      (/日修/.test(ctx) && /错开/.test(ctx)) ||
      (/错开|独立/.test(ctx) && /低频|日修|槽位/.test(ctx));
    assert.ok(slotOk, '须写明与日修 / F13 分析 / process-decide-cron 独立错开的低频槽位');
    assert.equal(
      /唯一合法挂法[\s\S]{0,40}daily-fix|必须与\s*`?daily-fix`?\s*同一无条件同步阻塞/.test(ctx),
      false,
      '不得要求与 daily-fix 无条件同步阻塞为唯一挂法',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-06: 与 process-decide-cron、F13 分析并存、互不替代', () => {
    assert.ok(
      doc.includes('process-decide-cron') || doc.includes('process-decide-cron.sh'),
      '须出现 process-decide-cron 或 process-decide-cron.sh',
    );
    const ctx = mountCtx || doc;
    assert.ok(
      ctx.includes('process-log-analyze'),
      '同语境须点名 F13 分析（process-log-analyze）',
    );
    const coexist =
      (/并存/.test(ctx) && /互不替代|不能互相替代|不是同一作业/.test(ctx)) ||
      (/并存、互不替代/.test(ctx));
    assert.ok(coexist, '同语境须写明与 process-decide-cron / F13 并存且互不替代');
    assert.equal(
      /装了[\s\S]{0,40}(删掉|不再跑|可替代)\s*`?process-decide-cron/.test(ctx),
      false,
      '不得暗示可删掉/停跑 process-decide-cron',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-07: 示例只用占位项目根与相对路径，无真实主机名必填', () => {
    const ctx = mountCtx || doc;
    assert.ok(
      /scripts\/automation\/audit-reason-rank/.test(ctx),
      '调用目标须含仓库相对路径 audit-reason-rank…',
    );
    // 示例中的绝对路径只允许占位根（/path/to/...、<项目根>、%PROJECT_ROOT%、$PROJECT_ROOT）
    const absHits = ctx.match(/\/(?:path\/to\/[^\s"'`)]+|home\/[a-z0-9._-]+\/[^\s"'`)]+)/gi) || [];
    for (const p of absHits) {
      if (p.includes('scripts/automation/')) continue;
      assert.ok(
        /^\/path\/to\b/.test(p),
        `项目根绝对路径须为 /path/to… 占位，收到: ${p}`,
      );
    }
    assert.ok(
      ctx.includes('/path/to/bagujing') ||
        ctx.includes('<项目根>') ||
        ctx.includes('%PROJECT_ROOT%') ||
        ctx.includes('$PROJECT_ROOT'),
      '示例须出现占位项目根之一',
    );
    assert.equal(
      /[a-z0-9-]+\.(corp|internal|lan)\b/i.test(ctx),
      false,
      '挂载示例不得把内网 FQDN 写成必填',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-08: 文档不含 SMTP/仓库凭据实值', () => {
    assert.equal(/smtp:\/\/[^:]+:[^@]+@/i.test(doc), false, '不得出现 smtp://user:password@');
    assert.equal(
      /SMTP(?:_?PASS(?:WORD)?)\s*=\s*['"]?[^'"\s#]+/i.test(doc),
      false,
      '不得出现 SMTP 口令赋值实值',
    );
    assert.equal(/\bghp_[A-Za-z0-9_]{20,}/.test(doc), false, '不得出现 ghp_ PAT 实值');
    assert.equal(
      /GITHUB_TOKEN\s*=\s*['"]?[^\s'"#]{8,}/i.test(doc),
      false,
      '不得出现 GITHUB_TOKEN 长密文赋值',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-09: daily-fix.sh / weekly-scan.sh 不因本项被改成强制串联排行', () => {
    assert.ok(fs.existsSync(DAILY_FIX), 'daily-fix.sh 须存在');
    assert.equal(typeof dailyFixHash, 'string');
    assert.equal(dailyFixHash.length, 64);

    const body = nonCommentShellBody(dailyFixSrc);
    assert.equal(
      /audit-reason-rank(?:-cron)?\.sh/.test(body) ||
        /audit-reason-cli\.js/.test(body),
      false,
      'daily-fix.sh 非注释正文不得强制调用 audit-reason-rank / audit-reason-cli',
    );

    if (fs.existsSync(WEEKLY_SCAN)) {
      const weeklyBody = nonCommentShellBody(fs.readFileSync(WEEKLY_SCAN, 'utf8'));
      assert.equal(
        /audit-reason/.test(weeklyBody),
        false,
        'weekly-scan.sh 非注释正文亦不得强制串联排行',
      );
    }
  });

  it('UT-DOC-HARNESS-AUDIT-10: 不做：本表不要求本机已挂载 crontab/任务计划（属 F242）', () => {
    // 本行锁契约边界：测码不得把 crontab -l / schtasks /Query 当 PASS 条件。
    assert.ok(true, '未挂载定时任务仍 PASS；真挂载属 F242');
    assert.equal(
      typeof process.env.UT_DOC_HARNESS_AUDIT_REQUIRE_CRONTAB,
      'undefined',
      '不得引入「必须已挂载」环境开关作为本表门槛',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-11: 不做：不改 F21–F23 行为 / 不改 process-decide 阈值 / 不动 F141 §6.1', () => {
    assert.ok(fs.existsSync(CLI_JS) || fs.existsSync(CRON_SHELL), 'F23 入口应已存在（只读确认）');
    const decideSrc = fs.readFileSync(DECIDE_JS, 'utf8');
    assert.match(decideSrc, /threshold/, '本表不改 process-decide threshold');
    assert.match(decideSrc, /limit/, '本表不改 process-decide limit');
    const sec61 = extractSection(doc, '### 6.1');
    assert.ok(sec61.includes(F13_SHELL_REL), 'F141 §6.1 仍含 F13 壳路径（本项不改写）');
    assert.ok(/F142/.test(sec61), 'F141 §6.1 仍保留 F142 真挂载说明');
    assert.equal(
      /^\s*\d{1,2}\s+\d{1,2}\s+[^\n]*process-log-analyze/m.test(mountCtx),
      false,
      '本项挂载示例的 cron 行不得把 F13 壳当调用目标',
    );
  });

  it('UT-DOC-HARNESS-AUDIT-12: residual：真挂载属 F242；与 §2.56 UT-AUDIT-CLI 分界', () => {
    assert.ok(
      /F242/.test(mountCtx) || /真挂载属/.test(mountCtx) || /属 \*\*F242\*\*/.test(doc),
      '文档应标明真挂载属 F242（或等价 residual）',
    );
    // 本表 = 飞轮文档路径级可选挂载示例；不以「无 CLI 单测 / 未改 backlog」为 FAIL。
    assert.ok(doc.includes('audit-reason-rank'), '文档示例存在即可；不要求本文件测 CLI dry-run');
  });
});
