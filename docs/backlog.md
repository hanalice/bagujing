# 工程待办队列（调度源）

> **本文件进 git**，是 `scripts/automation/daily-fix.sh` 与 `weekly-scan.sh` 的唯一调度源。  
> 内部设计理由与威胁细节仍只写在 gitignore 的 `docs/internal/HLD-*.md`，公开表只写**要改什么**和**完成标准**，不写利用方式。  
> GitHub Issues 不是真相源，避免和本表双写。

**日修只执行 `auto` + `todo`。** `assist` / `manual` 必须先拆成子项、写明契约三行（做 / 不做 / residual），把子项改成 `auto` 后才能被脚本选中。父项状态改为 `split`，cron 不会选它们。

**自动拆条**：`scripts/automation/split-item.sh`（也可手动 `--task <ID>`）。日修 cron 在 **没有** `auto`+`todo`、但仍有 `assist`/`manual`+`todo` 时主动调用，每天最多 1 条。流程为拆 1（不计票）+ 评 A/B（计票）；**双评都通过（2/2）** 才把子项写成 `auto` 并改 backlog；一过一否可改版再评一轮，仍非 2/2 则不新增 `auto`（可记待决）。cron 路径拆条**只 commit、不开独立 PR**，由同次日修改名为 `auto-fix|feat/*` 开**一个** PR（拆条 commit 与日修 commit 分开）；避免 `docs/split-*` 合不进 main 导致持续 `empty_queue`。

**飞轮总设计**：日修 / 周扫 / 拆条 / 合 PR / 流程自检 / 邮件通知，以及日志分析等仍缺的片，见 [`automation-harness.md`](automation-harness.md)。

选任务前由 `scripts/automation/merge-remote-prs.sh` 单独处理远端 PR：`chore/weekly-scan-<日期>` 可合并则直接合入（不卡 qa）。`auto-fix/*` / `auto-feat/*`：**仅 Ready ∧ `risk=low`** 且恰好一条、远端 `qa` 已通过时自动合入；`risk=high`（缺省/未填视同 high）只开 Draft/旁路，**永不自动合**，也不占「已有 Ready low → 拒开新日修」的自动槽。多于一条 Ready low 时一条都不合。只有 `docs/backlog.md` 冲突时，按「done/split 胜出 waiting_ack/todo、修订记录『ID 完成』可把 todo/waiting_ack 收回为 done、同一 ID 只留一行」自动收回。其它文件冲突则本次不新开任务。

远端 PR 处理之后，由 `scripts/automation/prune-merged-branches.sh` 单独删除已合进 `origin/main` 的本地 `auto-fix/*`、`auto-feat/*`、`chore/weekly-scan-<日期>` 分支。未合并的留下。随后 `close-queue-from-merged-prs.sh` 扫描近期已合 PR：分支 `auto-*`、标题 `[ID]`，或 osv 旁支按任务列包名匹配，给仍为 `todo`/`waiting_ack` 的项写「ID 完成」并改 `done`，避免旁支修好后日修重复领取。

**分级**（能不能无人做）

- `auto`：契约已冻、单测能锁死，可 `--yes` 无人值守实现。
- `assist`：还没冻契约；禁止直接做，先拆。
- `manual`：运维开关、真集群、数据批量迁移；禁止自动提交。可拆出代码切片后把切片改成 `auto`，运维壳留 `manual`。

**risk**（做完能不能无人合；与分级正交；列在优先级与任务之间）

- `low` | `high`；**缺省/未填 = high**。只有明确可测、范围小、非敏感面才标 `low`。
- **强制 high**（规则优先）：安全/鉴权（HMAC、JWT、CORS、配额、限流、nonce、密钥/env 默认值）；对外协议（chat/generate 形状、SSE、Prompt 槽）；数据（schema/迁移、审计字段语义、消毒白名单放宽）；门禁自身（qa-report、hooks、merge 脚本）。
- **允许 low**：纯文档对齐（文档测锁）；窄 fix（单测锁死、不动上列面）；文案/日志降噪；「不做」写死的局部重构。
- **吃不准**：`assist`（先拆）或 `auto`+`high`——禁止默认 `low`。
- 周扫按上表初标；拆条 2/2 升 `auto` **必填** risk；评委可否决「不能标 low」。**日修 Agent 禁止改 risk**；人可改。
- 车道：`low` → Ready PR → qa 绿 → 自动合；`high` → Draft/旁路 → 人手合或关掉。

**状态**：`todo` 可被选中（仅 `auto`） / `waiting_ack` high 旁路已实现、等人手合（日修不重领；**合入前禁止写 done**） / `done` 已合入 main / `split` 父项索引。

**优先级**：正整数，越小越先做，步长 10。日修在 `auto` + `todo` 中取数字最小的一行；数字相同则保持表中的上下顺序。`done` / `split` / `waiting_ack` 的优先级列可留空或保留原值。调整优先级只改数字，不挪行。

**类型**：`fix` 走缺陷三段式提交；`feat` 走特性四段式。分支分别为 `auto-fix/<id>-<日期>` 与 `auto-feat/<id>-<日期>`。

ID 规则：`[A-Z][0-9]+`（如 `A81`、`C41`、周扫描新号 `S1`）。周扫描单次最多追加 3 条 `auto`。歪题优先改队列（降级/改契约/移出 todo），不要 revert 周扫。

---

## 待决

> 日修**不读**本节。只有产品分叉、破坏性默认值、角色意见冲突、或公开表措辞需要人看时才写入。  
> 最多 3 条。提出日满 7 天仍未回复，下一周扫描按「推荐」落盘并删行。无行 = 本周不必叫人。


| ID  | 提出日 | 角色 | 问题 | 推荐 |
| --- | --- | --- | --- | --- |

---

## 队列表


| ID | 类型 | 来源 | 分级 | 状态 | 优先级 | risk | 任务 |
| --- | -- | --- | ---- | --- | --- | ---- | -- |
| A1 | fix | P0-2 | auto | done |  |  | 修复 `answer/generate` 记账中 `upstream.status` 未定义 |
| A2 | fix | P0-1 | auto | done |  |  | chat 循环接入 SSE 空闲超时与并发释放 |
| A3 | fix | P0-3 | auto | done |  |  | 移除 Guard 精确哈希内存短接，chat 不再被 `res.json` |
| A4 | fix | P0-4 | auto | done |  |  | 配额预扣改保守上限；失败/abort 回补预扣 token |
| A5 | fix | P2-5 | auto | done |  |  | 缺 Key 或空消息时，chat 先发 `type:error` 事件再 end |
| A6 | fix | P2-3 | auto | done |  |  | `ai-guard-debug` 调试日志降级，生产默认不输出 |
| A7 | fix | P0-8 | auto | done |  |  | `cached_answer` 命中不计配额 |
| A8 | fix | P2-6 | assist | split |  |  | 已拆为 A81 / A82 |
| A81 | fix | P2-6 | auto | done |  |  | 后端 ESLint flat config，当前树 0 error |
| A82 | fix | P2-6 | auto | done |  |  | `qa-report.sh` 纳入 backend lint，error 拦截 |
| B1 | fix | P0-6 | auto | done |  |  | Prompt 分槽：3 条 message；只测结构不测模型听话 |
| B2 | fix | P0-7 | assist | split |  |  | 已拆为 B21 / B22 |
| B21 | fix | P0-7 | auto | done |  |  | 解析入库前服务端 HTML 白名单消毒 |
| B22 | feat | P0-7 | auto | done |  |  | 助教 system 不再要求仅 HTML 输出 |
| B3 | fix | P0-5 | manual | split |  |  | 已拆为 B31 / B33；生产开签名仍为 B32 |
| B31 | fix | P0-5 | auto | done |  |  | 签名开关打开时，有会话也验签 |
| B32 | fix | P0-5 | manual | done |  |  | 生产打开签名开关（运维，禁止改代码默认值） |
| B33 | fix | P0-5 | auto | done |  |  | 登录态的 chat 与 generate 补齐 HMAC 签名头 |
| B4 | fix | P2-1 | auto | done |  |  | CORS `allowedHeaders` 补 `Authorization` |
| B5 | feat | P1-7 | manual | split |  |  | 已拆为 B51 / B52 |
| B51 | feat | P1-7 | auto | done |  |  | 有 Redis 时限流走 Redis，否则内存 Map |
| B52 | feat | P1-7 | auto | done |  |  | 有 Redis 时并发计数走 Redis，否则内存 Map |
| C1 | feat | P1-3 | auto | done |  |  | Prompt 预算：合法 maxChars 硬上限；非法配置不截题面 |
| C2 | feat | P1-2 | manual | split |  |  | 已拆为 C21 / C22 |
| C21 | feat | P1-2 | auto | done |  |  | LIKE 召回后规则打分，指定 id 置顶 |
| C22 | feat | P1-2 | auto | done |  |  | FTS5 虚表查询，失败回退 LIKE |
| C3 | feat | P1-1 | assist | split |  |  | 已拆为 C31 |
| C31 | feat | P1-1 | auto | done |  |  | chat 接收最近 6 轮 messages，绑定当前题面 |
| C4 | feat | P1-4 | manual | split |  |  | 已拆为 C41 / C42 |
| C41 | feat | P1-4 | auto | done |  |  | 解析生成返回 JSON 三字段，失败不入库 |
| C42 | feat | P1-4 | auto | done |  |  | 前端按三字段渲染，不再整篇模型 HTML |
| C5 | fix | P1-6 | assist | split |  |  | 已拆为 C51 |
| C51 | fix | P1-6 | auto | done |  |  | 有上游 usage 则回写审计，否则标记估算 |
| C6 | feat | P1-8 | auto | done |  |  | 模型分层：chat 与解析可分别配置模型 |
| C61 | fix | P1-8 | auto | done |  |  | chat 路由选模补齐 OPENAI_MODEL 向下兼容回退 |
| D1 | feat | P1-5 | assist | split |  |  | 已拆为 D11 / D12 |
| D11 | feat | P1-5 | auto | done |  |  | 同步生成路径对 429/5xx 有限重试 |
| D12 | feat | P1-5 | auto | done |  |  | 进程内连续失败熔断 |
| D2 | feat | P1-5 | manual | split |  |  | 已拆为 D21 |
| D21 | feat | P1-5 | auto | done |  |  | 主 URL 在发出首字节前失败则切备用 URL |
| D3 | feat | P1-2 | manual | split |  |  | 已拆为 S26 |
| D4 | feat | P1-2 | manual | split |  |  | 已拆为 S27 |
| D5 | fix | P2-2 | manual | split |  |  | 已拆为 D51 |
| D51 | fix | P2-2 | auto | done |  |  | 新注册 bcryptjs；登录懒迁移旧哈希 |
| S1 | fix | scan | auto | done |  |  | 机调换票 JWT 与登录票权限面隔离 |
| S2 | fix | scan | auto | done |  |  | Guard 非 debug 路径去掉常开 console.log |
| S3 | feat | scan | auto | done |  |  | 助教前端回传最近 6 轮 messages（对齐 C31） |
| S4 | feat | scan | assist | split |  |  | 已判定助教 Markdown；实现见 S6 |
| S5 | fix | scan | assist | split |  |  | 已拆为 S8 |
| S6 | feat | scan | auto | done |  |  | 助教助手气泡 Markdown + DOMPurify，用户气泡纯文本 |
| S7 | fix | scan | auto | done |  |  | 换票 fetch URL 与签名 path 对齐为 `/api/auth/token` |
| S8 | fix | scan | auto | done |  |  | 对齐 security-ai-guard.md 与签名默认/会话验签/前端 env 名 |
| S9 | fix | scan | auto | done |  |  | 登录态审计 user_identifier 取会话用户主键，忽略客户端 x-user-id 覆盖 |
| S10 | feat | scan | auto | done |  |  | cached_answer 命中且库内为三字段 JSON 时响应顶层带回 summary/keyPoints/nextStep |
| S11 | fix | scan | auto | done |  |  | 对齐 security-ai-guard.md：去掉未实现的用户/角色配额表述 |
| E1 | feat | gate | assist | split |  |  | 已拆为 E11–E17；月报与现有测试/ESLint 门禁不另开实现项 |
| E11 | feat | gate | auto | done |  |  | 提交说明脚本：feat 四段、refactor 三段、轻量 type 有正文；钩子与日修沙盒共用 |
| E12 | feat | gate | auto | done |  |  | PR 使用与 E11 同一套提交说明校验 |
| E13 | feat | gate | auto | done |  |  | pre-commit 拦截暂存区硬编码口令、密钥、私钥与连接串 |
| E14 | feat | gate | auto | done |  |  | qa-report 采集覆盖率写报告（多指标展示；硬口径 Lines；不因比例失败） |
| E15 | feat | gate | auto | done | 10 | high | 历史行覆盖率前后端各 ≥60% 才拦截（前端未达 60% 前禁止改 auto；见 E151） |
| E151 | feat | gate | auto | done | 5 | low | 补前端单测把行覆盖率抬到 ≥60%，为 E15 开闸铺路（只加测、不改门禁脚本） |
| E16 | feat | gate | auto | done | 20 | high | PR 新增可执行行行覆盖率低于 80% 则 CI 失败（不补已有代码存量） |
| E152 | feat | gate | auto | done | 30 | high | 只加单测，把前后端历史 Lines 各补到 ≥80%（不改 E15/E16 门禁） |
| E17 | feat | gate | auto | done |  |  | 部署文档 §3 环境变量名与代码及 .env.example 不一致则单测失败 |
| E18 | feat | test | manual | done |  | high | 真实全栈冒烟：仅手动或部署前经 smoke.yml 触发，不接入默认 qa-report / pre-commit / qa.yml；发布流程接线（deploy.yml）与探活已确认 |
| S12 | fix | scan | auto | done |  |  | 无 Redis 时 middleware 内存 nonce 按 TTL 过期淘汰 |
| S13 | feat | scan | auto | done |  |  | 有 Redis 时日配额预扣/回补走 Redis，否则内存 Map |
| S14 | fix | scan | auto | done | 10 |  | 对齐 security-ai-guard.md：去掉「月配额」已落地暗示，只写日配额 |
| S15 | fix | scan | auto | done | 20 |  | 无效 client token 风控计数按 clientId 聚合，达到阈值才 403 |
| S16 | fix | scan | auto | done | 30 |  | 配置 AI_METRICS_TOKEN 时 /api/metrics 须校验令牌，未配置保持可匿名 |
| S17 | fix | scan | auto | done | 40 |  | 无 Redis 时限流内存 Map 淘汰已过期窗口键 |
| S18 | feat | audit | auto | done |  |  | 审计行补齐失败原因与上游状态，供日后按 reason 排行 |
| F1 | feat | flywheel | assist | split |  |  | 已拆为 F11 / F12 / F13 / F14 |
| F11 | feat | flywheel | auto | done | 50 |  | 流水线日志解析：NDJSON+近日 cron 摘要→reason 聚类提案对象（不写盘；禁 auto） |
| F12 | feat | flywheel | auto | done | 60 |  | 将分析提案只写入 process-backlog 的 assist/待决（禁 auto；不抢 process-decide 降优先级） |
| F13 | feat | flywheel | auto | done | 70 |  | 低频分析 CLI/cron 壳：调 F11+F12；支持 dry-run；与 process-decide 并存 |
| F14 | feat | flywheel | manual | split |  |  | 已拆为 F141 / F142 |
| F141 | feat | flywheel | auto | done | 80 | low | 运维/飞轮文档补 F13 路径级 cron/任务计划示例（可选挂载；禁写成日修默认必跑） |
| F142 | feat | flywheel | manual | done | 90 | high | 本机 crontab/任务计划真挂载 process-log-analyze-cron（运维壳；禁改代码默认强制跑） |
| F2 | feat | flywheel | assist | split |  |  | 已拆为 F21 / F22 / F23 / F24 |
| F21 | feat | flywheel | auto | done | 50 |  | 业务审计 reason 排行：读 ai_audit_logs（+可选 NDJSON）→带门控的提案对象（不写盘；禁 auto） |
| F22 | feat | flywheel | auto | done | 60 |  | 将审计提案只写入业务 backlog：调优先级数字或追加 assist（禁 auto；无提案则原文不变） |
| F23 | feat | flywheel | auto | done | 70 |  | 低频审计排行 CLI/cron 壳：调 F21+F22；支持 dry-run；与 F13/process-decide 并存 |
| F24 | feat | flywheel | manual | split |  |  | 已拆为 F241 / F242 |
| F241 | feat | flywheel | auto | done | 80 | low | 运维/飞轮文档补 F23 路径级 cron/任务计划示例（可选挂载；禁写成日修默认必跑） |
| F242 | feat | flywheel | manual | split |  |  | 已拆为 F2421 / F2422 |
| F2421 | feat | flywheel | auto | done | 90 | high | 审计排行本机挂载包装 audit-reason-rank-mount.sh：调 F23 壳，业务 backlog 提案就地本地提交（不 push）；预先脏则不跑、提交失败还原（不注册定时任务） |
| F2422 | feat | flywheel | manual | todo | 100 | high | 本机 crontab/任务计划真挂载 audit-reason-rank-mount（与日修/F13/process-decide 错开槽位；禁改代码默认强制跑） |
| S19 | fix | scan | auto | done | 100 |  | finalize/reject 审计贯通 actionName/pageTitle/userAgent/pagePath；CORS 放行对应页头 |
| S20 | fix | scan | auto | done | 110 |  | 助教 Markdown 消毒与答案区白名单对齐（ALLOWED_TAGS/ATTR） |
| S21 | feat | scan | auto | done | 120 |  | getMetrics 导出 latencyBuckets 四档延迟计数 |
| S22 | fix | user | auto | done | 10 |  | 401 清会话并离开设置页；无 token 访问 /settings 进入登录 |
| S23 | fix | user | auto | done | 20 |  | 登录与注册支持 Tab 焦点与 Enter 提交 |
| S25 | fix | user | auto | done | 40 |  | generate 首次结构化解析失败时同请求再试一次上游 |
| S26 | feat | scan | auto | done | 130 | high | D3 子项：FTS/LIKE 召回后的本地规则 rerank 与 topK 裁剪（不接向量索引） |
| S27 | feat | scan | auto | done | 140 | high | D4 子项：解析近似缓存仅覆盖非个性化请求，命中门槛与失效边界可测 |
| V1 | fix | osv | auto | done | 150 | high | 升级 backend/package-lock.json 的 proxy-addr 2.0.7→2.0.8；最高 CVSS 9.1；运行时传递依赖；父级 node_modules/express；闭包允许跟着动 forwarded、ipaddr.js；本轮因为它能落地，且按最高 CVSS、运行路径、闭包大小排在第一 |
| S28 | feat | scan | auto | done | 160 | high | 助教/解析 AI 请求附带 X-Page-Path 与 X-Page-Title（对齐 S19 residual） |
| S29 | fix | scan | auto | done | 170 | low | 对齐 security-ai-guard.md：latency 分档、页头审计、S15 部分风控、近似缓存默认关 |
| S30 | fix | scan | auto | done | 180 | high | 三方对齐 AI_APPROX_CACHE_ENABLED：.env.example + 部署文档 §3 + 白皮书一句（默认 false） |
| S32 | feat | scan | manual | done | 190 | high | 生产打开 AI_APPROX_CACHE_ENABLED（运维，禁止改代码默认 false） |
| V2 | fix | osv | auto | done | 200 | high | 升级 frontend/package-lock.json 的 axios 1.13.4→1.20.0；最高 CVSS 8.7；运行时直接依赖；父级 frontend；闭包允许跟着动 asynckit、call-bind-apply-helpers、combined-stream、delayed-stream、dunder-proto、es-define-property、es-errors、es-object-atoms、es-set-tostringtag、follow-redirects、form-data、function-bind、get-intrinsic、get-proto、gopd、has-symbols、has-tostringtag、hasown、math-intrinsics、mime-db、mime-types、proxy-from-env；本轮因为它能落地，且按最高 CVSS、运行路径、闭包大小排在第一 |
| S33 | fix | user | assist | split |  |  | 已拆为 S331 / S332 / S333 |
| S331 | fix | user | auto | done | 210 | high | RUM：index.html 改 %VITE_RUM_ENDPOINT% / %MODE% 注入；endpoint 空则不加载 SDK；启用时 env 按 MODE 映射（production→prod，否则 local） |
| S332 | fix | user | auto | done | 220 | low | RUM：VITE_RUM_ENDPOINT 纳入 frontend/.env.example 与部署文档 §3（E17 三方一致；默认空=禁用） |
| S333 | fix | user | manual | done | 230 | high | 生产宿主注入 VITE_RUM_ENDPOINT 并重建前端（运维，禁止把真实 endpoint 写入仓库） |
| S34 | fix | user | auto | done | 240 | low | iPhone/iPad 底栏不被 Safari 工具栏裁切：壳高 100dvh（vh 后备），安全区留白加在底栏 4rem 之外 |
| S334 | fix | scan | auto | done | 250 | high | S31 落盘：无效 client token 达阈后按 IP 冷却；计数仍按 clientId（对齐 S15） |
| S335 | fix | scan | auto | done | 260 | high | 题目解析页非答案 v-html 字段消毒与答案区 ALLOWED_TAGS/ATTR 对齐 |
| S336 | fix | scan | auto | done | 270 | high | chat 客户端中途断开时中止上游流（断开判定改挂响应 close，审计记 client_abort） |
| S337 | fix | scan | auto | done | 280 | high | generate 结构化解析再试路径：配额与审计计入两次上游调用，第二次熔断不全额回补 |
| S338 | fix | scan | auto | done | 290 | high | AI 路由 5xx 响应与 chat SSE 错误事件不再回传内部异常原文（明确 4xx 文案不变） |
| S340 | fix | scan | auto | done | 300 | low | 文档对齐：`AI_JWT_SECRET` 在服务端进程内不生效（换票票与登录票同用 `JWT_SECRET`），部署文档 §3 与 example 说明改为如实 |
| S339 | fix | scan | auto | waiting_ack | 310 | high | 生产未配置或仍为仓库占位值的 `JWT_SECRET` / `AI_CLIENT_CREDENTIALS` 时拒绝启动；非生产只告警 |
| S341 | fix | scan | auto | todo | 320 | high | generate 客户端中途断开时中止上游调用（断开判定挂响应 close，审计记 client_abort） |
| S342 | fix | scan | auto | todo | 330 | high | 解析三字段入库前服务端去掉 script 标签片段，保留 Markdown 原文形态 |
| S343 | fix | scan | assist | todo | 340 | high | 助教 chat fetch URL 与 axios / 换票同一套 VITE_API_BASE_URL 拼接 |


