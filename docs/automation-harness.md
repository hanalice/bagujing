# 自制工程飞轮（Automation Harness）

> 目标：在契约已冻的前提下，尽量**离人自转**——发现缺口 → 进队列 → 能自动做的自动做 → 不能自动的先拆再做 → 卡住就通知人，避免静默停摆。  
> 调度真相源仍是 [`backlog.md`](backlog.md)；流程自身故障用 [`process-backlog.md`](process-backlog.md)。本页只描述全局设计与缺口，不写利用步骤。

---

## 1. 从「两环」到「飞轮」

原先只有两环：

| 环 | 脚本 | 作用 |
| --- | --- | --- |
| 日修 | `daily-fix-cron.sh` → `daily-fix.sh` | 领 `auto`+`todo`，实现、门禁、审核、开 PR |
| 周扫 | `weekly-scan-cron.sh` → `weekly-scan.sh` | 扫代码/文档漂移，往 backlog 补已冻或待决项 |

缺片时会发生：日修把 `auto` 做完 → 队列空 → cron 空转成功退出 → **人几天不看就停摆**；`assist`/`manual` 堆着却进不了日修。

现在补上的环：

| 环 | 脚本 | 作用 |
| --- | --- | --- |
| 合 PR / 清分支 | `merge-remote-prs.sh`、`prune-merged-branches.sh`、`close-queue-from-merged-prs.sh` | 日修前消化已绿 PR；按已合 PR（含旁支）销账 todo/waiting_ack，避免重复领取 |
| 拆条 | `split-item.sh` | `assist`/`manual` 不能直接进日修时：拆 1 + 评 A/B，**双评 2/2** 才写成 `auto` |
| 流程飞轮 | `process-decide-cron.sh` → `process-decide.js` | 读 `logs/automation-runs.ndjson`，重复失败才改 `process-backlog.md` |
| 流水线日志分析（可选） | `process-log-analyze-cron.sh` → `process-log-analyze.js` | 读 NDJSON + 近日 cron 日志 → 只写 `process-backlog` 的 assist/待决；**非日修默认必跑**，见 §6.1 |
| 人工触达 | `lib/notify-email.sh` | 空队列、脏工作区、fetch/鉴权失败、拆条否决、门禁/审核反复失败等发邮件，避免静默 |

日修 cron 的顺序（摘要）：

```
fetch → main 快进
  → 合并远端日修/周扫 PR（合不了则今日停，并记原因/可发信）
  → 删已合并本地分支
  → 按已合 PR 销账（旁支/手合 Draft →「ID 完成」+ done）
  → reconcile 收回队列表
  → 漏洞月报分拣至多 1 条
  → 若无 auto+todo 且有 assist|manual+todo：split-item --yes（每天最多 1 条，只 commit）
  → daily-fix --yes --push（复用拆条分支 → 改名 auto-* → 一个 PR）
  → 若拆成功但日修失败：兜底仍推 auto-* PR，避免 empty_queue 死循环
```

---

## 2. 飞轮总览

```mermaid
flowchart TD
  subgraph discover [发现]
    WS[周扫描 weekly-scan]
    PD[流程决策 process-decide]
    LA[日志分析 业务/流水线 缺口]
  end

  subgraph queue [队列]
    BL[docs/backlog.md]
    PB[docs/process-backlog.md]
    PEN[待决表 需人拍板]
  end

  subgraph execute [执行]
    SPLIT[拆条 split-item<br/>双评 2/2]
    DF[日修 daily-fix<br/>仅 auto+todo]
    MRG[merge-remote-prs]
  end

  subgraph human [人工触达]
    MAIL[SMTP 邮件 notify-email]
  end

  WS -->|auto 或 assist/manual| BL
  WS -->|产品分叉等| PEN
  PD -->|重复失败| PB
  LA -.->|尚未闭环 见第 5 节| BL

  BL -->|assist/manual| SPLIT
  SPLIT -->|2/2 通过| BL
  SPLIT -->|否决| PEN
  SPLIT -->|否决| MAIL
  PB -->|须人冻成 auto 后<br/>daily-fix --queue process| DF

  BL -->|auto+todo| DF
  DF --> MRG
  MRG -->|冲突/qa 未过| MAIL

  DF -->|empty_queue 等| MAIL
  PD -->|次数不降写待决| PEN
  PEN --> MAIL
```