---

## 契约冻结

日修审核对照对应 `### ID` 小节。未出现「做 / 不做 / residual」三行的 `auto` 项视为未冻，脚本拒绝执行。

### A81

- **做**：新增 `backend/eslint.config.js`（flat config），使 `cd backend && npm run lint` 能跑完；规则集为 ESLint 9 recommended，**不**新开会把当前树打红的 error 规则；当前代码 0 error（存量可用文件级/行级 disable）。
- **不做**：前端 lint、大规模格式化重写、顺手升级其它依赖。
- **residual**：更严规则另开条目，不塞进本项。

### A82

- **做**：`scripts/qa-report.sh` 跑 backend `npm run lint`；仅 error 级失败则非 0 退出（与现有「按测试结果返回退出码」一致）。
- **不做**：把 warning 当失败；改前端 lint 门禁。
- **residual**：无。

### B21

- **做**：`answer/generate` 写入 SQLite 前做 HTML 白名单消毒；单测喂恶意标签后库内无 `script` 标签、无 `javascript:` URL。
- **不做**：改题目页已有的 DOMPurify；改助教前端组件。
- **residual**：其它消费方仍应自行消毒；助教 Prompt 见 B22。

### B22

- **做**：助教 system 文案不再要求「仅 body 内 HTML」；单测锁 Prompt 字符串。
- **不做**：用真实模型输出形态判 PASS；改 `AiAssistant.vue` 渲染方式。
- **residual**：前端可继续文本插值，直到 S6。本项禁止改 `AiAssistant.vue` 渲染。

### B31

- **做**：当 `AI_REQUIRE_SIGNED_HEADERS=true` 时，有登录会话也必须验签；缺签名头返回 401。默认值仍为 `false`。
- **不做**：把仓库默认改成 `true`；改 Nginx / 部署配置。
- **residual**：生产打开开关见 B32（manual）。前端补齐签名头见 B33。

### B33

- **做**：`AI_REQUIRE_SIGNED_HEADERS=true` 时，已登录用户调用 `POST /api/chat` 与 `POST /api/problems/:id/answer/generate` 也必须带上与 `backend/src/security/ai-guard.js` 一致的六个头：`X-Client-Id`、`X-Client-Token`、`X-Ts`、`X-Nonce`、`X-Body-Sha256`、`X-Signature`。`X-Client-Id` 取 `VITE_AI_CLIENT_ID`（缺省 `web`），`X-Client-Token` 等于 `VITE_AI_CLIENT_SECRET`。Body 哈希是对**实际发出的 JSON 字符串**做 SHA-256 hex；签名基串为 `` `${ts}.${nonce}.${METHOD}.${path}.${bodyHash}` ``，HMAC-SHA256 hex，密钥为同一 secret；`path` 必须是 Express `req.path`（`/api/chat`、`/api/problems/<id>/answer/generate`），不能是 axios 去掉 `/api` 前缀后的相对路径。`getHeaders` 与 `AiAssistant.vue` 的 chat `fetch`：受保护路径上无论有没有登录 Bearer 都注入这六头；已有用户 Bearer 时保留，不得换成 `/api/auth/token` 换来的票。密钥缺失时明确失败，不要发空签名。Vitest 单测 `it()` 标题含用例 ID，锁住：已登录时两条路径都带齐六头；用同一密钥按上述基串重算能对上；哈希对的是发出去的那份 JSON。同步 `docs/test_cases.md`。
- **不做**：改 `AI_REQUIRE_SIGNED_HEADERS` 的代码默认值（仍为 `false`）；改 `backend/.env`、Nginx 或部署开关（B32）；改后端验签规则（B31）；改 `/api/auth/token` 换票协议或其 JWT claims（S1）；把客户端密钥挪到别的存储或做轮换。
- **residual**：浏览器包里仍能看到 `VITE_AI_CLIENT_SECRET`，本项不解决密钥可被提取。生产是否打开开关仍是 B32。`docs/security-ai-guard.md` 里「仅无会话才验签」等过时措辞属 S8，本项不改那份文档。

### B51

- **做**：存在 Redis 客户端时，分钟/小时限流用 Redis INCR+TTL；否则保持进程内 Map。单测注入 mock Redis。
- **不做**：真集群压测、改默认限流数字。
- **residual**：无 Redis 时文档已有「单进程有效」。

### B52

- **做**：存在 Redis 客户端时，client 并发计数走 Redis；否则保持进程内 Map。单测注入 mock。
- **不做**：真集群压测。
- **residual**：同 B51。

### C21

- **做**：chat 无 id 的 `LIKE` 召回后规则打分（标题命中 > 要点命中 > 同分类 boost；指定 `problemId` 置顶）。C1 预算器只按已排序列表从队尾丢条。
- **不做**：FTS5、向量、用主聊天模型打分或摘要。
- **residual**：FTS 见 C22。

### C22

- **做**：新增 FTS5 虚表，启动时从 `problems` 重建；查询走 FTS，失败则回退 `LIKE`。不删除旧列。
- **不做**：向量检索、删除 LIKE 回退。
- **residual**：混合 rerank 见 D3。

### C31

- **做**：`POST /api/chat` 接收 `messages[]`（`role` + `content`），只取最近 **N=6**（写死）；每条截断到 `AI_MAX_INPUT_CHARS`；当前 `problemId` 题面仍走固定槽；B1 三槽顺序不变；用户攻击句只出现在 user 槽。
- **不做**：滚动摘要、改前端是否回传历史（前端另条）。
- **residual**：无前端改动时后端契约仍可先落地；只回传最后一句时行为与现在一致。

### C41

- **做**：解析生成路径产出 JSON `{ summary, keyPoints, nextStep }`（`keyPoints` 为字符串数组）；校验失败返回 502，不把脏 HTML 写入 `answer`。
- **不做**：本项改前端渲染（见 C42）；继续要求模型吐整篇 HTML。
- **residual**：旧 `answer` HTML 如何展示由 C42 处理。

### C42

- **做**：前端按 `summary` / `keyPoints` / `nextStep` 渲染解析，不再对整篇模型 HTML 使用 `v-html`。
- **不做**：改生成协议字段名（已冻为上述三字段）。
- **residual**：题目页其它字段的 DOMPurify 保持不动。宜在 C41 之后做。

### C51

- **做**：`finalize` 若上游对象含 `usage.prompt_tokens` 与 `usage.completion_tokens` 则写入审计，`token_source=upstream`；否则沿用估算并标 `token_source=estimate`。mock 两条路径。
- **不做**：供应商账单对账报表、按用户月结。
- **residual**：网关不返回 usage 时保持估算。

### C61

- **做**：`backend/src/llm.js` 在 `role === 'chat'` 且 `OPENAI_CHAT_MODEL` 未设置或为空白时，回退到 `OPENAI_MODEL`，再回退到 `'gpt-4o-mini'`；同步更新 `backend/.env.example` 与 `backend/README.md` 中关于 `OPENAI_MODEL` 的说明；在 `docs/test_cases.md` 和 `backend/src/tests/model-layer.test.js` 补齐单测，断言未配置 `OPENAI_CHAT_MODEL` 但配置了 `OPENAI_MODEL` 时，`chat` 实际采用 `OPENAI_MODEL`。
- **不做**：移除 `OPENAI_CHAT_MODEL` 或 `OPENAI_GENERATION_MODEL`；修改前端任何代码；修改非模型配置。
- **residual**：显式配置 `OPENAI_CHAT_MODEL` 时其优先级仍高于 `OPENAI_MODEL`。

### D11

- **做**：仅同步 `answer/generate` 的 `invoke`：对 429/5xx 最多 2 次重试，jitter 序列固定以便单测。SSE chat **不重试**。
- **不做**：chat 流式重试、改上游超时默认值。
- **residual**：跨进程熔断见 B5 家族。

### D12

- **做**：进程内熔断（连续失败达到阈值后打开一段时间窗口），单测可驱动；不依赖 Redis。
- **不做**：跨 worker 共享熔断状态。
- **residual**：cluster 下每进程一份，文档写明。

### D21

- **做**：若配置了备用 Base URL，则在**发出第一个上游请求之前**主 URL 失败时改用备用；已经开始向客户端推 SSE `delta` 后不再切换。未配置备用时行为不变。
- **不做**：跨请求会话级 failover、对用户伪装成一条已中断的流续传。
- **residual**：无。

### D51

- **做**：新注册使用 `bcryptjs`；登录先按 bcrypt 校验，失败再回退旧 sha256；命中旧哈希则写回 bcrypt（懒迁移）。无批量 SQL 扫表。
- **不做**：argon2、离线翻写全表、强制失效已有会话。
- **residual**：从未再登录的存量用户仍为旧哈希，直到其下次登录。

### S1

- **做**：`POST /api/auth/token` 签发的 JWT 与登录用户票权限面隔离；该票不得通过管理面鉴权（`requireAdmin`）；claims 仅保留 AI 调用所需声明（如 `op=ai_access` 与 AI 路由权限名）。单测解码 payload 断言。
- **不做**：改用户登录签发路径；改 `AI_REQUIRE_SIGNED_HEADERS` 默认值；改 Nginx / 部署。
- **residual**：客户端凭证轮换与前端是否继续走换票另条。

### S2

- **做**：`ai-guard.js` 在非 `AI_GUARD_DEBUG` 路径下，去掉模块加载标记、SQL 审计成功、换票验签失败等常开 `console.log`；需要时仅走已有 debug 开关。单测：默认环境下上述前缀/文案不出现在 stub 的 `console.log`/`info`。
- **不做**：改审计落库逻辑；扩展新的日志平台。
- **residual**：A6 已覆盖 `[ai-guard-debug]` 前缀通道，本项只收常开噪音。

### S3

- **做**：`AiAssistant.vue` 调用 `POST /api/chat` 时附带 `messages[]`（`role` + `content`），只回传最近 **N=6**（与 C31 一致）；每条内容按前端已有输入上限截断；仍发送当前 `message` 与 `context`。
- **不做**：改后端裁剪规则（属 C31）；改气泡渲染形态（见 S6）；滚动摘要。
- **residual**：后端未识别 `messages` 时行为与现在一致；宜在 C31 之后或并行，以前端契约单测/请求快照锁字段。

### S6

- **做**：`AiAssistant.vue` 助手气泡把**已累积全文**当 Markdown 解析为 HTML，再经 DOMPurify 渲染；每个 SSE `delta` 对完整缓冲区重解析，不要按单 chunk 解析。用户气泡仍用文本插值。单测/组件测锁：`**x**` 出加粗；围栏代码块出 `pre`/`code`；含 `<script>` 或 `javascript:` 的输入消毒后不进 DOM。可对齐 `E2E-MAIN-04`。
- **不做**：改 B22 的 Prompt；改题目解析页；把模型原文当 HTML 直接 `v-html`；用户消息走 Markdown。
- **residual**：LaTeX / mermaid 不做。B22 可先合入（其间前端仍纯文本）。

### S7

- **做**：`frontend/src/utils/ai-auth.ts` 的 `fetchAiSessionToken`：实际 `fetch` 的 URL path 与 HMAC 签名基串中的 path 均为 `/api/auth/token`（与后端 `POST /api/auth/token` 的 Express `req.path` 一致）。`getApiBase()` 在 `VITE_API_BASE_URL` 未设置时回退与 axios 相同（`/api`），避免拼出 `/auth/token`。Vitest：`it()` 标题含用例 ID，锁住发出的请求 URL 含 `/api/auth/token`，且签名基串内 path 同为该值。
- **不做**：改换票 JWT claims / 权限面（S1）；改 AI 路由六头注入（B33）；改后端换票验签算法或路由挂载点。
- **residual**：机调票权限隔离仍见 S1；登录态/受保护路径 HMAC 六头仍见 B33。

### S8

- **做**：只改 `docs/security-ai-guard.md`，与当前代码对齐：①写明验签由 `AI_REQUIRE_SIGNED_HEADERS` 控制，代码默认 `false`；为 `true` 时有登录会话也验签（对齐 B31），不再写「仅无会话机调才验签」。②「默认拒绝 / 双重验证」等表述限定为开关打开后的行为，避免暗示默认已强制签名。③前端环境变量名改为与代码一致的 `VITE_AI_CLIENT_SECRET`（去掉错误的 `VITE_AI_CLIENT_TOKEN`）。④清单中限流/并发在有 Redis 时已落地（B51/B52）改为已完成或注明；配额仍进程内/SQL 的部分保留未完成。⑤§5.3 如实写现状：当前 `buildAiAuthHeaders` 以换票 JWT 为主，受保护路径 HMAC 六头注入见 B33，不要写成已全面注入。
- **不做**：改任何代码或默认值；打开生产签名开关（B32）；改 B33/S1/S2 的实现范围。
- **residual**：WAF、自动封禁、成本告警、审计报表等未勾选项仍属未来项，本项不拆 auto。公开文档不写利用步骤。

### S9

- **做**：`backend/src/security/ai-guard.js` 写入审计的 `userIdentifier`：当 `req.user` 存在且有稳定主键（如 `id`）时，取该主键的字符串形式；此时**忽略**请求头 `x-user-id`，不得被客户端覆盖。无登录会话时：若 `x-user-id` 非空则用其（可按现有输入上限截断），否则保持现有 IP 哈希短前缀回退。单测 `it()` 标题含用例 ID：登录态审计/上下文中的 identifier 等于用户主键；同请求带伪造 `x-user-id` 仍不得覆盖；匿名路径行为与现网回退一致。可同步 `docs/test_cases.md`。
- **不做**：按用户维度扣减日配额；改审计表列名或 NDJSON 字段名；回填历史审计行；改签名/换票/限流。
- **residual**：匿名调用仍可能只有 IP 哈希；配额计数仍是全局 + `ai_clients` / 进程内，见 S11 文档对齐。用户级配额若要做须另开条目（含 schema）。

### S10

- **做**：`POST /api/problems/:id/answer/generate` 在 `cached_answer` 早退（未触达上游）时：若库内 `answer` 能被现有结构化解析（与 C41 同构的 `parseGeneratedAnswerJson` 或等价）解析为三字段，则响应 `data` 同时返回 `summary`、`keyPoints`、`nextStep`、`answer`、`cached: true`（与未缓存成功路径顶层字段对齐）；解析失败则保持现状，只返回 `answer` + `cached: true`（旧 HTML）。不调模型。单测：结构化 JSON 缓存命中含三字段且 `cached===true`；旧 HTML 缓存命中无三字段、模型调用次数为 0。
- **不做**：改 `force` 重生成路径；批量改写库内旧 HTML；改前端 `normalizeStructuredAnswer` 优先级；改配额 `upstreamReached: false` 语义（A7）。
- **residual**：存量整篇 HTML 缓存仍无顶层三字段，前端继续走 legacy 纯文本。近似/语义缓存见 D4。

### S11

- **做**：只改 `docs/security-ai-guard.md`（及锁文档的只读单测，风格对齐 S8）：①§4.5 / §7 删除或改写「角色级 / 用户级配额」「`users` 与 `roles` 表实时下发（User > Role > Global Env）」等与代码不符的表述；如实写现状——限额来自全局 env 与 `ai_clients`（及进程内计数 / 有 db 时按审计汇总），**没有**按登录用户或角色行覆盖 Token 上限。②文末清单「多租户/多角色隔离策略（用户级配额、角色继承）」不得再标为已完成配额能力；改为未完成，或改成只描述已有的角色**权限**继承并与配额脱钩。③配额迁 Redis / 完全态、WAF、自动封禁、成本告警、审计报表仍保持未完成。公开文档不写利用步骤。
- **不做**：改 `ai-guard.js` 或任何运行时代码；实现用户/角色配额（另条）；打开或改签名默认值。
- **residual**：真要做用户/角色日限额需 schema 与产品口径，不塞进本文档对齐项。

### S12

- **做**：`backend/src/security/ai-guard.js` 在**无 Redis** 且强制验签走 middleware 内存 `nonces` Map 时，写入的 nonce 必须在 `nonceTtlMs` 后淘汰（对齐同文件 `exchangeToken` 路径对 `nonceCache` 的 `setTimeout` 删除，或等价按时间戳惰性清理）；过期后同一 nonce 可再次使用。单测 `it()` 标题含用例 ID：注入假时钟/`nonceTtlMs` 后，TTL 内重放仍 401/`replay_blocked`；TTL 外不再因旧条目误杀。有 Redis 时仍只走现有 `SET NX PX`，本项不改。
- **不做**：改 `AI_REQUIRE_SIGNED_HEADERS` 默认值；改 Redis nonce 键格式；引入真 Redis 集成测；扩大为通用 LRU 框架。
- **residual**：无 Redis 时防重放仍是单进程有效；日切 `refreshDailyStateIfNeeded` 清空可保留作兜底。公开表不写重放利用步骤。

### S13

- **做**：存在 Redis 客户端时，`checkAndConsumeQuota` / `adjustQuotaTokens` 里进程内日配额计数（`usage.globalRequests` / `usage.globalTokens` / `usage.clients`）改为 Redis 键：按 UTC 日（与现 `nowDayKey` 一致）切分并设 TTL 覆盖到次日；预扣、失败/abort 回补、成功按 delta 调整的语义与现内存路径一致。无 Redis 时保持现有 Map。有 `dbPool` 时对 `ai_clients` 限额与 `ai_audit_logs` 按日汇总的校验**保留**。单测注入 mock Redis（风格对齐 B51/B52）。可同步 `docs/security-ai-guard.md` 清单：将「有 Redis 时日配额计数」标为已完成（类 B51），「用户/角色配额」仍未完成。
- **不做**：改默认限额数字；实现月配额；实现用户/角色配额；要求生产必须配置 Redis；真集群压测或改 PM2/Nginx。
- **residual**：无 Redis 时文档「单进程有效」仍成立；生产是否配 Redis 属运维，不改代码默认连库行为。

### S14

- **做**：只改 `docs/security-ai-guard.md`（及锁文档的只读单测，风格对齐 S8/S11）：①凡「日/月配额」等暗示**月**配额已计数或已有月限额 env 的措辞，改为与代码一致——仅有按 `nowDayKey` 的**日**配额（全局 env + `ai_clients` / 审计汇总）；不得写月限额已落地。②文末「配额迁移到 Redis / 配额完全态」若仍含「日/月」字样，改为「日配额」；在 S13 合入前该项可继续标未完成。公开文档不写利用步骤。
- **不做**：改 `ai-guard.js` 或任何运行时代码；实现月配额或用户/角色配额；打开签名默认值；抢做 S13 的 Redis 配额实现。
- **residual**：真要做月限额或用户级配额需另开条目（含产品口径与 schema）。S13 负责 Redis 日计数代码切片。

### S15

- **做**：`backend/src/security/ai-guard.js` 在强制验签路径上，无效 `x-client-token` 的失败计数按 **`clientId`** 聚合（不得把每次请求可变的 `signature` 并入分桶键）；同一 `clientId` 累计达到现有阈值（代码现为 6，单测可注入）后返回 HTTP **403**，审计 `reason === 'client_token_bruteforce'`。单测 `it()` 标题含用例 ID：连续多次失败且每次签名头不同，仍应累计并在阈值触发 403；未达阈值仍为 401 / `invalid_client_token`。
- **不做**：实现文末清单「自动封禁与冷却」完全态（拉黑名单、跨进程共享、改默认阈值数字）；改 HMAC 算法或六头集合；打开 `AI_REQUIRE_SIGNED_HEADERS` 默认值。
- **residual**：无 Redis 时计数仍单进程；日切 `refreshDailyStateIfNeeded` 清空 `riskEvents` 可保留。完整封禁/冷却另条。

### S16

- **做**：新增可选 env `AI_METRICS_TOKEN`：当其非空时，`GET /api/metrics` 必须携带与之匹配的令牌（`Authorization: Bearer <token>` 或等价约定头），否则 HTTP **401** 且不返回指标正文；未设置或空字符串时行为与现网一致（可匿名拉取，既有 `MON-01` 仍过）。单测锁「未配置可匿名 / 已配置缺令牌 401 / 令牌正确 200 且含 `ai_guard_requests_total`」。可同步 `backend/.env.example`、部署文档 §3 与 `docs/security-ai-guard.md` 一句现状（满足 E17 三方一致）。
- **不做**：把未配置时的默认改成强制鉴权；改指标字段名或语义；要求生产必须配置该变量（运维自行决定）；引入真 Prometheus 集群。
- **residual**：生产是否设置令牌、网络层隔离属运维，不改代码默认开放行为。

### S17

- **做**：`ai-guard.js` 在**无 Redis** 走 `takeFixedWindow` 的三条内存限流 Map（`routeClientMinute` / `routeClientHour` / `routeIpMinute`）上，已过期窗口键必须被淘汰（访问时删除重建，并惰性扫掉其它 `now >= resetAt` 的条目，或在 `resetAt` 用 `setTimeout` 删除该键，二选一即可）。单测 `it()` 标题含用例 ID：注入假时钟后，过期键不再留在 Map 内（即使不再 take 同一 key）。有 Redis 时仍只走现有 `INCR`+TTL，本项不改。
- **不做**：改默认限流数字；改 Redis 键格式；引入真 Redis 集成测；扩大为通用 LRU 框架。
- **residual**：无 Redis 时限流仍单进程有效。公开表不写刷量步骤。

### S18

- **做**：每次经过 AI Guard 的调用在 `ai_audit_logs` 留下可排行的一行。`chat` 失败的 `reason` 拆开，至少区分 `sse_idle_timeout`、`client_abort`、`upstream_http`、`circuit_open`；对不上的才用 `server_error`。`upstream_http` 必须同时写入上游 HTTP 状态码。表增加可空列 `upstream_status`、`upstream_reached`、`token_source`，`appendAudit` 写入；已有库用 `ADD COLUMN` 补齐，不回填旧行。成功路径仍使用 `stream_done`、`generated_answer`、`cached_answer`。单测锁上述 reason 与三列（NDJSON 与 SQL 一致）。
- **不做**：不算拒绝率或失败率；不做报表、看板或 Grafana；不改周扫描；不自动改 backlog 优先级；不把 `/api/metrics` 当作排行来源；不把熔断改成跨进程共享；不改已有拒绝类 `reason` 的名字。
- **residual**：上线前的旧行没有新列。放行路径的 `status_code` 仍可能是 `ok` / `error`，排行以 `reason` 为准。按 `reason` 改优先级的定时任务见 **F2**（须审计攒满窗口后再开）；该任务必须自己读审计日志，决定这一天要不要动，而不是看见最高失败就改数字。

### F1

已由人/机拆为 F11–F14。周扫描不得把本父项改回 `todo`，不得把 F14 改成 `auto`，不得把未写「做 / 不做 / residual」的子项标成 `auto`。总约束仍有效：只写 `process-backlog` 的 assist/待决，禁止直接 `auto`；不替代 `process-decide` 计数阈值；不改业务 `docs/backlog.md` 队列表。

### F11

- **做**：在 `scripts/automation/` 新增可单测的解析纯函数（可与 CLI 同文件导出）：输入样例 `automation-runs.ndjson` 文本与近日 `*cron*.log` 片段；按 `reason` 聚类；产出提案对象列表，每项含 `reason`、一句话现象（可附截断摘录）、`level` 仅为 `assist` 或 `pending`、推荐动作一句。忽略 `ok` / `empty_queue` / `already_running` / `dry_run` / `cancelled`。摘录须有硬上限，并跳过疑似密钥/连接串行（变量名含 `PASSWORD`/`SECRET`/`TOKEN`/`API_KEY` 或 URL 含用户口令形态则整行丢弃）。单测 `it()` 标题含用例 ID：夹具下提案 `level` 从不含 `auto`；同 reason 聚类稳定；超长日志被截断；含伪密钥行时摘录不含该行。
- **不做**：写入任何 markdown；改 `process-decide.js` 阈值或状态文件；读 `ai_audit_logs`（属 F2）；发邮件；改 `daily-fix.sh` 选单。
- **residual**：落盘见 F12；可执行入口见 F13；本机挂载见 F14。

### F12

- **做**：消费 F11 提案，只改 `docs/process-backlog.md`：追加 `assist`+`todo` 行（来源列写 `reason`，任务列含现象与推荐）或待决行。已有同 `reason` 的 `todo` 则跳过追加，**不**降低其优先级（降优先级仍属 `process-decide`）。单次写入后新增行不得出现 `| auto |`。可写修订记录一行说明来源为日志分析。单测锁：样例 md → 有写入 / 已存在则跳过 / 待决 路径；差分可审；全文扫描不得因本函数新增 `auto` 分级。
- **不做**：改业务 `docs/backlog.md`；替代、删除或绕过 `process-decide` 的「满 3 次才动」；把未冻项标成 `auto`；改 `daily-fix.sh` / `weekly-scan.sh`。
- **residual**：process 项冻成可日修 `auto` 仍走拆条或人改分级。邮件是否附分析摘要另条。

### F13