---

## 3. 各环职责与边界

### 3.1 周扫描（补题）

- **做**：把能冻契约的缺口写成 `auto`+`todo`（单次有上限）；叫人的写入待决；可把能拆的父项标 `split` 并补子项。
- **不做**：擅自把未冻的 `assist`/`manual` 改成 `auto`；写利用步骤。
- **和拆条的分工**：周扫可以顺手拆；空队列时的**主动拆**由 `split-item` 承担，避免日修停摆。

### 3.2 拆条（assist/manual → 可日修）

详见 [`backlog.md`](backlog.md) 文首「自动拆条」。要点：

- 提案人（拆）**不计票**；评 A / 评 B **计票**；采用须 **2/2 PASS**。
- 评委只做五条二元清单（一次 PR / 契约不打架 / manual 壳分离 / 不误标 auto / 不重复抢范围）。
- 同一条目：主拆 1 + 最多改版 1；每轮双评；仍不过 → **不新增 auto**，可记待决并邮件 `split_rejected`。
- **commit 边界**：拆条单独一笔 `docs(backlog)`；与日修实现 **禁止 squash**。
- **PR 策略**：cron 用 `--yes`（不开 PR）。日修复用该分支改名为 `auto-fix|feat/<子项>-日期`，与日修变更打进**同一个**可被 `merge-remote-prs` 合并的 PR。不要为 `docs/split-*` 单独开 PR（合不进 → main 持续无 auto → `empty_queue` 循环）。
- 手动单独合入时仍可用 `--yes --push`。

### 3.3 日修（执行 auto）

- 只领 `auto`+`todo`（可 `--queue process` 读流程队列）。
- 阶段：登记 `test_cases` → 实现 → `qa-report` → 独立审核 → 回写 `done` → PR。
- 若当前已在领先 `main` 的拆条分支上：`git_sandbox_prepare_task_branch` 复用并改名，PR 基线仍为 `main`；日修 diff 起点为拆条 tip（审核看不到拆条 commit 里的 backlog 差分）。
- 前置依赖合 PR 脚本：有未合日修 PR 且不能自动合时，**今日不新开**，避免分叉爆炸。`--push` 时若远端已有开放的 `auto-fix/*` 或 `auto-feat/*`，日修直接拒绝，不再从同一版队列切开下一条。

### 3.5 队列表合并（2026-11-26 事故）