- **做**：提供可执行入口（CLI，及可选 `process-log-analyze-cron.sh` 风格壳）：默认读 `logs/automation-runs.ndjson` 与近日 `logs/*cron*.log`，串联 F11+F12；支持 `--dry-run`（只打印提案、不改 md）。可对独立 kind 调用 `automation_record`，不得冒充 `daily-fix` / `weekly-scan` 计次。单测：`--dry-run` 后 process-backlog 原文不变；非 dry-run 可对临时目录断言只碰 process-backlog（不碰业务 backlog）。
- **不做**：改 `daily-fix.sh` 选单逻辑或强制插入日修主路径；在脚本内注册系统 crontab / Windows 任务；读业务审计；发邮件正文（通知另条）。
- **residual**：本机挂载见 F141（文档示例）/ F142（manual 真挂载）；父项 F14。

### F14

已由人/机拆为 F141 / F142。周扫描不得把本父项改回 `todo`，不得把 F142 改成 `auto`，不得把未写「做 / 不做 / residual」的子项标成 `auto`。总约束仍有效：不把「每次日修必跑分析」写进仓库代码默认；与 `process-decide-cron` 并存；不改 `process-decide` 阈值；不把 SMTP/仓库凭据写入本项文档或脚本；自动 `git stash` 脏工作区不在范围。

### F141

- **做**：在 `docs/automation-harness.md`（必要时一句交叉引用部署/运维文档）补**可选**路径级示例：如何用本机 cron 或 Windows 任务计划低频调用已有 `scripts/automation/process-log-analyze-cron.sh`（或等价 F13 CLI），建议槽位在日修之后或独立错开，并写明与 `process-decide-cron` 并存、互不替代。示例只给仓库相对路径与占位项目根，**不**含真实主机名、凭据、SMTP。只读单测锁：文档出现该壳（或 CLI）路径字面量；出现「可选」或等价「非日修默认必跑」表述；`daily-fix.sh` 源码 hash/正文不因本项被改成强制串联分析。可同步 `docs/test_cases.md` 只读用例 ID。
- **不做**：在本机执行 `crontab`/`schtasks` 或写 `/etc/cron.*`（属 **F142**）；改 `daily-fix.sh` / `weekly-scan.sh` 选单或默认串联分析；改 `process-log-analyze.js` / F11–F13 行为；改 `process-decide` 阈值或状态机；把 SMTP/仓库凭据写入文档；抢做 **F24**（F23 挂载）。
- **residual**：本机是否真挂载见 **F142**（manual）。邮件是否附分析摘要另条。真要改日修主路径串联须另开条目并冻契约。

### F142

- **做**：在已跑日修的本机用 crontab 或 Windows 任务计划低频注册 F13 入口（`process-log-analyze-cron.sh` 或等价 CLI），建议日修之后或独立槽位，与 `process-decide-cron` 并存。代码与仓库默认保持「不强制跑分析」。
- **不做**：改仓库代码默认值或把分析强制写入 `daily-fix.sh`；把 SMTP 或仓库凭据写入本项；自动 `git stash` 脏工作区；改 `process-decide` 阈值；代做 **F141** 文档示例；代做 **F24**。
- **residual**：邮件正文是否附分析摘要另条。真要改日修主路径串联须另开条目并冻契约。未做 **F141** 时仍可凭 F13 壳路径手工挂载。

### F2

已由人/机拆为 F21–F24。周扫描不得把本父项改回 `todo`，不得把 F24 改成 `auto`，不得把未写「做 / 不做 / residual」的子项标成 `auto`。总约束仍有效：对齐 S18 residual——须自检窗口样本足够且相对上次有意义变化才动；只改业务 `docs/backlog.md` 的优先级数字或追加 `assist`，禁止盲改数字、禁止直接标 `auto`；与 F1（流水线日志）数据源分离。

### F21

- **做**：在 `scripts/automation/` 新增可单测纯函数（可与 CLI 同文件导出）：输入样例 `ai_audit_logs` 行集（及可选 NDJSON 审计片段）与可选「上次排行快照」；按 `reason` 聚类排行；产出提案对象列表，每项含 `reason`、窗口内计数/占比、一句话现象（可附截断摘录）、`level` 仅为 `assist`、推荐动作（调某已有 backlog 项优先级 **或** 开 assist 草案一句）。成功类 reason（至少 `stream_done` / `generated_answer` / `cached_answer`）可作分母，不得单独成「失败飙升」提案。自检门：窗口总样本不足、或相对上次无意义变化（同 top reason 且计数/占比波动低于写死阈值）→ **空列表**，禁止「看见最高失败就提案」。摘录须有硬上限，并跳过疑似密钥/连接串行（变量名含 `PASSWORD`/`SECRET`/`TOKEN`/`API_KEY` 或 URL 含用户口令形态则整行丢弃）。单测 `it()` 标题含用例 ID：样本不足→空提案；无意义变化→空提案；足够且有变化→有提案且 `level` 从不含 `auto`；同夹具排行稳定；含伪密钥行时摘录不含该行。
- **不做**：写入任何 markdown；改 `docs/backlog.md` / `docs/process-backlog.md`；改 reason 名字或审计 schema；读流水线 `automation-runs.ndjson` / cron 日志当主源（属 F1）；做 Grafana/看板；把 `/api/metrics` 当唯一数据源；发邮件；改 `daily-fix.sh` 选单。
- **residual**：落盘见 F22；可执行入口见 F23；本机挂载见 F24。旧审计行缺 S18 新列可忽略该列，排行仍以 `reason` 为准。

### F22

- **做**：消费 F21 提案，只改业务 `docs/backlog.md`：①若队列表已有可关联的 `todo` 行，则**仅**调整其优先级正整数（步长有硬上限，不得一次跨多档乱跳）；②若无关联项，则追加 `assist`+`todo` 草案行（来源列可写 `audit` 或 `reason`，任务列含现象与推荐）。已有同 `reason`/同主题的 `todo` 则跳过追加，**不**把分级改成 `auto`，**不**改 `done`/`split` 行。单次写入后新增行不得出现 `| auto |`。无提案或自检未过时 backlog 原文不变。可写修订记录一行说明来源为业务审计排行。单测锁：样例 md → 调优先级 / 追加 assist / 已存在则跳过 / 无提案则原文不变；差分可审；全文扫描不得因本函数新增 `auto` 分级。
- **不做**：改 `docs/process-backlog.md`；替代或绕过 `process-decide`；读流水线日志当主源；改审计 schema / reason 名；把未冻项标成 `auto`；改 `daily-fix.sh` / `weekly-scan.sh`；在本函数内 `git commit`/`push`。
- **residual**：assist 冻成可日修 `auto` 仍走拆条或人改分级。日修/自动化壳是否 commit 由调用方决定，本项只负责 md 差分。

### F23

- **做**：提供可执行入口（CLI，及可选 `audit-reason-rank-cron.sh` 风格壳）：默认读业务审计（可配置 SQLite/`ai_audit_logs` 导出夹具与可选 NDJSON 审计路径），串联 F21+F22；支持 `--dry-run`（只打印提案、不改 md）。可对独立 kind 调用 `automation_record`，不得冒充 `daily-fix` / `weekly-scan` / F13 分析 kind 计次。与 F13、`process-decide` 并存。单测：`--dry-run` 后 backlog 原文不变；非 dry-run 可对临时目录断言只碰业务 backlog（不碰 process-backlog）；样本不足路径不改 md。
- **不做**：改 `daily-fix.sh` 选单逻辑或强制插入日修主路径；在脚本内注册系统 crontab / Windows 任务；读流水线 NDJSON/cron 当主数据源（属 F1/F13）；发邮件正文（通知另条）；改审计 schema。
- **residual**：本机挂载见 F241（文档示例）/ F242（manual 真挂载）；父项 F24。

### F24

已由人/机拆为 F241 / F242。周扫描不得把本父项改回 `todo`，不得把 F242 改成 `auto`，不得把未写「做 / 不做 / residual」的子项标成 `auto`。总约束仍有效：不把「每次日修必跑审计排行」写进仓库代码默认；与 F13 / `process-decide-cron` 并存；不改 `process-decide` 阈值或 F21 自检阈值；不把 SMTP/仓库凭据写入本项文档或脚本；自动 `git stash` 脏工作区不在范围。

### F241

- **做**：在 `docs/automation-harness.md`（必要时一句交叉引用部署/运维文档）补**可选**路径级示例：如何用本机 cron 或 Windows 任务计划低频调用已有 F23 入口（`scripts/automation/audit-reason-rank-cron.sh` 或等价 CLI），建议槽位与 F13 分析、`process-decide-cron` 及日修错开，并写明与它们并存、互不替代。示例只给仓库相对路径与占位项目根，**不**含真实主机名、凭据、SMTP。只读单测锁：文档出现该壳（或 CLI）路径字面量；出现「可选」或等价「非日修默认必跑」表述；`daily-fix.sh` 源码 hash/正文不因本项被改成强制串联排行。可同步 `docs/test_cases.md` 只读用例 ID。
- **不做**：在本机执行 `crontab`/`schtasks` 或写 `/etc/cron.*`（属 **F242**）；改 `daily-fix.sh` / `weekly-scan.sh` 选单或默认串联排行；改 F21–F23 行为或 F21 自检阈值；改 `process-decide` 阈值或状态机；把 SMTP/仓库凭据写入文档；代做 **F141**（F13 文档示例）；在本机真挂载（属 **F242**）。
- **residual**：本机是否真挂载见 **F242**（manual）。邮件是否附排行摘要另条。真要改日修主路径串联须另开条目并冻契约。

### F242

已由人/机拆为 F2421 / F2422。周扫描不得把本父项改回 `todo`，不得把 F2422 改成 `auto`，不得把未写「做 / 不做 / residual」的子项标成 `auto`。原契约仍为总约束：在已跑日修的本机低频注册 F23 入口，与 F13 分析、`process-decide-cron` 及日修错开槽位并存；代码与仓库默认保持「不强制跑审计排行」；不改仓库代码默认值或把排行强制写入 `daily-fix.sh`；不把 SMTP 或仓库凭据写入；不自动 `git stash` 脏工作区；不改 `process-decide` 阈值或 F21 自检阈值；不代做 **F241**；不动 F13/F142 既有挂载。拆分理由：F23 壳只改 md 不提交，挂载后业务 backlog 变脏会让次日日修以 `dirty_worktree` 拒跑（F142 同因补了 `process-log-analyze-mount.sh`），故先把可单测的包装落仓库，再由人注册定时任务。

### F2421

- **做**：新增 `scripts/automation/audit-reason-rank-mount.sh`，结构对齐 `process-log-analyze-mount.sh`：补 PATH/nvm、定位项目根；运行前若 `docs/backlog.md` 已有未提交改动则打印原因并以非零退出、不调 F23（不得把人手改动混进提交）；否则调 `scripts/automation/audit-reason-rank-cron.sh`；之后 `docs/backlog.md` 无差分则退出 0；有差分则只 `git add docs/backlog.md` 并以 Conventional Commits 中文说明提交到当前本地分支（不 push），提交被钩子取消时还原该文件并以非零退出。脚本头注释写明：与 F13 挂载、`process-decide-cron`、日修并存互不替代；不注册系统定时任务。单测（临时 git 仓 + 桩 F23 壳）`it()` 标题含用例 ID：桩不改 md → 无新提交、退出 0；桩改 md → 恰一条新提交且只含 `docs/backlog.md`，不碰 `docs/process-backlog.md`；运行前 backlog 已脏 → 桩未被调用、无新提交、非零退出；提交钩子失败 → 工作区还原且非零退出；只读断言脚本正文不含 `crontab`/`schtasks`/`git push`/`git stash`，且 `daily-fix.sh` 未引用该脚本。可同步 `docs/test_cases.md` 或 `docs/ops-test-cases.md` 用例 ID。
- **不做**：在本机执行 `crontab`/`schtasks` 或写 `/etc/cron.*`（属 **F2422**）；改 `audit-reason-rank-cron.sh` / `audit-reason-cli.js` / F21–F23 行为或 F21 自检阈值；改 `daily-fix.sh` / `weekly-scan.sh` 选单或默认串联排行；改 `process-log-analyze-mount.sh` 或 F142 挂载；`git push`、`git stash`；把 SMTP/仓库凭据写入脚本；改 `docs/automation-harness.md` 挂载现状（随 **F2422** 实挂后改）。
- **residual**：真注册定时任务见 **F2422**。两份 mount 脚本是否抽公共函数另条（本项允许重复，不得顺手改 F142 脚本）。提交随下一条日修 PR 进 origin 的路径沿用 F142 / OPS-03，不在本项改变。

### F2422

- **做**：在已跑日修的本机用 WSL crontab（或 Windows 任务计划）低频注册 `scripts/automation/audit-reason-rank-mount.sh`，槽位与日修、F13 分析挂载（周日 21:37）、`process-decide-cron` 错开，与它们并存；手工跑一次确认无提案时工作区干净、有提案时只产生一条本地提交。实挂后把 `docs/automation-harness.md` §6.2 及挂载现状表中「本机是否真挂载属 F242」改写为已挂的槽位与脚本路径（只写相对路径与时间，不写主机名/凭据）。代码与仓库默认保持「不强制跑审计排行」。
- **不做**：改仓库代码默认值或把排行强制写入 `daily-fix.sh`；改 F2421 脚本行为（发现问题回退为 F2421 修复或另条）；把 SMTP 或仓库凭据写入；自动 `git stash` 脏工作区；改 `process-decide` 阈值或 F21 自检阈值；动 F13/F142 既有挂载槽位；代做 **F241**。
- **residual**：邮件正文是否附排行摘要另条。真要改日修主路径串联须另开条目并冻契约。其他机器未挂载时仍可手工执行 mount 脚本或 F23 壳。前置依赖 **F2421** 合入；未合入时不得退回直接挂 `audit-reason-rank-cron.sh`（会脏树挡日修）。

### S19

- **做**：`ai-guard.js` 的 `finalize`（allow）与 `reject` 调用 `appendAudit` 时，带上 middleware 已写入 `req.aiGuard` 的 `actionName`、`pageTitle`、`userAgent`，以及 `pagePath`（`x-page-path` 非空用其，否则回退 `req.path`）。SQL `page_path` 绑定优先 `payload.pagePath`，缺省再回退 `payload.path`；NDJSON 同步含上述字段。`corsOptions.allowedHeaders` 补齐 `X-Page-Path`、`X-Page-Title`、`X-User-Id`（大小写与现有六头风格一致）。单测 `it()` 标题含用例 ID：allow 路径 `actionName`/`userAgent` 非空；带 `x-page-path` 时审计 `pagePath`/`page_path` 等于该头；CORS 名单含上述三头；既有 S9 identifier 用例不破。
- **不做**：改表 schema 或列名；强制前端必发 `x-page-*`；把这些头当鉴权凭据；改 S9 登录态忽略伪造 `x-user-id` 的规则；改 reason 名。
- **residual**：前端未发 `x-page-path` 时 `page_path` 仍为 API `req.path`。是否在助教/解析请求里主动附带页头另条。

### S20

- **做**：`frontend/src/utils/assistant-markdown.ts` 的 `DOMPurify.sanitize` 使用与 `answer-rich-text.ts` 相同的 `ALLOWED_TAGS` / `ALLOWED_ATTR`（可抽共享常量，或在助教侧复制同表并加注释对齐）。单测锁：含 `script` / `javascript:` 的输入消毒后不进 DOM；`img` / `iframe` 不保留；现有加粗与围栏代码块用例仍过。可对齐 `E2E-MAIN-04`。
- **不做**：改 B22 Prompt；改题目解析页 `ProblemItem` / `answer-rich-text` 既有调用方行为（除非仅抽共享常量且语义不变）；做 LaTeX / mermaid。
- **residual**：默认 DOMPurify 已剥事件属性；本项收紧标签面。结构化三字段入库侧尖括号文本仍靠前端展示消毒。

### S21

- **做**：`getMetrics()` 导出 `finalize` 已累计的 `latencyBuckets` 四档（`<1s` / `<3s` / `<10s` / `≥10s`）为 Prometheus 文本计数器（约定名如 `ai_guard_latency_bucket{le="1"}` 等四条，或等价固定标签；单测锁关键字与四档数字）。既有 `ai_guard_requests_total` 等计数器名与 `MON-01` / `UT-METRICS-*` 不破。
- **不做**：接真 Prometheus 集群；改现有请求/Token/拒绝计数器语义；要求生产必须刮取该指标（运维自决）。
- **residual**：进程内累计，多 worker 不聚合。直方图精确分位另条。

### S26

- **做**：在后端检索链路中新增本地规则 rerank 层：统一汇总 FTS 与 LIKE 候选后按固定规则打分并排序，再按 `topK` 截断输出给 prompt；规则与分值常量写死并有单测锁定；FTS 异常时 LIKE 回退仍保留。
- **不做**：接入向量索引、外部重排服务、在线学习权重、模型打分 rerank；修改 `C1` 预算器职责边界。
- **residual**：召回质量阈值与向量混排仍在 D3 父项后续子项处理，本项只冻结「本地规则 rerank + topK」契约。

### S27

- **做**：为 `answer/generate` 增加“非个性化近似缓存”最小契约：仅在请求不含用户个性化字段时允许命中；缓存键只使用题目与结构化输入归一化结果；命中与失效路径均写审计 reason 并有单测覆盖。
- **不做**：跨用户个性化答案复用、跨模型/跨版本混用缓存、引入 Redis/向量库等运维依赖；改生产默认开关策略。
- **residual**：缓存 TTL、容量与生产开关仍保留在 D4 后续子项/运维壳，避免在本项引入环境迁移。

### S22

- **做**：`frontend/src/utils/request.ts` 的响应错误拦截在 HTTP **401** 时清除 `localStorage` 的 `token` 与 `user_profile`、清空 GET 内存缓存，并导航到 `/login`。实现须避免与 `stores/user.ts` 静态循环依赖（`user.ts` 已 import `request`），用动态 import。当前路径已是 `/login` 或 `/register` 时不得再跳一次。单测 `it()` 标题含用例 ID：401 清掉 token 并触发去登录的导航；**403** 与无响应的网络错误不清 token、不导航。另锁一条回归：无 token 时路由守卫把 `/settings` 送到 `login`（现有 `router.beforeEach` 已有分支，测试防止被拿掉）。同步 `docs/test_cases.md`。
- **不做**：把 HTTP 200 且 `code !== 0` 的业务错误一律登出；改登录成功后的落点（仍是 `/settings`）；改后端 401 文案或鉴权规则；改 `fetchProfile` 在非 401 失败时也会 `logout` 的现有行为。
- **residual**：本地仍有 token、且接口没有返回 401 时，守卫继续放行。过期 JWT 要等一次 401 才离页。

### S23

- **做**：`LoginView.vue` 与 `RegisterView.vue` 的凭据区改为 `<form @submit.prevent>`，提交按钮 `type="submit"`，沿用现有 `handleLogin` / `handleRegister`。用户名、密码、确认密码保持原生可 Tab 的 input（不得设 `tabindex="-1"`），并保留可见焦点环。在密码框按 Enter 必须触发表单提交。组件测试：对 form 派发 `submit` 会调用对应 store 方法；密码框 `keydown` Enter 会提交。同步 `docs/test_cases.md`。
- **不做**：改助教 `Ctrl+Enter`；给题目列表、设置开关、底栏重做整套键盘方案；改登录/注册的接口与校验文案。
- **residual**：设置页、题目 Tab、列表项的方向键与快捷键另条。

### S25

- **做**：`POST /api/problems/:id/answer/generate` 在上游已返回正文、但 `parseGeneratedAnswerJson` 失败时，**同一次请求**内再 `invoke` 上游最多 1 次（与 D11 的 429/5xx 重试正交，不增加 D11 次数）。第二次解析成功则走现有入库与 `code: 0` 成功响应；两次都失败仍 `502`、`reason` 仍为 `invalid_structured_answer`、不入库。单测 mock：第一次 content 非合法三字段 JSON、第二次合法 → HTTP 200 且只入库一次；两次都非法 → 502 且不入库。同步 `docs/test_cases.md`。
- **不做**：放宽 C41 的三字段 schema；对 chat SSE 做同样重试；无限重试；把网关/进程外的 502 当成已修。
- **residual**：两次都是坏 JSON 时客户端仍看到 502，需要再请求。上游连接层的冷启动失败若不是「有正文但解析失败」，不在本项。

### E1

已由人拆为 E11–E17。周扫描不得把本父项改回 `todo`，不得改 E15/E16 的分级（人已将 E16 设为 `auto`），不得把 OSV 接进 `qa.yml` 或让扫描器改本队列。

- **依赖漏洞**：每月 OSV-Scanner 出报告，任意等级都记录，不阻断合并。已落地，见 `docs/dependency-vulnerability-scanning.md`。严重与高危仍按后续 milestone 排期。不另开实现项。
- **口令与密钥**：E13。单独检查，不并进漏洞扫描。
- **质量**：现有测试失败与后端 ESLint error 为 0 的门禁保持。覆盖率**硬口径**为**行覆盖率（Lines）**；同次采集可报告 Branch/Stmts/Funcs（不拦截）。采集见 E14；历史 Lines 各 ≥60% 见 E15；本次新增行 ≥80% 见 E16。Branch 棘轮暂不做。
- **文档**：E17，只锁 `docs/deployment-and-operations.md` §3。
- **提交说明**：E11 为本地钩子与日修沙盒，E12 为 PR。对齐 `docs/git-commit-convention.md`。

### E11

- **做**：抽出可单独喂消息文件的校验脚本，`.githooks/commit-msg` 与 `scripts/automation/lib/git-sandbox.sh` 都调用它。header 仍为 Conventional Commits。`fix` 仍要「问题现象」「根因分析」「解决方案」。`feat` 在「背景」「设计」之外再要「变更内容」「测试与兼容性」（标题与公约 §4.2 一致）。`refactor` 要「动机」「变更内容」「验证」（公约 §4.3）。`docs` / `chore` / `test` / `perf` / `ci` 在 header 之外至少一行非空正文。`style` / `build` / `revert` 以及 Merge / Revert / Initial commit / Release / Version 仍只查 header 或直接放行。用样例消息做断言：缺段失败、齐全通过、轻量 type 空正文失败、有一行正文通过。
- **不做**：改历史提交；加 PR/CI 检查（E12）；密钥扫描（E13）；把轻量 type 写成 feat 四段。
- **residual**：`COMMIT_MSG_GATE=off` 跳过保持。不重写 `.agents/skills/commit-message/SKILL.md` 全文。

### E12

- **做**：PR 的 CI 对本次提交调用 E11 的同一脚本，失败则该检查失败。豁免与钩子相同。断言锁住：入口是 E11 的脚本，不是第二份规则。
- **不做**：改 E11 的段落规则；在 pre-commit 再跑一遍提交说明。
- **residual**：E11 未合入时不得另写一套规则。Merge 提交保持豁免。

### E13

- **做**：`.githooks/pre-commit` 在 `qa-report.sh` 之前检查暂存 diff。命中则退出码非 0，输出 `文件:行`，并说明明文不要入库、改走环境变量。只认三类：① PEM 私钥块（`BEGIN` 与 `PRIVATE KEY`；整行 `#` 注释只点名这两个词、且没有 `-----BEGIN` 装甲头的，不算私钥块）；② 带用户名和密码的 URL（`://` … `:` … `@`）；③ 变量名含 `PASSWORD`、`SECRET`、`TOKEN`、`API_KEY`、`PRIVATE_KEY` 之一，且右侧是长度不少于 8 的引号字面量。放行：字面量是 `change_me`、以 `your_` 或 `example` 开头，以及路径属于 `*.example`、`docs/**`、`*.test.js`、`*.spec.ts`、`*.test.ts`、`package-lock.json`。用构造的 diff 文本做单测，命中与放行都要有断言。
- **不做**：并进 OSV 或 `vulnerability-report.yml`；扫描 git 历史；升级依赖；让 `qa.yml` 因漏洞失败；改写已入库的密钥。
- **residual**：混淆或编码后的秘密、已在历史中的密钥，本项不清除。

### E14

- **做**：`scripts/qa-report.sh` 采集覆盖率并写入 `docs/qa_report.md`。后端沿用 `npm run test:coverage`（`src/**`，排除 `src/tests/**`）。前端 Vitest 只统计 `frontend/src`，不含 e2e。同一次采集可写出 Lines / Branch / Stmts / Funcs；**可解析门槛与日后硬裁决只认 Lines**（两端各一个可解析的 Lines %）。比例高低都不得让门禁失败。采集命令本身跑不起来或无法解析 Lines 则失败。
- **不做**：因覆盖率比例拦截（E15/E16）；为凑比例改业务代码；把 E2E 算进覆盖率；对 Branch/Stmts/Funcs 做硬拦截。
- **residual**：历史 Lines ≥60% 与新增行 ≥80% 仍是 E15/E16，禁止周扫描提前改成 `auto`。Branch 先报告、再软 40%→硬 50% 棘轮**暂不做**（另项，禁止周扫描自开）。

### E15

分级保持 `assist`；`risk=high`（门禁自身）。禁止周扫描改成 `auto`。E14 已合入；E151 后前端 **Lines** 已 ≥60%（后端约 70%）。**由人确认报告数字后**把本项改为 `auto`+`high` 即可开闸。

- **做**：改为 `auto` 之后，沿用 E14 的 **Lines**；前端或后端历史 Lines 低于 60% 时 `qa-report.sh` 退出码非 0，本地钩子与 `qa.yml` 一起拦住。
- **不做**：把硬裁决改成按 Branch/Stmts/Funcs；用缩小 include 或删文件凑门槛；实现 E16 的 diff 门槛；在前端 Lines 未达 60% 时提前改 `auto`；开启 Branch 棘轮（另项暂不做）。
- **residual**：E151 已完成；E16 另项；报告多指标属 E14 展示，不改变本项硬口径。

### E151

- **做**：只在 `frontend` 增加/加固单测（Vitest，不含 E2E），使 `npm run test:coverage`（`frontend/src` 行覆盖率）**≥60%**；同步 `docs/test_cases.md` 登记用例 ID 与 `it()` 标题。达标后 `docs/qa_report.md` 前端百分比可解析且 ≥60。
- **不做**：改 `scripts/qa-report.sh` 拦截逻辑（属 E15）；改后端业务代码凑覆盖率；缩小 coverage include；把 E2E 算进行覆盖率；改 E16。
- **residual**：开闸仍须人把 E15 改为 `auto`；本项 `risk=low`（只加测）。

### E16

人已将分级改为 `auto`，`risk=high`（门禁自身）。禁止周扫描改回 `assist`，或把存量补测并进本项。已有代码的 Lines 补到 ≥80% 见 **E152**。本项只测量 PR 本次 diff 的新增可执行行。

- **做**：只在 PR 上计算本次 diff 新增可执行行的行覆盖率，低于 80% 则 CI 失败。测试文件与 E2E 不计入。本地 pre-commit 不单独跑 diff。
- **不做**：改 E15 的历史全库门槛；本地每次提交都做 diff 覆盖率；为已合入的旧代码补测试（属 **E152**）。
- **residual**：日修写用例时的常驻覆盖约束不在本项。本项只装 PR 上的测量闸。

### E152

人已登记为 `auto`+`todo`，`risk=high`（范围跨前后端，只加测但不是窄改）。禁止周扫描改分级、改门槛，或把本项并进 E16。基线见 `docs/qa_report.md`（2026-12-01）：前端 Lines 61.96%，后端 Lines 70.28%。

- **做**：只增加或加固单测，把历史行覆盖率补到 **Lines ≥80%**。后端用 `cd backend && npm run test:coverage`（`src/**`，排除 `src/tests/**`）；前端用 `cd frontend && npm run test:coverage`（只统计 `frontend/src`，不含 E2E）。两端都要达标。同步 `docs/test_cases.md` 的用例 ID，`it()` 标题包含这些 ID。达标后 `docs/qa_report.md` 两端 Lines 可解析且各 ≥80。
- **不做**：改 `scripts/qa-report.sh` 或 `qa.yml` 的拦截阈值（历史 ≥60% 仍是 **E15**，PR 新增行 ≥80% 仍是 **E16**）；缩小 coverage include 或删文件凑比例；改业务生产代码凑覆盖率；把 E2E 算进行覆盖率；把 Branch/Stmts/Funcs 当达标条件。
- **residual**：本项做完只抬高现状，不把 80% 写成历史全库门禁。日修每次生成用例时的常驻覆盖约束仍不在本项。

### E17

- **做**：单测锁 `docs/deployment-and-operations.md` §3 表格第一列的环境变量名。表中每个名字必须在后端 `process.env.<名>` 或前端 `import.meta.env.<名>` 出现（`VITE_` 前缀只查前端）。`backend/.env.example` 与 `frontend/.env.example` 里的键必须出现在该节的表中。缺任一侧则测试失败。允许补表或补 example 使测试变绿，不得删掉代码里仍在读的变量来凑通过。
- **不做**：改 `docs/security-ai-guard.md`（S8/S11/S14）；对齐散文、架构图或 Nginx 段落；新增环境变量。
- **residual**：两份 `.env.example` 都没有的内部开关不要求进表。

### E18

人定：冒烟**不**进每次提交与 CI（省时间与成本，扫描/日修已覆盖常规回归）。`risk=high`（改动发布流程 `deploy.yml`，按规则需人工确认后再提交，状态 `waiting_ack`）。

- **做**：`scripts/smoke/run-real-smoke.mjs` 编排 `vite build` 产物 → 临时 SQLite → 真实后端 → LLM 桩 → Playwright（`frontend/playwright.smoke.config.ts`，`frontend/smoke/real-stack.spec.ts` SMOKE-01..05）。结论由 `scripts/smoke/judge-smoke.mjs` 判定（零通过或有失败即 FAIL）。`.github/workflows/smoke.yml` 支持 `workflow_dispatch` 手动触发，并以 `workflow_call` 供发布流程复用；失败上传 trace/截图。
- **不做**：接入 `scripts/qa-report.sh`、`.githooks/pre-commit`、`qa.yml` 的默认流程；mock 业务接口；把冒烟放进 `npm test`；自动定时运行（需要时另开项）。
- **发布接入（人已选）**：`deploy.yml` 新增前置 job `smoke`（`uses: ./.github/workflows/smoke.yml`），`build-and-deploy` `needs: smoke`，冒烟失败则不推送 ECS。冒烟自建 `dist`，与 tarball 非字节级同一份产物。
- **数据（人已选）**：保留固定夹具，CI 不接触私有数据。冒烟不覆盖真实题库内容。
- **冒烟账号（人已选，已实现）**：`student`（生产普通用户形态，role 2，仅 study）跑 SMOKE-01..04 与越权用例 SMOKE-06（调 `/api/chat` 应 403，错误信息含 `chat_ai`）；`smoke`（夹具角色 `learner`：study + chat_ai）只跑助教正向 SMOKE-05。生产权限不变：普通用户无 `chat_ai` 是现行设计。
- **探活（人已选，已接线）**：`deploy.yml` 在 ECS 切换后、摘要前，带重试请求 `/api/health`（校验 `ok:true`）与首页，失败则 job 失败；dry_run 跳过。
- **residual**：主路径 mock E2E 仍在默认流程中，与冒烟互不替代；未覆盖 §4.1 登记但未实现的 E2E 用例。

---

### V1

- **做**：只把 `backend/package-lock.json` 里的 `proxy-addr` 升到 `2.0.8`（当前 `2.0.7`）。若它是直接依赖，只把对应 `package.json` 的范围调到仍属于同一主版本、且装得下 `2.0.8`。子依赖仅限升级前依赖树：forwarded、ipaddr.js。跑 `./scripts/qa-report.sh`。
- **不做**：不改业务代码，不跨主版本，不改 `qa.yml` 和月扫工作流，不升级闭包之外的包，不把月报其它包一并升掉。
- **residual**：父级范围装不进的公告留在月报。本项门禁失败不改去升别的包。

### S28