2026-11-25 四条日修 PR（S22–S25）从同一版 `docs/backlog.md` 切开，每条都把自己的一行改成 `done`。人在把 `main` 合进后一条分支时，冲突解决把已经完成的 S22 写回 `todo`，并让 S23、S24 各留下一行 `todo` 和一行 `done`。修订记录里的「S22 完成」还在。2026-11-26 10:00 的日修只读队列表，看到 S22 仍是优先级 10 的 `todo`，又开了 [PR #103](https://github.com/hanalice/bagujing/pull/103)。

规则：

- 同一 ID 在队列表只留一行。`done` / `split` 胜出 `todo`。
- 修订记录出现「ID 完成」而队列表仍是 `todo` 时，收回为 `done`。选单同样跳过这种 ID。
- 日修 cron 在选任务前跑 `reconcile-backlog.sh --commit`。`main` 不能直推，这次提交留在本地，由紧接着的日修 PR 带上 origin。
- 自动合并时，多于一条日修 PR 仍全部留下。恰好一条且**只有** `docs/backlog.md` 冲突时，用两边的队列表和修订记录做上述收回，再合并。契约或其它文件有分歧则停，并按原路径通知人。
- 不要在 GitHub 上逐行手改这张表的状态。手改错了，下一轮 cron 仍会按完成记录收回，避免再修一次已完成的项。

### 3.4 流程飞轮（流水线自检）

- 输入：`logs/automation-runs.ndjson`（gitignore，不进库）。
- 同一原因在窗口内满阈值 → 追加 `process-backlog` 的 `assist` 或降优先级；次数不降 → 待决。
- `ok` / `empty_queue` / `already_running` 等不计为「要修流水线」。
- 流程项同样要冻契约后才能被日修执行（与业务队列同一套分级纪律）。

### 3.5 邮件通知（防静默）

- 配置：本机 `~/.config/bagujing/automation-notify.env` 或 `scripts/automation/automation-notify.env.local`（见 `automation-notify.env.example`，**勿提交密钥**）。
- 试发：`./scripts/automation/send-notify-test.sh`。
- 会发信的原因包括：`empty_queue`、`dirty_worktree`、`backlog_reconcile_failed`、`fetch_failed`、`pr_conflict` / `pr_unmerged`、`qa_failed`、`review_rejected`、`agent_auth`、`agent_unavailable`、`contract_missing`、`scan_rejected`、`split_rejected`、`secret_scan`、`commit_hook_failed`、`split_fallback_pr` / `split_fallback_failed`、`waiting_ack`、`unknown`。
- 邮件正文带**动态** `taskId`（不写死 F11 等编号）、当天 cron 日志路径、尾部摘录；「请你做的事」只展开**本次 reason**，避免把通用 QA 手册误当成本次原因。`dirty_worktree` 的日志须含 `❌ 脏路径`，邮件摘录认行首 `❌`。`waiting_ack` 须带 Draft/分支链接，便于人手合或关掉并改队列。
- 队列表收回（`reconcile-backlog.sh --commit`）若被钩子取消，必须 `git restore` 掉 `docs/backlog.md` 的暂存和工作区，并记 `backlog_reconcile_failed` 发信。禁止把半截暂存留到次日，让入口只报笼统的 `dirty_worktree`。
- 提交钩子失败（密钥扫描等）记 `secret_scan` / `commit_hook_failed`，与 `qa_failed` 区分；拆条兜底取号优先分支名 / `.last-daily-fix-task` / 拆条时冻结的首个 auto，避免写回 done 后串到下一条。
- **单测禁发真信**：`automation_record` 会触发通知；测码须 `AUTOMATION_NOTIFY_DISABLE=1`（见 UT-PROCESS-04），否则 pre-commit 跑单测会读本机 SMTP 误发夹具里的 `S14/qa_failed`。
- **不发**：成功、`already_running`、用户取消、dry-run。**Ready∧low 自动合成功不发信**；high 旁路进 `waiting_ack` 要发。

---

## 3.5.1 覆盖率指标：多报告、单硬门槛

`qa-report` 同一次 `test:coverage` 写出 Lines / Branch / Stmts / Funcs（后端 Node 无 Stmts 时写 `—`）。

| 层 | 指标 | 现状 |
| --- | --- | --- |
| 采集与报告 | 四列同表 | **已定**：展示即可 |
| 硬门槛 | **仅 Lines**（E15 历史 ≥60%；E16 diff 新增行 ≥80%） | E16 已由人改为 `auto`+`high`（只拦 PR 新增行）。存量补到两端 Lines ≥80% 是 **E152**，不是门禁。禁止周扫描自行改 E15/E16/E152 分级 |
| Branch 棘轮 | 先报告 → 软 40% → 硬 50% | **暂不做**；另项、须人改分级 |

禁止把硬裁决改成 Branch/Stmts/Funcs；禁止为凑比例缩 include。

---

## 3.5.2 真实全栈冒烟：手动 / 部署前触发（E18）

`scripts/smoke/run-real-smoke.mjs`：`vite build` 产物 + 临时 SQLite + 真实后端 + 本地 LLM 桩 + Playwright（SMOKE-01..05：登录守卫、真实登录、题目列表、详情三字段、助教流式问答）。不 mock 业务接口。

| 项 | 约定 |
| --- | --- |
| 默认流程 | **不接入** `qa-report.sh` / pre-commit / `qa.yml`，省时间与 CI 成本；常规回归仍由单测、主路径 mock E2E 与 qa-report 承担 |
| 触发 | `smoke.yml` 的 `workflow_dispatch`；`deploy.yml` 前置 `smoke` job（`needs` 阻断推送 ECS）。冒烟自建 `dist`，与 tarball 非字节级同一份产物 |
| 裁决 | 退出 0 且至少 1 条通过、无失败 → PASS；其余 FAIL（不做 SKIP） |
| 失败现场 | 上传 `frontend/test-results`（trace / 截图），保留 14 天 |
| 端口 | 默认 3999 / 3101 / 4174，可用 `SMOKE_*_PORT` 覆盖 |
| 数据 | 固定夹具：每次运行在临时目录新建 SQLite（2 分类、2 题目、1 详情；账号 `student` 为生产普通用户形态 role 2 仅 study，`smoke` 为夹具角色 `learner` study + chat_ai 仅用于助教用例），**不读** `backend/data/`，CI 无需私有数据。能证明链路与契约，**不能**证明真实题库内容（数量、分页、长文本）；真实内容正确性由单测与人工负责 |

## 3.6 裁判分工与合入棘轮（risk）

对齐「机器裁判 vs 人裁判」：飞轮继续离人自转；只在高风险加闸。详细列约定见 [`backlog.md`](backlog.md) 文首。

| 角色 | 回答什么 | 现状 |
| --- | --- | --- |
| 机器 | 契约是否冻、测/CI 是否绿、拆条格式、risk 是否可自动合 | qa-report、CI、拆条 2/2、本棘轮 |
| AI 辅审 | 绿了但契约没做完、测文档不同步、明显弱断言/过测捷径 | 日修独立审（不替测试、不替人判 high） |
| 人 | 值不值得合、有无捷径、歪题改队列 | 只偶看 **high**；一人项目 = 本人账号背书 |

**两条车道**

| 车道 | 条件 | 行为 |
| --- | --- | --- |
| 自动 | `auto` + `risk=low` | Ready PR → qa 绿 → `merge-remote-prs` 自动合；全局最多 **1** 条 Ready low |
| 旁路 | `auto` + `risk=high`（缺省=high） | Draft PR 或仅分支；**永不自动合**；不占自动槽 |

硬约束：

1. 「已有开放 PR 则拒开新日修」与自动合并**只认 Ready ∧ low**。Draft / 旁路 high 不挡下一条 low。
2. high 合入前队列表**不得**写 `done`（用 `waiting_ack`）；`done` 仅手合进 main 后写（或修订记录「ID 完成」由收回脚本落 done）。
3. 允许 `1` Ready low + `N` Draft high；禁的是多条会自动合且都改 backlog done 的 Ready low。
4. high 误标 Ready 也**不自动合**；自动槽计数仍按 Ready∧low，避免堵飞轮。
5. 人接旁路：通知带 Draft/分支 → 手合，或 close + 改队列（降级/改契约）+ 一句话原因。
6. **本轮不做**：合入后 audit reason 观察窗（等 F14/F24）；一人项目不上重型 REJECT 状态机。

**周扫**：继续自动合、不加 qa。卡的是「谁能直接标可日修 auto / 谁能标 low」；歪题改队列消化，不 revert 周扫。

---

## 4. 分级如何卡住 / 如何松开

```
发现缺口
  → 能冻且可无人值守？ → auto + todo → 日修
  → 还不能冻？ → assist + todo → 拆条（或人拆）→ auto 子项
  → 含运维壳？ → manual 父项 / 壳 → 拆出代码切片为 auto，壳留 manual
  → 产品分叉 / 破坏性默认？ → 待决 → 邮件或人看推荐 → 逾期可按推荐落盘
```

日修**永远不会**把 `assist`/`manual` 直接当任务做；松开的闸门是拆条 2/2 或人改分级。

---

## 5. 缺口：怎样才算「自己一直转」

下面按「缺了会停」排序。已有的标「已有」；未闭环的标「缺口」，便于下次拆条/周扫登记。

| # | 能力 | 状态 | 不补会怎样 | 建议下一刀 |
| --- | --- | --- | --- | --- |
| 1 | 日修执行 auto | 已有 | — | — |
| 2 | 周扫补 backlog | 已有 | auto 耗尽后无新题 | 保持周扫；空队列靠拆条续命 |
| 3 | 拆 assist/manual | 已有 | 日修空转 | 观察双评否决率，必要时收紧清单 |
| 4 | 合 PR / 清分支 | 已有 | 有 PR 就永远不新开；队列表冲突若手改会把 done 写回 todo | 多于一条日修 PR 不自动挑；仅 backlog 冲突按完成记录收回；其它冲突仍邮件 + 人 |
| 5 | 失败记 NDJSON + 流程队列 | 已有 | 流水线重复挂掉无人修 | 流程项仍须拆/人冻成 auto |
| 6 | 邮件防静默 | 已有 | 人几天不看才发现停摆 | 配好 SMTP；区分「要人」与「已自愈」 |
| 7 | **流水线日志分析 → 自动出题** | **F11–F13 已落地**；本机可选挂载示例见 §6.1（**F141**）；真挂载已落 **F142**（WSL crontab 周日 21:37 → `process-log-analyze-mount.sh`） | 挂载后提案就地提交本地 main、随日修 PR 进 origin；不挂不影响日修 / `process-decide-cron` | 可选低频挂载；**禁止**改成日修默认必跑 |
| 8 | **业务审计 / 指标 → 调优先级或出题** | **F21–F23 已落地**（排行 + 落盘 + CLI/cron 壳）；文档可选挂载示例见 §6.2（**F241**）；本机真挂载属 **F242**（manual） | 线上 reason 飙升但 backlog 顺序不变 | 真挂载见 F242；仍只建议改优先级或开 assist；禁止盲改数字 |
| 9 | 脏工作区自愈 | 部分已有 | 无关改动仍拒跑（不自动 stash） | 收回提交失败已还原 `docs/backlog.md` 并发 `backlog_reconcile_failed`；其它脏路径只在日志写 `❌ 脏路径`，不自动 stash |
| 10 | 鉴权 / fetch 自愈 | 缺口 | agent 或 gh 过期则整周停 | 邮件已有；文档写清续期步骤；不在仓库存长活 token |
| 11 | 待决逾期落盘 | 已有（周扫） | 待决堆积 | 保持 7 天规则；拆条否决进待决后靠人改口径 |
| 12 | 依赖漏洞月报 | 月扫已有；`pick-vulnerability-upgrade.sh` 在日修 cron 收回之后入队至多 1 条 | 脚本没跑时，公告仍不会被日修领到 | 保持一次入队 1 个能落地的包（`auto`+`high`）；扫描器仍不写队列 |
| 13 | 覆盖率门槛 E15/E16 | **推进中**：E14 报告多指标、硬指标仅 Lines；E151 已补前端 Lines≥60%；E16 已由人升为 auto+high（PR 新增行低于 80% 则 CI 失败）；E152 只加测把前后端历史 Lines 补到 ≥80%（不改门槛）；Branch 棘轮暂不做 | 前端 Lines 未达 60% 不能开 E15 | E15 分级以 backlog 为准；E16 只装新增行测量闸；E152 只抬现状；Branch 先观察再另项 40%→50% |
| 14 | risk 合入棘轮 | **已定稿**（§3.6） | 无分流则要么全自动踩坑、要么全员 ACK 堵飞轮 | 脚本认 Ready∧low；high→Draft+waiting_ack |

**原则**：能自动的自动；不能自动的先拆；拆不过或要拍板的必须**触达人**。禁止为了「全自动」把未冻契约标成 `auto`——那会把飞轮变成无人值守踩坑机。`auto` 管无人做，`risk` 管无人合。

---

## 6. 日志与观测（现状 vs 目标）

| 来源 | 位置 | 谁读 | 现状 |
| --- | --- | --- | --- |
| 日修/周扫/拆条结局 | `logs/automation-runs.ndjson` | `process-decide` / F13 分析 | 计数飞轮已有；F13 可另做聚类提案 |
| cron 全文 | `logs/daily-fix-cron-*.log` 等 | 人 / F13 分析壳 | 已有落盘；可选挂载见 §6.1 |
| QA 报告 | `docs/qa_report.md`（gitignore） | 人 / CI Artifact | 门禁用，不进队列 |
| 业务 AI 审计 | `ai_audit_logs` / NDJSON 审计文件 | 人 / F23 排行壳 | S18 已补字段；F2 子项 F21–F23 已落地；可选挂载示例见 §6.2（F241） |
| 业务 metrics | `GET /api/metrics`（可选令牌） | 运维 | 不自动写 backlog |

### 6.1 流水线日志分析：可选路径级挂载（F13 / F141）

F13 入口已在仓库：`scripts/automation/process-log-analyze-cron.sh`（内部调用 `scripts/automation/process-log-analyze.js`）。本节只给**可选挂载**示例，**非日修默认必跑**、**非强制**——不要改 `daily-fix.sh` / `weekly-scan.sh` 把分析串进每次日修主路径。本机真挂载已落 **F142**：WSL crontab 周日 21:37 调 `scripts/automation/process-log-analyze-mount.sh`（壳 + 提案就地提交）；其他机器未挂载时仍可手工执行该壳。

与 `process-decide-cron`（`scripts/automation/process-decide-cron.sh`）**并存、互不替代**：decide 按「满 3 次」计次改流程队列；分析作业聚类日志后只写 `process-backlog` 的 assist/待决。装了分析作业**不能**删掉或停跑 `process-decide-cron`。

建议调度槽位：日修之后，或与日修 / `process-decide-cron` **独立错开**的低频槽位（例如错开约半小时）。勿把 SMTP、仓库 token/PAT 等凭据写入本文或定时任务命令行；邮件通知另条。部署侧环境变量见 [`deployment-and-operations.md`](deployment-and-operations.md)，与本节挂载示例无关。

**crontab 示例**（占位项目根；按本机时区改字段）：

```cron
# 可选：日修之后或独立错开；与 process-decide-cron 并存、互不替代
30 3 * * * cd /path/to/bagujing && bash scripts/automation/process-log-analyze-cron.sh
```

**Windows 任务计划示例**（「起始于」设为占位 `%PROJECT_ROOT%`，操作运行 bash/WSL）：

```text
# 可选挂载；非强制。schtasks 仅示意，真注册属 F142
schtasks /Create /TN "DevAsk-process-log-analyze" /SC DAILY /ST 03:30 /TR "bash -lc 'cd /path/to/bagujing && bash scripts/automation/process-log-analyze-cron.sh'" /F
```

仍未闭环的设计（勿与上节混淆）：

1. **业务分析作业**（须审计窗口，如每日/每周）：按 `reason` 排行 → 是否建议调整业务 backlog 优先级（F2 / F23–F24；禁止盲改数字；F23 壳的路径级可选挂载示例见 §6.2）。  
2. 分析提案仍走与拆条相同的纪律：**不能直接变 auto**。

### 6.2 业务审计 reason 排行：可选路径级挂载（F23 / F241）

F23 入口已在仓库：`scripts/automation/audit-reason-rank-cron.sh`（内部调用 `scripts/automation/audit-reason-cli.js`，串联 F21 排行 + F22 落盘，支持 `--dry-run`，用例见 [`ops-test-cases.md`](ops-test-cases.md) §2.56）。本节只给**可选挂载**示例，**非日修默认必跑**、**非强制**——不要改 `daily-fix.sh` / `weekly-scan.sh` 把审计排行串进每次日修主路径。本机是否真挂载属 **F242**（manual）；未挂载时仍可凭上述壳路径手工执行。

与 F13 流水线日志分析（§6.1，`scripts/automation/process-log-analyze-cron.sh`）、`process-decide-cron`（`scripts/automation/process-decide-cron.sh`）及日修**并存、互不替代**：F13 读流水线 NDJSON/cron 日志、只写 `process-backlog`；decide 按「满 3 次」计次改流程队列；本作业读业务审计 `ai_audit_logs`（+可选 NDJSON 审计）按 `reason` 排行，只调业务 `docs/backlog.md` 的优先级数字或追加 `assist`。装了本作业**不能**删掉或停跑 `process-decide-cron` 或 F13 分析。

建议调度槽位：与日修、F13 分析、`process-decide-cron` **独立错开**的低频槽位（例如错开约半小时；审计窗口须先攒够样本，F21 自检不过时本作业不改任何 md）。勿把 SMTP、仓库 token/PAT 等凭据写入本文或定时任务命令行；邮件通知另条。部署侧环境变量见 [`deployment-and-operations.md`](deployment-and-operations.md)，与本节挂载示例无关。

**crontab 示例**（占位项目根；按本机时区改字段）：

```cron
# 可选：与日修 / F13 分析 / process-decide-cron 错开；并存、互不替代
40 3 * * * cd /path/to/bagujing && bash scripts/automation/audit-reason-rank-cron.sh
```

**Windows 任务计划示例**（「起始于」设为占位 `%PROJECT_ROOT%`，操作运行 bash/WSL）：

```text
# 可选挂载；非强制。schtasks 仅示意，真注册属 F242
schtasks /Create /TN "DevAsk-audit-reason-rank" /SC DAILY /ST 03:40 /TR "bash -lc 'cd /path/to/bagujing && bash scripts/automation/audit-reason-rank-cron.sh'" /F
```

---

## 7. 相关入口

| 入口 | 路径 |
| --- | --- |
| 业务队列 | [`docs/backlog.md`](backlog.md) |
| 流程队列 | [`docs/process-backlog.md`](process-backlog.md) |
| 日修 | `scripts/automation/daily-fix.sh` |
| 拆条 | `scripts/automation/split-item.sh` |
| 周扫 | `scripts/automation/weekly-scan.sh` |
| 流程决策 | `scripts/automation/process-decide.js` / `process-decide-cron.sh` |
| 流水线日志分析（可选） | `scripts/automation/process-log-analyze-cron.sh` / `process-log-analyze.js`（§6.1） |
| 业务审计排行（可选） | `scripts/automation/audit-reason-rank-cron.sh` / `audit-reason-cli.js`（§6.2） |
| 邮件 | `scripts/automation/lib/notify-email.sh` |
| 裁决单测 | `backend/src/tests/split-review.test.js`（`UT-SPLIT-*`） |
| 流程单测 | `backend/src/tests/process-decide.test.js`（`UT-PROCESS-*`） |
| PR Test plan | `scripts/check-pr-test-plan.js`（`qa.yml` 在 pull_request 上拒绝空勾；`git-sandbox.sh` 与月报工作流在 `gh pr create` 前调用） |

---

## 8. 修订记录

| 日期 | 说明 |
| --- | --- |
| 2026-11-19 | 初版：两环升级为飞轮；写明拆条/通知/流程队列；列出日志分析等自转缺口 |
| 2026-11-19 | 缺口 #7/#8 登记为 backlog assist F1/F2（优先级 50/55） |
| 2026-11-26 | 事故：并发日修 PR 的人工合并把 S22 写回 todo，次日又开 PR #103。队列表改为 done 胜出 + 完成记录收回；多于一条日修 PR 不自动合并 |
| 2026-11-30 | §3.6 裁判分工与 risk 棘轮（方案 B：旁路 high 不堵飞轮）；缺口表补 E151/棘轮；邮件增加 `waiting_ack` |
| 2026-11-30 | §3.5.1 覆盖率：多指标同报、硬门槛仅 Lines；Branch 40%→50% 棘轮暂不做 |
| 2026-12-04 | §3.5.2 真实全栈冒烟（E18）：手动 / 部署前触发，不进默认门禁 |
| 2026-12-01 | 缺口 #12 的挑包、闭包、回滚与邮件见 `dependency-upgrade-strategy.md`；分拣脚本尚未接入 |
| 2026-12-01 | 缺口 #12 接入 `pick-vulnerability-upgrade.sh`：日修 cron 收回队列表之后入队至多 1 条 |
| 2026-12-01 | PR 正文的 Test plan 由 `qa.yml` 检查：空勾失败。日修、周扫、拆条、月报只在检查跑完后写 `- [x]` |
| 2026-12-07 | 接入 `close-queue-from-merged-prs.sh`：旁支/手合 Draft 合入后按 PR 销账，避免如 V1/#120 漏写完成记录导致重复日修 |
| 2026-12-11 | 开 PR 前也跑 Test plan 检查：`git-sandbox.sh` 与月报工作流在 `gh pr create` 之前调用 `check-pr-test-plan.js` |
| 2026-12-17 | §6.1：补 F13 路径级 cron / 任务计划**可选**挂载示例（F141）；与 `process-decide-cron` 并存、互不替代；非日修默认必跑 |
| 2026-12-17 | §6.2：补 F23 路径级 cron / 任务计划**可选**挂载示例（F241）；与 F13 分析、`process-decide-cron` 及日修错开并存；非日修默认必跑；真挂载属 F242 |