- **做**：受保护 AI 路径（`POST /api/chat`、`POST /api/problems/:id/answer/generate`）在发出请求时附带 `X-Page-Path` 与 `X-Page-Title`。注入点覆盖 `getHeaders`（axios 解析生成与 `AiAssistant.vue` 的 chat `fetch` 共用）。`X-Page-Path` 取当前路由 path（无 Vue Router 时回退 `location.pathname`）；`X-Page-Title` 取 `document.title`（可截断到既有输入上限风格的短上限）。非 AI 路径不强制附带。单测 `it()` 标题含用例 ID：AI 路径请求头含上述两头且 path 与当前路由一致；非 AI 路径不因本项被强制加上这两头；既有 HMAC 六头与 B33/S7 用例不破。可同步 `docs/test_cases.md`。
- **不做**：改后端 `actionName` 生成规则；把页头当鉴权凭据；强制客户端发 `X-User-Id`；改 S9 登录态忽略伪造 `x-user-id`；改 CORS 名单（S19 已放行）；改验签默认值。
- **residual**：后端未收到页头时 `page_path` 仍回退 API `req.path`（S19）。服务端 `actionName` 仍按路由写死。

### S29

- **做**：只改 `docs/security-ai-guard.md`（及锁文档的只读单测，风格对齐 S8/S11/S14）：①§7 / 指标：写明 `getMetrics` 已导出 `ai_guard_latency_bucket` 四档（对齐 **S21**），既有计数器名不改。②审计/CORS：写明客户端可发 `X-Page-Path` / `X-Page-Title`，Guard 写入审计 `pagePath`/`pageTitle`；未发时回退 API path；CORS 已放行这三头（对齐 **S19**；前端是否已发头见 **S28**，本项不要求改前端）。③风控：如实写 **S15**——无效 `x-client-token` 按 `clientId` 聚合达阈后对该失败路径返回 403 / `client_token_bruteforce`；**不得**把文末「自动封禁与冷却」整项标成已完成。④近似缓存：写明 `answer/generate` 存在非个性化近似缓存代码路径，由 `AI_APPROX_CACHE_ENABLED` 控制且代码默认未开启（`false`/未设）；命中/失效审计 reason 点名即可；**不得**写成默认已开启或跨用户个性化复用。公开文档不写利用步骤。
- **不做**：改任何运行时代码或默认值；打开生产近似缓存（**S32**）；实现完整自动封禁/冷却（待决 **S31**）；实现用户/角色配额；抢做 **S30** 的 `.env.example` / 部署 §3 键补齐（本项白皮书可点名变量，三方一致由 S30 收口）。
- **residual**：WAF、成本告警、审计报表、用户/角色/月配额仍未完成。完整封禁键策略见 S31。

### S30

- **做**：把 `AI_APPROX_CACHE_ENABLED` 纳入 E17 三方一致：①`backend/.env.example` 增加该键，注释写明未设或非 `true`/`1` 时关闭（与 `isApproxCacheEnabled` 一致）；②`docs/deployment-and-operations.md` §3 表增加同名行，说明默认关闭、生产是否打开属运维；③`docs/security-ai-guard.md` 若尚未在 S29 写明则补一句同一默认语义。单测：E17 风格锁三方均出现该键名；既有 `AI_REQUIRE_SIGNED_HEADERS` 等行不破。不改 `isApproxCacheEnabled` 的默认返回值。
- **不做**：把代码默认改成 `true`；改近似缓存命中/个性化/模型版本契约（S27）；改 `qa.yml`；要求生产必须打开。
- **residual**：生产是否打开见 **S32**（manual）。TTL/容量策略仍属后续，不塞进本项。

### S32

- **做**：在已部署环境用进程环境变量将 `AI_APPROX_CACHE_ENABLED` 设为 `true`（PM2/宿主 env），重启后生效；代码与仓库默认保持关闭。可在运维文档补一句路径级操作，不把「必须开启」写进代码默认。
- **不做**：改仓库代码默认值或 `?? 'false'` 类解析；把该开关写进强制 CI；改 S27 命中契约。
- **residual**：未开开关的环境行为与现网一致（近似缓存不命中）。

### V2

- **做**：只把 `frontend/package-lock.json` 里的 `axios` 升到 `1.20.0`（当前 `1.13.4`）。若它是直接依赖，只把对应 `package.json` 的范围调到仍属于同一主版本、且装得下 `1.20.0`。子依赖仅限升级前依赖树：asynckit、call-bind-apply-helpers、combined-stream、delayed-stream、dunder-proto、es-define-property、es-errors、es-object-atoms、es-set-tostringtag、follow-redirects、form-data、function-bind、get-intrinsic、get-proto、gopd、has-symbols、has-tostringtag、hasown、math-intrinsics、mime-db、mime-types、proxy-from-env。跑 `./scripts/qa-report.sh`。
- **不做**：不改业务代码，不跨主版本，不改 `qa.yml` 和月扫工作流，不升级闭包之外的包，不把月报其它包一并升掉。
- **residual**：父级范围装不进的公告留在月报。本项门禁失败不改去升别的包。

### S331

- **做**：改 `frontend/index.html` 内联阿里云 RUM 片段：①`endpoint` 改为 Vite HTML 占位 `%VITE_RUM_ENDPOINT%`（不得再写死现网 URL）；②`env` 不得写死 `'prod'`，改为由 `%MODE%` 映射——`production`→`prod`，其余→`local`（可用极短内联表达式，禁止引入新构建插件除非现有 Vite HTML 替换不够用）；③替换后 `endpoint` 为空/仅空白时**不得**插入或请求 `sdk.rum.aliyuncs.com`（dev / e2e / 未配置即禁用）。可在 `frontend/src` 增加只读 `import.meta.env.VITE_RUM_ENDPOINT` 访问形（薄封装即可），供单测与后续 E17 对齐，**不以**该封装替代 HTML 门控。单测 `it()` 标题含用例 ID：源码无字面 `env: 'prod'`；含 `%VITE_RUM_ENDPOINT%`；空 endpoint 变换后 HTML 不含 RUM SDK URL；有 endpoint + `mode=production` 时出现 SDK 且 env 为 prod；有 endpoint + 非 production mode 时 env 为 local。可同步 `docs/test_cases.md`。
- **不做**：改 Sentry / `frontend/src/monitoring` 既有行为；改 collectors/tracing 开关语义；改 `qa.yml`；在公开文档或单测夹具中粘贴完整现网 endpoint 查询串（可用占位符/打码）；抢做 **S332** 的 `.env.example` / 部署 §3；写入或提交被 gitignore 的 `frontend/.env.production` / `.env`（生产填值属 **S333**）；本项 PR **不**保证现网生产构建仍启用 RUM。
- **residual**：合入后若宿主未配 `VITE_RUM_ENDPOINT`，生产 RUM 会静默停报——由 **S333**（manual）收口。历史已写入 prod 桶的 dev/e2e 脏数据清理属运维，不塞本项。可选 `VITE_RUM_ENV` 覆盖 MODE 映射、按环境拆多套 endpoint 另开条目。

### S332

- **做**：把 `VITE_RUM_ENDPOINT` 纳入 E17 三方一致：①`frontend/.env.example` 增加该键，**默认留空**，注释写明留空则禁用 RUM（与 S331 空 endpoint 不加载一致）；②`docs/deployment-and-operations.md` §3 前端表增加同行，说明默认空=禁用、生产构建须由运维在宿主 `frontend/.env.production`（或 CI 注入同名键）填写（对齐现有 `cp .env.example → .env.production` 流程，**不**要求把真实 endpoint 写入仓库）。单测：E17 风格锁三方均出现该键名；既有 `VITE_SENTRY_*` 等行不破。若 E17 现行扫描只认 `frontend/src/**` 的 `import.meta.env.<名>`，允许补一行只读访问形（优先复用 S331 已加封装），**不得**为凑绿删掉 `index.html` 的 `%VITE_RUM_ENDPOINT%`，**不得**放宽/删改 E17 其它断言。
- **不做**：改 RUM 加载/门控逻辑（属 **S331**）；把代码默认改成「无键也加载」；要求非生产必须上报；改 `qa.yml`；在 example/文档粘贴完整现网 endpoint；代做 **S333** 生产宿主填值。
- **residual**：生产是否填写并恢复上报见 **S333**（manual）。控制台侧过滤历史脏数据不在本项。

### S333

- **做**：在已部署/发版宿主为前端生产构建注入非空 `VITE_RUM_ENDPOINT`（写入本机 `frontend/.env.production` 或 CI/PM2 等价 env；值取自改前 `index.html` 内联 endpoint；**不**提交进 git），再执行生产前端构建/发布，使 RUM 在 production 模式重新启用。可按部署文档 `cp .env.example → .env.production` 后填值。
- **不做**：改仓库代码默认或把真实 endpoint 写进 `.env.example`/公开文档；改 S331 门控逻辑；改 `qa.yml`。
- **residual**：未注入的环境保持禁用（与空 endpoint 一致）。历史脏数据清理另办。

### S34

- **做**：全屏壳高度改为动态视口。`#app` 先写 `height: 100vh` 再写 `height: 100dvh`（不认识 `dvh` 的浏览器忽略第二行）。`BasicLayout` 在 Tailwind `md`（≥768px，含 iPad）同样先 `calc(100vh - 2rem)` 再 `calc(100dvh - 2rem)`，保留现有 `md:my-4` 留白。底栏内容行保持 `h-16`（4rem），`padding-bottom: env(safe-area-inset-bottom, 0px)` 加在这 4rem 之外，不写进固定高度里。单测锁上述源码顺序。
- **不做**：改内部滚动模型（`html/body/#app` 仍 `overflow: hidden`，中间 `main` 自己滚）；改路由或 tab 文案；去掉 `viewport-fit=cover`；用桌面设备模拟器当验收。
- **residual**：桌面浏览器三种视口一样高，模拟器看不出工具栏遮挡。不认识 `dvh` 的旧浏览器仍是 `100vh`。

### S334

- **做**：`backend/src/security/ai-guard.js` 在强制验签路径上，无效 `x-client-token` 的失败计数仍按 **`clientId`** 聚合（对齐 **S15**，默认阈值 6，单测可注入 `clientTokenBruteThreshold`）。当累计达到阈值时，将该次请求的客户端 IP（既有 `getIpFromRequest`）写入**冷却集合**，冷却键为 **IP**（禁止裸 `clientId`、禁止 `clientId+IP` 复合键）。冷却时长写死可注入（如 `clientTokenCooldownMs`，默认 15 分钟）。冷却期内，来自该 IP 的 AI 路由在强制验签开启时直接 HTTP **403**，审计 `reason === 'client_token_bruteforce'`（与 S15 达阈 reason 同名）。同 `clientId`、不在冷却中的其它 IP 未单独达阈时，无效 token 仍为 **401** / `invalid_client_token`。单测 `it()` 标题含用例 ID：假时钟下 IP-A 达阈后冷却期内再请求仍 403；冷却结束后不再仅因旧冷却条目 403；同 clientId 的 IP-B 未达阈时仍为 401（证明冷却键是 IP）。可同步 `docs/security-ai-guard.md`：去掉「待决 **S31**」措辞，写明达阈后按 IP 冷却、计数仍按 clientId；文末「自动封禁与冷却」在本项合入后标为已完成或拆注「进程内 IP 冷却已落地（**S334**）」。可同步 `docs/test_cases.md`。
- **不做**：改 `AI_REQUIRE_SIGNED_HEADERS` 默认值；改生产默认阈值数字（除单测注入）；按裸 `clientId` 冷却；要求 Redis 必选或跨进程共享冷却；实现 WAF / IP 信誉库；改 HMAC 六头集合或算法。
- **residual**：无 Redis 时计数与冷却仍单进程有效；日切 `refreshDailyStateIfNeeded` 清空 `riskEvents` 可保留，冷却集合以 TTL 为准。跨 worker 共享冷却若需要另开条目。

### S335

- **做**：`frontend/src/views/ProblemItem.vue` 中经 `v-html` 展示的非答案字段（至少 `name` / `analysis` / `moreAsk`；若同文件其它字段也走裸 `DOMPurify.sanitize` 并 `v-html` 则一并纳入）改为使用与 `answer-rich-text.ts` / `rich-text-allowlist.ts` 相同的 `ALLOWED_TAGS` / `ALLOWED_ATTR`（可复用既有消毒函数或抽共享封装）。单测 `it()` 标题含用例 ID：含 `<script>` 或 `javascript:` 的输入消毒后不进 DOM；`img` / `iframe` 不保留；既有答案区三字段 / legacy 用例与 `UT-FE-ANSWER-07`/`09` 语义不破（其它字段仍可 `v-html`，但消毒面与答案区对齐）。可同步 `docs/test_cases.md`。
- **不做**：改答案三字段 / legacy 管线（`structuredFieldToSafeHtml` / `legacyAnswerToSafeHtml`）既有行为；放宽白名单；改后端 `html-sanitizer.js` 或入库路径；改助教 `assistant-markdown.ts`（**S20** 已对齐）。
- **residual**：题库侧服务端字段若未消毒仍依赖前端白名单；默认 DOMPurify 已剥事件属性，本项收紧标签面。C42 residual「其它字段 DOMPurify 保持不动」由本项收口。

### S336

- **做**：`backend/src/server-express.js` 的 `POST /api/chat` 不再用 `req.on('close')` 判定客户端断开（路由前有异步 middleware，进入 handler 时请求侧 close 已触发过，之后断开不会再通知）；改为监听响应 `res.on('close')`，且仅当 `!res.writableEnded` 时调用 `abortController.abort()`。正常 `done` 后 `res.end()` 引起的 close 不得触发 abort。断开后 `classifyChatStreamFailure` 得到 `client_abort`，审计 `upstreamReached` 为 `true`，按已产出内容结算（沿用 A4/C51），不得再向已关闭的响应写 SSE。单测 `it()` 标题含用例 ID：用真实 `http` 监听临时端口、经过与生产同序的异步 middleware 挂载 chat，上游桩逐段慢吐；客户端收到首个 `delta` 后断开 → 桩收到的 `signal.aborted === true`，审计 `reason === 'client_abort'`；正常读完到 `done` → 桩 signal 未被 abort，`reason === 'stream_done'`。可同步 `docs/test_cases.md`。
- **不做**：改 `answer/generate` 同步路径的取消语义；改 SSE 事件类型/字段；改 D21 切备用、D12 熔断、SSE 空闲超时阈值；改 Guard 并发槽释放时机（已挂 `res` 的 close/finish）；改前端 `AiAssistant.vue`。
- **residual**：上游已计费但被中止的部分仍按估算/上游 usage 结算。generate 客户端断开后上游仍会跑完，本项不处理。

### S337

- **做**：`POST /api/problems/:id/answer/generate` 在 S25「首次有正文但结构化解析失败、同请求再 invoke 一次」路径上：①两次都返回且都带 `usage` 双字段时，传给 `finalize` 的 `usage` 为两次之和（`token_source=upstream`）；任一次缺 usage 时走估算，`promptTokens` 按两次计、`completionText` 计入两次正文。成功（`generated_answer`）与两次都失败（`invalid_structured_answer`）两条终态都适用。②第二次调用遇熔断 open 时，`finalize` 的 `upstreamReached` 为 `true`、按第一次的用量结算，不得全额回补预扣；HTTP 仍为 503 / `reason: 'circuit_open'`。③第二次调用抛出其它异常走外层 `server_error` 时，同样计入第一次用量、`upstreamReached` 为 `true`。单测 mock 上游：首次非法 JSON（usage 100/50）+ 第二次合法（usage 100/60）→ 审计 `total_tokens === 310`；首次非法 + 第二次熔断 open → 审计 `upstream_reached === 1` 且 total > 0，配额未被全额回补；未走再试的单次成功路径审计数字不变。可同步 `docs/test_cases.md`。
- **不做**：改 D11 429/5xx 内部重试次数或其计账；改 D21 切备用；改 S25 再试次数（仍至多 1 次）；改 `finalize` 签名语义或审计列；改 chat 路径；改默认限额数字。
- **residual**：D11 内部重试与 D21 主备切换中失败的那几次上游调用若无 usage 仍不计入，另条。

### S338

- **做**：AI 相关服务端错误不再把内部异常的 `message` 原文回给客户端：①`POST /api/chat` 外层 catch 发出的 SSE `{ type: 'error', message }`：`reason === 'sse_idle_timeout'` 保持现有 `'Stream idle timeout'`，其余一律为固定文案 `'AI service temporarily unavailable'`；②`answer/generate` 外层 catch 的 HTTP 500 `message` 改为同一固定文案；③全局错误兜底中间件在状态码 ≥500 时 `message` 为 `'Internal Server Error'`，<500 保持现有行为。异常原文继续只进服务端 `console.error`（带 requestId），审计 `reason` / `upstreamStatus` 不变。单测 `it()` 标题含用例 ID：上游桩抛出带唯一标记串的异常 → SSE 正文、generate 500 响应体、兜底 500 响应体都不含该标记串；审计 `reason` 与改前一致；`missing_api_key`、`empty_message`、Prompt 预算、503 `circuit_open` 与 4xx 文案逐字不变。可同步 `docs/test_cases.md`。
- **不做**：改 SSE 事件类型或字段集合；改 HTTP 状态码；改前端展示或上报逻辑；改已有显式 4xx/503 文案；新增错误码体系或 i18n。
- **residual**：前端仍原样展示并上报服务端给出的 `message`，固定文案后不再携带细节。非 AI 路由的 4xx 文案不在本项。

### S340

周扫描将本项由 `assist` 升为 `auto`+`low`（契约此前已冻）。

- **做**：只改文档与示例注释：`docs/deployment-and-operations.md` §3 的 `AI_JWT_SECRET` 行、`backend/.env.example` 对应注释、`docs/deploy-aliyun-ecs.md` 生成密钥一句，如实写明——服务端以 `JWT_SECRET` 注入 Guard，换票 JWT 与登录票同用 `JWT_SECRET` 签发和校验，`AI_JWT_SECRET` 仅在单独调用 `createAiGuard` 且未注入密钥时才会读取，常规部署无需配置。E17 风格只读单测锁该说明出现，既有 §3 键名断言不破。
- **不做**：改 `ai-guard.js` / `server-express.js` 的取值顺序；删除 `AI_JWT_SECRET` 键（E17 仍要求表中名在代码出现）；改 `scripts/ecs-bootstrap.sh`；涉及 **S339** 的启动校验。
- **residual**：生产占位密钥拒绝启动见 **S339**（人已选定 fail-fast）。

### S339

人已选定原推荐：生产 fail-fast，非生产只告警。

- **做**：在真正 `listen` 之前校验 `JWT_SECRET` 与 `AI_CLIENT_CREDENTIALS`。`NODE_ENV=production` 时，任一项未配置、去空白后为空、或仍为仓库占位值，则打印不含密钥原文的 error 并非零退出，不得开始监听。占位值至少包括：`JWT_SECRET` 的 `bagujing-secret-2026`、`CHANGE_ME_JWT_SECRET`；`AI_CLIENT_CREDENTIALS` 的 `web:change_me`、`web:CHANGE_ME_CLIENT_SECRET`。非生产同样检查，但只 `console.error` 告警，继续沿用现有代码回落默认值。`BAGUJING_SKIP_LISTEN=1` 的单测导入不得因缺密钥退出。单测 `it()` 标题含用例 ID：production + 缺 `JWT_SECRET` → 不 listen 且退出码非 0；production + `JWT_SECRET=bagujing-secret-2026` → 同上；production + `AI_CLIENT_CREDENTIALS=web:change_me` → 同上；production + 两项均为非占位值 → 可进入 listen；非 production + 缺项或占位 → 有 error 日志且不因本校验退出。可同步 `docs/deployment-and-operations.md`、`docs/security-ai-guard.md`、`docs/test_cases.md`。
- **不做**：改非生产回落默认值本身；把 `AI_JWT_SECRET` 纳入本项启动校验（属 **S340** 文档面）；把真实生产密钥写入仓库；改 HMAC / 登录票签发校验语义；改 `scripts/deploy-ecs.sh` 现有 `CHANGE_ME_` 发版拦截（可 residual）；在日志或响应中打印密钥原文。
- **residual**：合入前由运维确认生产 env 已配齐非占位值，否则发版后进程会起不来。`deploy-ecs.sh` 仍只拦 `CHANGE_ME_`，不拦 `bagujing-secret-2026` / `web:change_me`，另条。

### S341

- **做**：`POST /api/problems/:id/answer/generate` 在触达上游的路径上创建 `AbortController`，监听响应 `res` 的 `close`，且仅当 `!res.writableEnded` 时 `abort()`（对齐 **S336**：不得用进入 handler 后不会再通知的 `req.on('close')`）。该 `signal` 传入本次 generation 的 `invoke`（含 D11 重试与 D21 主备各次调用）。客户端断开后不得再入库、不得再写 JSON；审计 `reason === 'client_abort'`，`upstreamReached` 按是否已发出上游调用结算（沿用 A4/C51）。正常返回 JSON 后 `res.end`/`writableEnded` 引起的 close 不得误 abort。单测 `it()` 标题含用例 ID：真实 `http` 监听临时端口、经过与生产同序的异步 middleware；上游桩挂起直至 `signal`；客户端在收到响应前断开 → 桩 `signal.aborted === true`，审计 `reason === 'client_abort'`，库内 `answer` 保持请求前快照；正常读完 200 → 桩 signal 未被 abort，`reason === 'generated_answer'`（或缓存命中路径不创建无意义 abort）。可同步 `docs/test_cases.md`。
- **不做**：改 chat 断开判定（**S336** 已合入）；改 generate 的 JSON 三字段协议、D11 重试次数、D21 切备用条件、D12 熔断；改前端 `ProblemItem.vue` 取消语义以外的展示。
- **residual**：网关若不认 abort，上游仍可能跑完，结算仍按已触达上游。chat 路径本项不改。

### S342

- **做**：`answer/generate` 在 `parseGeneratedAnswerJson` 成功之后、`serializeStructuredAnswer` / `upsertProblemAnswerById` 之前，对 `summary`、每个 `keyPoints[]`、`nextStep` 做服务端清洗：去掉 `<script` / `</script` 标签片段（大小写不敏感），**不得**把三字段当整篇 HTML 交给 `html-sanitizer.js` 白名单重写，也不得改写合法 Markdown（围栏代码、`**加粗**`、列表）。清洗后若 `summary` 或 `nextStep` 去空白为空，按结构化失败处理：HTTP 502、`reason === 'invalid_structured_answer'`、不入库。`cached_answer` 命中路径不回填旧行。单测 `it()` 标题含用例 ID：mock 上游返回合法三字段且 `summary` 含 script 标签片段 → HTTP 200，库内 JSON 解析后三字段均不含该标签片段，Markdown 夹具原文保留；清洗后结论变空 → 502 且库内保持请求前快照。可同步 `docs/test_cases.md`。
- **不做**：改前端 DOMPurify / Markdown 管线（C42/S20/S335）；放宽任何白名单；改 C41 三字段 schema；批量改写库内旧 HTML 或旧 JSON；把 B21 的整篇 HTML 消毒重新套回 JSON 入库。
- **residual**：展示层仍靠前端消毒。存量已入库 JSON 不回填。公开表不写利用步骤。

### S343

分级 `assist`：契约可冻，但本周 auto 新增已达 3 条上限；下周周扫或拆条可直接升 `auto`+`high`。

- **做**：`frontend/src/views/AiAssistant.vue` 的 `streamChat` 不再写死 `fetch('/api/chat')`。请求 URL 与 axios `baseURL`、换票 `getApiBase()` 同一套：`VITE_API_BASE_URL` 未设或空串时回退 `/api`，再拼 chat 路径，默认完整 URL 仍为 `/api/chat`，禁止拼出 `/api/api/chat`。HMAC 签名 path 仍为 Express `req.path` 的 `/api/chat`（对齐 B33/S7），不得改成相对 `/chat`。Vitest `it()` 标题含用例 ID：未设 base 时发出的 URL pathname 为 `/api/chat`；`VITE_API_BASE_URL` 为绝对地址（如 `http://127.0.0.1:9/api`）时 fetch URL 以该 base 为前缀且 pathname 仍以 `/api/chat` 结尾；既有 HMAC 六头与页头用例不破。可同步 `docs/test_cases.md`。
- **不做**：改 HMAC 算法或六头集合；改 `POST /api/chat` 后端路由；改 generate 的 axios 路径；改 `VITE_API_BASE_URL` 的仓库默认值。
- **residual**：生产同源 `/api` 反代时行为与现在一致。chat 请求仍走 `fetch` 而非 axios，本项只对齐 URL 拼接。

## 修订记录


| 日期         | 说明 |
| ---------- | -- |
| 2026-09-16 | 调度源从内部 HLD 第 6 节迁到本文件；父项标 split；assist/manual 切片冻约为 auto 子项（C4 三字段 `summary`/`keyPoints`/`nextStep`，D51 用 bcryptjs） |
| 2026-09-16 | 周扫描增加「待决」：角色定级；仅产品分叉/破坏性默认/角色冲突/措辞才叫人；7 天未回复采用推荐 |
| 2026-09-16 | 周扫描：新增 auto S1/S2/S3（换票权限面、Guard 常开日志、前端 6 轮）；待决 S4（助教渲染）；assist S5（security-ai-guard 文档漂移）；无逾期待决 |
| 2026-09-17 | S4 待决关闭：助教定为 Markdown；实现另开 S6（不塞进 B22）。推荐「先纯文本」作废 |
| 2026-09-17 | A81 完成：后端 ESLint flat config，当前树 0 error |
| 2026-09-17 | A82 完成：qa-report.sh 纳入 backend lint，error 拦截 |
| 2026-09-17 | B21 完成：解析入库前服务端 HTML 白名单消毒 |
| 2026-09-18 | B22 完成：助教 system 不再要求仅 HTML 输出 |
| 2026-09-19 | B31 完成：签名开关打开时，有会话也验签 |
| 2026-09-19 | C61 完成：chat 路由选模补齐 OPENAI_MODEL 向下兼容回退 |
| 2026-09-20 | B51 完成：有 Redis 时限流走 Redis，否则内存 Map |
| 2026-09-21 | B52 完成：有 Redis 时并发计数走 Redis，否则内存 Map |
| 2026-09-22 | C21 完成：LIKE 召回后规则打分，指定 id 置顶 |
| 2026-09-23 | 登记 assist E1：CI/安全/质量基线（未冻契约，禁止周扫描拆条） |
| 2026-09-23 | E1 依赖漏洞改为每月报告、不挡合并；高危按后续 milestone 排期 |
| 2026-09-23 | C22 完成：FTS5 虚表查询，失败回退 LIKE |
| 2026-10-01 | C31 完成：chat 接收最近 6 轮 messages，绑定当前题面 |
| 2026-10-10 | C41 完成：解析生成返回 JSON 三字段，失败不入库 |
| 2026-10-14 | C42 完成：前端按三字段渲染，不再整篇模型 HTML |
| 2026-10-14 | 登记 auto B33 并排在队列表首个 auto+todo：登录态 chat/generate 补齐 HMAC 签名头 |
| 2026-10-14 | 周扫描：新增 auto S7（换票 URL/签名 path）、S8（security-ai-guard 文档对齐，S5→split）；无逾期待决；待决表仍空 |
| 2026-10-14 | B33 完成：登录态的 chat 与 generate 补齐 HMAC 签名头 |
| 2026-10-16 | C51 完成：有上游 usage 则回写审计，否则标记估算 |
| 2026-10-16 | D11 完成：同步生成路径对 429/5xx 有限重试 |
| 2026-10-17 | D12 完成：进程内连续失败熔断 |
| 2026-10-19 | D21 完成：主 URL 在发出首字节前失败则切备用 URL |
| 2026-10-20 | D51 完成：新注册 bcryptjs；登录懒迁移旧哈希 |
| 2026-10-21 | S1 完成：机调换票 JWT 与登录票权限面隔离 |
| 2026-10-22 | S2 完成：Guard 非 debug 路径去掉常开 console.log |
| 2026-10-25 | S3 完成：助教前端回传最近 6 轮 messages（对齐 C31） |
| 2026-10-25 | S6 完成：助教助手气泡 Markdown + DOMPurify，用户气泡纯文本 |
| 2026-10-25 | S7 完成：换票 fetch URL 与签名 path 对齐为 `/api/auth/token` |
| 2026-10-25 | S8 完成：对齐 security-ai-guard.md 与签名默认/会话验签/前端 env 名 |
| 2026-10-25 | B32 完成：生产 PM2 将 AI_REQUIRE_SIGNED_HEADERS 设为 true，代码默认仍为 false |
| 2026-10-25 | 周扫描：新增 auto S9（登录态审计身份）、S10（cached_answer 三字段响应）、S11（白皮书配额措辞对齐）；无逾期待决；待决表仍空；D3/D4/E1 未拆 |
| 2026-10-26 | S9 完成：登录态审计 user_identifier 取会话用户主键，忽略客户端 x-user-id 覆盖 |
| 2026-10-27 | S10 完成：cached_answer 命中且库内为三字段 JSON 时响应顶层带回 summary/keyPoints/nextStep |
| 2026-10-28 | S11 完成：对齐 security-ai-guard.md：去掉未实现的用户/角色配额表述 |
| 2026-10-29 | 周扫描：新增 auto S12（无 Redis 时 nonce TTL 淘汰）、S13（有 Redis 时日配额走 Redis）、S14（白皮书去掉月配额暗示）；无逾期待决；待决表仍空；D3/D4/E1 未拆 |
| 2026-10-29 | 人拆 E1：父项 split；E11–E14、E17 为 auto+todo 并排在 S12–S14 之前；E15/E16 保持 assist |
| 2026-10-30 | E11 完成：提交说明脚本：feat 四段、refactor 三段、轻量 type 有正文；钩子与日修沙盒共用 |
| 2026-10-31 | E12 完成：PR 使用与 E11 同一套提交说明校验 |
| 2026-11-01 | E13 完成：pre-commit 拦截暂存区硬编码口令、密钥、私钥与连接串 |
| 2026-11-03 | E14 完成：qa-report 采集前后端行覆盖率并写入报告，不因比例失败 |
| 2026-11-04 | E17 完成：部署文档 §3 环境变量名与代码及 .env.example 不一致则单测失败 |
| 2026-11-05 | S12 完成：无 Redis 时 middleware 内存 nonce 按 TTL 过期淘汰 |
| 2026-11-08 | S13 完成：有 Redis 时日配额预扣/回补走 Redis，否则内存 Map |
| 2026-11-08 | 周扫描：新增 auto S15（无效 token 风控按 clientId 聚合）、S16（AI_METRICS_TOKEN 可选保护 /api/metrics）、S17（无 Redis 限流 Map 过期键淘汰）；无逾期待决；待决表仍空；D3/D4/E15/E16 未拆 |
| 2026-11-09 | 队列表增加优先级数字：越小越先做；日修按数字挑选，不再靠挪行 |
| 2026-11-09 | 登记 auto S18（优先级 5）：审计行补齐失败原因与上游状态；按 reason 改优先级的定时任务不在本项 |
| 2026-11-09 | S18 完成：审计行补齐失败原因与上游状态，供日后按 reason 排行 |
| 2026-11-10 | S14 完成：对齐 security-ai-guard.md：去掉「月配额」已落地暗示，只写日配额 |
| 2026-11-19 | 公开飞轮设计：`docs/automation-harness.md`（日修/周扫/拆条/通知/日志分析缺口） |
| 2026-11-19 | 登记 assist F1（流水线日志分析→process-backlog）/ F2（业务 reason 排行建议），优先级 50/55 |
| 2026-11-20 | 人/机拆 F1：父项 split；F11–F13 为 auto+todo（解析/落盘/入口）；F14 为 manual 运维挂载 |
| 2026-11-11 | S15 完成：无效 client token 风控计数按 clientId 聚合，达到阈值才 403 |
| 2026-11-13 | S16 完成：配置 AI_METRICS_TOKEN 时 /api/metrics 须校验令牌，未配置保持可匿名 |
| 2026-11-17 | S17 完成：无 Redis 时限流内存 Map 淘汰已过期窗口键 |
| 2026-11-20 | F11 完成：流水线日志解析：NDJSON+近日 cron 摘要→reason 聚类提案对象（不写盘；禁 auto） |
| 2026-11-21 | F12 完成：将分析提案只写入 process-backlog 的 assist/待决（禁 auto；不抢 process-decide 降优先级） |
| 2026-11-21 | F13 完成：低频分析 CLI/cron 壳：调 F11+F12；支持 dry-run；与 process-decide 并存 |
| 2026-11-22 | 人/机拆 F2：父项 split；F21–F23 为 auto+todo（排行门控/落盘/入口）；F24 为 manual 运维挂载 |
| 2026-11-22 | F21 完成：业务审计 reason 排行：读 ai_audit_logs（+可选 NDJSON）→带门控的提案对象（不写盘；禁 auto） |
| 2026-11-22 | 周扫描：新增 auto S19（审计页上下文贯通+CORS 页头）、S20（助教消毒白名单对齐）、S21（latencyBuckets 导出）；无逾期待决；待决表仍空；D3/D4/E15/E16 未拆 |
| 2026-11-23 | F22 完成：将审计提案只写入业务 backlog：调优先级数字或追加 assist（禁 auto；无提案则原文不变） |
| 2026-11-24 | F23 完成：低频审计排行 CLI/cron 壳：调 F21+F22；支持 dry-run；与 F13/process-decide 并存 |
| 2026-11-25 | S19 完成：finalize/reject 审计贯通 actionName/pageTitle/userAgent/pagePath；CORS 放行对应页头 |
| 2026-11-25 | 登记用户缺陷 S22–S25（auto+todo，优先级 10/20/30/40，排在 S19 之前）：401 离开设置页、登录注册键盘提交、暗色可见样式、generate 解析失败同请求再试一次 |
| 2026-11-25 | S22 完成：401 清会话并离开设置页；无 token 访问 /settings 进入登录 |
| 2026-11-25 | S23 完成：登录与注册支持 Tab 焦点与 Enter 提交 |
| 2026-11-25 | S24 完成：设置页暗色开关联动可见的 dark 样式 |
| 2026-11-25 | S25 完成：generate 首次结构化解析失败时同请求再试一次上游 |
| 2026-11-26 | 从队列表和契约节删除 S24。暗色主题不再做，不要把该 ID 加回队列 |
| 2026-11-26 | 收回队列表：S22–S25 维持 done，删掉合并冲突留下的重复 todo。事故与并发合并规则见 automation-harness.md §3.5 |
| 2026-11-28 | S20 完成：助教 Markdown 消毒与答案区白名单对齐（ALLOWED_TAGS/ATTR） |
| 2026-11-29 | 周扫描：D3/D4 父项改为 split；新增 auto S26（本地规则 rerank+topK）与 S27（非个性化近似缓存契约）；无待决与无逾期迁移 |
| 2026-11-30 | S21 完成：getMetrics 导出 latencyBuckets 四档延迟计数 |
| 2026-11-30 | harness 定稿：队列表加 risk 列；E15/E16 提优先级；新增 E151（前端覆盖率≥60%，auto+low）；合入棘轮见 automation-harness.md |
| 2026-11-30 | 覆盖率约定：报告多指标、硬门槛仅 Lines；Branch 棘轮暂不做（见 automation-harness §3.5.1） |
| 2026-12-01 | S26 旁路待手合：D3 子项：FTS/LIKE 召回后的本地规则 rerank 与 topK 裁剪（不接向量索引）（risk=high Draft） |
| 2026-12-01 | S26 完成：D3 子项：FTS/LIKE 召回后的本地规则 rerank 与 topK 裁剪（不接向量索引） |
| 2026-12-01 | 人将 E16 改为 auto+high：PR 新增可执行行行覆盖率低于 80% 则 CI 失败；不补已有代码存量 |
| 2026-12-01 | 登记 auto E152（优先级 30，risk=high）：只加单测，把前后端历史 Lines 各补到 ≥80%；不改 E15/E16 门禁 |
| 2026-12-01 | 分拣漏洞月报 b2319bfbfc4bbc21ca6b573a629484f8c357bada：入队 V1 proxy-addr 2.0.7→2.0.8（backend/package-lock.json） |
| 2026-12-02 | E15 旁路待手合：历史行覆盖率前后端各 ≥60% 才拦截（前端未达 60% 前禁止改 auto；见 E151）（risk=high Draft） |
| 2026-12-03 | E16 旁路待手合：PR 新增可执行行行覆盖率低于 80% 则 CI 失败（不补已有代码存量）（risk=high Draft） |
| 2026-12-04 | E152 旁路待手合：只加单测，把前后端历史 Lines 各补到 ≥80%（不改 E15/E16 门禁）（risk=high Draft） |
| 2026-12-04 | E18 待确认：真实全栈冒烟改为手动 / 部署前触发（smoke.yml），不接入默认质量门禁；deploy.yml 变更 risk=high，等待人工确认（waiting_ack） |
| 2026-12-05 | S27 旁路待手合：D4 子项：解析近似缓存仅覆盖非个性化请求，命中门槛与失效边界可测（risk=high Draft） |
| 2026-12-06 | S27 完成：D4 子项非个性化近似缓存已合入 main；E18 完成：真实全栈冒烟与 deploy 接线/探活已确认 |
| 2026-12-06 | 周扫描：新增 auto S28（AI 请求页头）、S29（security-ai-guard 对齐 S15/S19/S21/S27）、S30（AI_APPROX_CACHE_ENABLED 三方一致）；manual S32（生产开近似缓存）；待决 S31（封禁冷却键按 IP）；无逾期待决迁移；V1 保持 auto+todo |
| 2026-12-07 | V1 完成：升级 backend/package-lock.json 的 proxy-addr 2.0.7→2.0.8（PR #120 已合入；关闭重复 Draft #128/#130；日修 cron 增加 close-queue-from-merged-prs 防旁支漏销账） |
| 2026-12-07 | E152 完成：只加单测，把前后端历史 Lines 各补到 ≥80%（不改 E15/E16 门禁）（PR #125 已合入） |
| 2026-12-07 | E16 完成：PR 新增可执行行行覆盖率低于 80% 则 CI 失败（不补已有代码存量）（PR #124 已合入） |
| 2026-12-07 | E15 完成：历史行覆盖率前后端各 ≥60% 才拦截（前端未达 60% 前禁止改 auto；见 E151）（PR #121 已合入） |
| 2026-12-07 | 分拣漏洞月报 0e0de3a30348e25c042645da5fed852319ed0ead：入队 V2 axios 1.13.4→1.20.0（frontend/package-lock.json） |
| 2026-12-07 | S28 旁路待手合：助教/解析 AI 请求附带 X-Page-Path 与 X-Page-Title（对齐 S19 residual）（risk=high Draft） |
| 2026-12-08 | S28 完成：助教/解析 AI 请求附带 X-Page-Path 与 X-Page-Title（对齐 S19 residual）（PR #132 已合入） |
| 2026-12-09 | S29 完成：对齐 security-ai-guard.md：latency 分档、页头审计、S15 部分风控、近似缓存默认关 |
| 2026-12-11 | 人/机拆 S33：父项 split；S331 auto+high（HTML %VITE_RUM_ENDPOINT%/%MODE% 注入+空则禁用）；S332 auto+low（.env.example+部署 §3 E17 对齐） |
| 2026-12-11 | 人/机改版 S33 拆条：按评 A 否决 1–4 抽出 S333 manual（生产宿主注入 endpoint）；S331 不再要求写入被 ignore 的 `.env.production` |
| 2026-12-11 | S331 旁路待手合：RUM：index.html 改 %VITE_RUM_ENDPOINT% / %MODE% 注入；endpoint 空则不加载 SDK；启用时 env 按 MODE 映射（production→prod，否则 local）（risk=high Draft） |
| 2026-12-11 | S332 完成：RUM：VITE_RUM_ENDPOINT 纳入 frontend/.env.example 与部署文档 §3（E17 三方一致；默认空=禁用） |
| 2026-12-11 | S34 已实现、待合入：iPhone/iPad 底栏壳高改 100dvh（vh 后备），安全区留白加在底栏 4rem 之外 |
| 2026-12-12 | S34 完成：iPhone/iPad 底栏不被 Safari 工具栏裁切：壳高 100dvh（vh 后备），安全区留白加在底栏 4rem 之外（PR #140 已合入） |
| 2026-12-12 | S331 完成：RUM：index.html 改 %VITE_RUM_ENDPOINT% / %MODE% 注入；endpoint 空则不加载 SDK；启用时 env 按 MODE 映射（production→prod，否则 local）（PR #138 已合入） |
| 2026-12-13 | S30 旁路待手合：三方对齐 AI_APPROX_CACHE_ENABLED：.env.example + 部署文档 §3 + 白皮书一句（默认 false）（risk=high Draft） |
| 2026-12-13 | S333 完成：发版构建已注入 VITE_RUM_ENDPOINT 并发布上线（PR #145；真实 endpoint 未进仓库） |
| 2026-12-13 | S30 完成：三方对齐 AI_APPROX_CACHE_ENABLED：.env.example + 部署文档 §3 + 白皮书一句（默认 false）（PR #147 已合入） |
| 2026-12-13 | S32 完成：生产宿主已将 AI_APPROX_CACHE_ENABLED 设为 true（代码与仓库默认仍为 false） |
| 2026-12-13 | 周扫描：逾期待决 S31 按推荐落盘为 auto S334（达阈后按 IP 冷却，计数仍按 clientId）；新增 auto S335（题目解析页非答案 v-html 白名单对齐）；待决表清空；V2 保持 auto+todo |
| 2026-12-14 | V2 旁路待手合：升级 frontend/package-lock.json 的 axios 1.13.4→1.20.0；最高 CVSS 8.7；运行时直接依赖；父级 frontend；闭包允许跟着动 asynckit、call-bind-apply-helpers、combined-stream、delayed-stream、dunder-proto、es-define-property、es-errors、es-object-atoms、es-set-tostringtag、follow-redirects、form-data、function-bind、get-intrinsic、get-proto、gopd、has-symbols、has-tostringtag、hasown、math-intrinsics、mime-db、mime-types、proxy-from-env；本轮因为它能落地，且按最高 CVSS、运行路径、闭包大小排在第一（risk=high Draft） |
| 2026-12-15 | V2 完成：升级 frontend/package-lock.json 的 axios 1.13.4→1.20.0；最高 CVSS 8.7；运行时直接依赖；父级 frontend；闭包允许跟着动 asynckit、call-bind-apply-helpers、combined-stream、delayed-stream、dunder-proto、es-define-property、es-errors、es-object-atoms、es-set-tostringtag、follow-redirects、form-data、function-bind、get-intrinsic、get-proto、gopd、has-symbols、has-tostringtag、hasown、math-intrinsics、mime-db、mime-types、proxy-from-env；本轮因为它能落地，且按最高 CVSS、运行路径、闭包大小排在第一（PR #151 已合入） |
| 2026-12-15 | S334 旁路待手合：S31 落盘：无效 client token 达阈后按 IP 冷却；计数仍按 clientId（对齐 S15）（risk=high Draft） |
| 2026-12-16 | S335 旁路待手合：题目解析页非答案 v-html 字段消毒与答案区 ALLOWED_TAGS/ATTR 对齐（risk=high Draft） |
| 2026-12-17 | S335 完成：题目解析页非答案 v-html 字段消毒与答案区 ALLOWED_TAGS/ATTR 对齐（PR #154 已合入） |
| 2026-12-17 | S334 完成：S31 落盘：无效 client token 达阈后按 IP 冷却；计数仍按 clientId（对齐 S15）（PR #153 已合入） |
| 2026-12-17 | 人/机拆 F14：父项 split；F141 auto+low（飞轮文档路径级 cron/任务计划示例，可选挂载）；F142 manual（本机真挂载 process-log-analyze-cron） |
| 2026-12-17 | F141 完成：运维/飞轮文档补 F13 路径级 cron/任务计划示例（可选挂载；禁写成日修默认必跑） |
| 2026-12-17 | F142 完成：本机 WSL crontab 挂载 process-log-analyze-mount（周日 21:37，日修后独立槽位）；提案落盘就地提交本地 main 随日修 PR 进 origin；调度整体自 Windows 任务计划迁入 WSL cron + @reboot 补跑 |
| 2026-12-17 | 人/机拆 F24：父项 split；F241 auto+low（飞轮文档补 F23 路径级 cron/任务计划示例，可选挂载）；F242 manual（本机真挂载 audit-reason-rank-cron） |
| 2026-12-17 | F241 完成：运维/飞轮文档补 F23 路径级 cron/任务计划示例（可选挂载；禁写成日修默认必跑） |
| 2026-12-23 | 人/机拆 F242：父项 split；F2421 auto+high（audit-reason-rank-mount.sh 挂载包装：调 F23 壳、业务 backlog 提案就地提交，预脏不跑、失败还原，不注册定时任务）；F2422 manual（本机真挂载 audit-reason-rank-mount，错开日修/F13/process-decide 槽位） |
| 2026-12-23 | 周扫描：新增 auto S336（chat 客户端断开时中止上游流）、S337（generate 结构化再试路径计入两次上游用量）、S338（AI 路由 5xx/SSE 错误不回传异常原文），均 risk=high；待决 S339（生产占位密钥拒绝启动或仅告警）；assist S340（`AI_JWT_SECRET` 文档与实际不符，超本周 auto 限额）；无逾期待决；F2421/F2422 为同日拆条所登，本次不动 |
| 2026-12-26 | S339 待决关闭：人选定生产 fail-fast（未配置或仍为占位值的 JWT_SECRET / AI_CLIENT_CREDENTIALS 拒绝启动），非生产只告警；落盘为 auto+high |
| 2026-12-27 | F2421 完成：审计排行本机挂载包装 audit-reason-rank-mount.sh：调 F23 壳，业务 backlog 提案就地本地提交（不 push）；预先脏则不跑、提交失败还原（不注册定时任务）（PR #164 已合入） |
| 2026-12-27 | S336 旁路待手合：chat 客户端中途断开时中止上游流（断开判定改挂响应 close，审计记 client_abort）（risk=high Draft） |
| 2026-12-27 | S336 完成：chat 客户端中途断开时中止上游流（断开判定改挂响应 close，审计记 client_abort）（PR #165 已合入） |
| 2026-12-27 | 周扫描：S340 升为 auto+low（契约已冻）；新增 auto S341（generate 客户端断开中止上游）、S342（解析三字段入库前去掉 script 标签片段），均 risk=high；assist S343（助教 chat fetch URL 对齐 VITE_API_BASE_URL，超本周 auto 限额）；待决表仍空；无逾期待决；S337/S338/S339 保持 auto+todo |
| 2026-12-29 | S337 旁路待手合：generate 结构化解析再试路径：配额与审计计入两次上游调用，第二次熔断不全额回补（risk=high Draft） |
| 2026-12-30 | S337 完成：generate 结构化解析再试路径：配额与审计计入两次上游调用，第二次熔断不全额回补（PR #170 已合入） |
| 2026-12-30 | S338 旁路待手合：AI 路由 5xx 响应与 chat SSE 错误事件不再回传内部异常原文（明确 4xx 文案不变）（risk=high Draft） |
| 2027-01-01 | S338 完成：AI 路由 5xx 响应与 chat SSE 错误事件不再回传内部异常原文（明确 4xx 文案不变）（PR #172 已合入） |
| 2027-01-01 | S340 完成：文档对齐：`AI_JWT_SECRET` 在服务端进程内不生效（换票票与登录票同用 `JWT_SECRET`），部署文档 §3 与 example 说明改为如实 |
| 2027-01-02 | S339 旁路待手合：生产未配置或仍为仓库占位值的 `JWT_SECRET` / `AI_CLIENT_CREDENTIALS` 时拒绝启动；非生产只告警（risk=high Draft） |
