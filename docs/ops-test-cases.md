# 运维工具回归用例

发版脚本、日修和 CI 配置的离线夹具。编号用 `OPS-`。

这层不测客户能在页面上看到的结果。客户功能在 `docs/test_cases.md` 第 2–4 章。冒烟本体在 `smoke.yml`，发布后探活在 `deploy.yml`。判定函数与探活配置核对（原 §2.64）在本表后部。

运行：`./scripts/ops-test.sh`。提交钩子在 `qa-report.sh` 通过之后调用它；`qa.yml` 有独立步骤。失败只挡住合入，不改产品覆盖率门槛。

不覆盖：依赖升级（`proxy-addr` 升到 2.0.8）、日修 prompt 文案。`it()` 标题须含下表 ID，并保留原提交说明。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| OPS-01 | fix(deploy): 修正 .env.production 占位符检查误判注释行 | 从 `scripts/deploy-ecs.sh` 取出当前 `grep -Eq` 正则，分别喂：仅注释含 `CHANGE_ME_`、赋值行、`export` 引号、`web:` 前缀赋值、已替换的真实值。 | 1. 注释行与真实值不命中；<br>2. 三种赋值行命中；<br>3. 脚本不再使用整文件 `grep -q 'CHANGE_ME_'`。 |
| OPS-02 | fix(deploy): 发布构建注入 VITE_RUM_ENDPOINT | 只读 `.github/workflows/deploy.yml` 里执行 `npm run build` 的步骤。 | 该步骤 env 含 `VITE_RUM_ENDPOINT: ${{ secrets.VITE_RUM_ENDPOINT }}`。 |
| OPS-03 | fix(automation): 队列表收回不直推 main | 只读 `scripts/automation/daily-fix-cron.sh` 收回队列表之后的分支。 | 1. 全文无 `git push origin main`；<br>2. 领先 origin/main 时只打印「留在本地 main、随下一条日修 PR」。 |
| OPS-04 | fix(workflow): 归类并记账 agent_unavailable 供飞轮计数 | `Error: [unavailable]` 走 `automation_classify_message`；同一 reason 各喂一条给 `decide` 与 `analyzePipelineLogs`。 | 1. 归类结果为 `agent_unavailable`；<br>2. 流程队列新行任务文案含「编码 agent 后端不可用」；<br>3. 日志提案 recommendation 含「等待编码 agent 后端恢复」。 |
| OPS-05 | fix(workflow): 失败通知对齐真实任务号与钩子原因 | 归类 `Secret Scan` / `Git Hook`；`resolve_failed_task_id` 在临时仓库按分支名、落盘标记、拆条冻结值取值；`secret_scan` 的处置提示单独展开。 | 1. 两条日志分别是 `secret_scan`、`commit_hook_failed`；<br>2. 分支名优先于落盘标记与 `SPLIT_PRIMARY_AUTO`，其次落盘文件，最后才是冻结的首个 auto；<br>3. `secret_scan` 的处置提示不含 qa 失败手册那句「打开 docs/qa_report.md」。 |
| OPS-06 | fix(e2e): [P0-5][B33] 给 E2E 开发服务器注入签名密钥 | 只读 `frontend/playwright.config.ts` 的 `webServer`。 | `env` 含非空 `VITE_AI_CLIENT_ID` 与 `VITE_AI_CLIENT_SECRET`。 |
| OPS-07 | fix(ci): Job Summary 只保留 qa 报告并去掉 git log 拷贝 | 只读 `qa.yml`、`frontend/vitest.config.ts`、`scripts/format-qa-report.js`。 | 1. Summary 用 `>` 覆盖写入 `docs/qa_report.md`；<br>2. Vitest `reporters` 为 `['default']`；<br>3. 报告脚本无 `extractGitFixes`，第 3 节是上线准出。 |
| OPS-08 | fix(automation): 队列回写容忍表格对齐空格，匹配失败则报错 | 临时队列表中目标行单元格多空格；再对不存在的 ID 调用 `backlog_writeback_done`。 | 1. 多空格的 `todo` 改为 `done`；<br>2. 找不到 ID 时退出码非 0，原文件不变。 |
| OPS-09 | fix(automation): 补全 daily-fix 审核返修循环的 done/fi 闭合 | 对 `scripts/automation/daily-fix.sh` 做 `bash -n`。 | 退出码 0。 |
| OPS-10 | fix(automation): daily-fix 生成符合仓库规范的完整提交信息 | 抽出 `write_fallback_msg` 生成 fix 兜底说明，再跑 `scripts/check-commit-msg.sh`；对照只有标题的一行。 | 1. 兜底说明退出码 0，且含问题现象、根因、解决方案三节；<br>2. 只有标题的一行退出码非 0；<br>3. 提交走 `git commit -F`，脚本不用 `head -n 1` 截断说明。 |

## 从产品用例表迁出的运维工具用例

下面各节原在 `docs/test_cases.md` 第 2 章，编号未改。

### 2.15 后端 ESLint flat config（A81 / P2-6）(`tests/ops/eslint-flat-config.test.js`)

对应 **A81 / P2-6**：ESLint 9 只认 flat config（`eslint.config.js`），当前 `backend` 的 `npm run lint`（`package.json` script：`eslint --ext .js src`）因缺配置直接报错退出，等于后端从未做过静态检查。完成标准：新增 `backend/eslint.config.js`（flat config）；规则集为 **ESLint 9 recommended**（`@eslint/js` 的 `configs.recommended` 或等价）；**不**新开会把当前树打红的额外 error 规则；对当前 `backend/src` 树 **0 error**（存量可用文件级/行级 `eslint-disable`，禁止关掉整个 recommended）；`cd backend && npm run lint` 能跑完且退出码 0。

**不做**（本项用例不得反向要求）：前端 lint、大规模格式化重写、顺手升级其它依赖。更严规则属 residual，另开条目；门禁纳入见 **§2.16 / A82**（`UT-QA-LINT-*`）。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-BE-LINT-01 | flat config 文件存在且可被 ESLint 9 加载 | 前置：工作目录为 `backend/`；断言存在 `eslint.config.js`（允许 `.mjs` 等价入口，但契约路径优先 `eslint.config.js`）；用 `ESLint` 构造函数或 `eslint --print-config src/server-express.js` 加载配置；同时断言不存在被依赖的遗留 `.eslintrc` / `.eslintrc.js` / `.eslintrc.cjs` / `.eslintrc.json`（若残留文件存在，也不得作为唯一配置源）。 | 1. `backend/eslint.config.js` 存在且为可读文件；<br>2. 加载成功，stderr/stdout **不含**子串 `ESLint couldn't find a configuration file`（或等价中英文缺配置报错）；<br>3. 导出为 flat 配置（默认导出为非空数组，或 `eslint.config.js` 内 `export default [...]`）；<br>4. `--print-config`（若采用）对 `src/server-express.js` 退出码 0 并输出含 `rules` 的 JSON。 |
| UT-BE-LINT-02 | `npm run lint` 跑完且当前树 0 error | 前置：`cd backend`；执行 `npm run lint`；同时（或等价）用同一 flat config 对 `src` 跑 `eslint` 并取 `--format json`（或 `ESLint.lintFiles(['src'])`）汇总。 | 1. `npm run lint` 进程退出码 `=== 0`；<br>2. JSON/API 汇总全部文件的 `errorCount` 之和 `=== 0`（或 CLI 人类可读输出无 `✖ N problems (M errors` 且 `M > 0`）；<br>3. 命令完整跑完（非缺 config / 非未捕获异常崩溃）；<br>4. **允许** `warningCount >= 0`：本项不把 warning 当失败（与 A82「仅 error 拦截」对齐，门禁行为以 `UT-QA-LINT-03` 为准）。 |
| UT-BE-LINT-03 | 规则集为 ESLint 9 recommended，未额外加严打红 | 前置：读取 `backend/eslint.config.js` 源码或经 `ESLint` 计算后的配置；对照 `@eslint/js` 的 `configs.recommended`。 | 1. 配置显式纳入 recommended（源码含 `js.configs.recommended` / `configs.recommended`，或等价 `extends`/spread 写法）；<br>2. 在 recommended 之外，**没有**再启用一组会使当前 `src/` 树 `errorCount > 0` 的额外 error 规则（判定：当前树 UT-BE-LINT-02 已 0 error，且配置中自定义 `rules` 若存在，其 error 级项不得单独导致全树失败；禁止用「清空 rules / 空 files 扫描」冒充 recommended）；<br>3. 若存在存量 `eslint-disable` / `eslint-disable-next-line`，仅允许文件级或行级，**不得**通过 `rules: { ...recommended全部: 'off' }` 关闭整个 recommended。 |
| UT-BE-LINT-04 | 扫描范围限 backend，不牵连前端 | 前置：执行 backend 的 `npm run lint`（或 `ESLint.lintFiles` 与 script 相同目标）；检查 `backend/package.json` 的 `scripts.lint`；不 `cd frontend`、不调用前端 lint script。 | 1. `scripts.lint` 目标覆盖 `backend/src` 下 `.js`（可保留 `--ext .js src` 或 flat config 的 `files` 等价写法）；<br>2. lint 结果中每条 `filePath` 均位于 `backend/` 目录树内（规范化后以 `backend` 为根）；<br>3. 结果中**零条**路径指向 `frontend/`；本用例不要求、不执行 `frontend` 的 `npm run lint`。 |
| UT-BE-LINT-05 | 对故意违规 fixture 仍能报 error（非空跑） | 前置：在测试临时目录（如 `os.tmpdir()` 或 `backend/src/tests/fixtures/eslint-probe/`）写入仅用于本测的 `.js` 探针文件，内容故意触发 recommended 的 error（例如未声明赋值：`eslintProbeUndeclared = 1;`，命中 `no-undef`）；用**同一** `backend/eslint.config.js` 仅对该探针文件调用 `ESLint.lintFiles` / CLI；测后删除探针或置于 gitignore/隔离路径，禁止污染正式 `src` 业务树。 | 1. 该探针文件的 `errorCount >= 1`（至少一条 `severityId` 属于 recommended，如 `no-undef`）；<br>2. 针对该探针的 CLI 退出码 `!== 0`；<br>3. 证明 UT-BE-LINT-02 的「0 error」来自真实规则检查，而非空配置、空 `files` 或未扫描。 |

### 2.16 `qa-report.sh` 纳入 backend lint 门禁（A82 / P2-6）(`tests/ops/qa-report-lint-gate.test.js`)

对应 **A82 / P2-6**：A81 已使 `cd backend && npm run lint` 可跑且当前树 0 error，但 `scripts/qa-report.sh` 仍只聚合 `backend npm test` / `frontend npm test` / `verify-db.js`，经 `scripts/format-qa-report.js` 按套件 `status === 'FAIL'` 裁决 `GATE_CODE`（`hasBlockingFailure` → `process.exit(1)`，除非 `QA_GATE=off`）。完成标准：**做**——`qa-report.sh` 执行 backend `npm run lint`；**仅 error 级**导致 lint 套件失败时，整门禁非 0 退出（与现有「按测试结果返回退出码」一致）；**不做**——把 warning 当失败；改前端 lint 门禁；**residual**：无。

测试实现约定：优先在 `tests/ops/qa-report-lint-gate.test.js`（`node:test`）中：① 静态断言 `scripts/qa-report.sh` / `scripts/format-qa-report.js` 源码与 JSON 载荷字段；② 用临时目录 stub `npm`/`eslint` 或注入可控 `lintCode`/`lintOutput`，再调用 `format-qa-report.js` / 抽取后的裁决函数验证退出码；禁止依赖真实全量 frontend E2E。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-QA-LINT-01 | `qa-report.sh` 在门禁链路中执行 backend `npm run lint` | 前置：读取仓库根 `scripts/qa-report.sh` 全文；对照现有步骤（`cd .../backend && npm test`、`cd .../frontend && npm test`、`node scripts/verify-db.js` / CI 跳过、写入 `results.json`、调用 `node scripts/format-qa-report.js`）。 | 1. 脚本在组装临时 JSON **之前**存在对 backend lint 的调用，形如 `(cd "$PROJECT_ROOT/backend" && npm run lint)`（或等价：先 `cd backend` 再 `npm run lint`），且捕获 stdout/stderr 与退出码（如 `LINT_CODE` / `BE_LINT_CODE`）；<br>2. 该调用**不是**注释掉的死代码，且出现在 `format-qa-report.js` 调用之前；<br>3. 写入 `results.json` 的 payload **包含** lint 退出码与输出字段（字段名可为 `backendLintCode`/`lintCode` + `backendLintOutput`/`lintOutput`，须与 `format-qa-report.js` 读取名一致）。 |
| UT-QA-LINT-02 | lint 出现 error 时门禁非 0 退出 | 前置：构造可控场景——backend lint 进程退出码 `!== 0`（或 JSON 汇总 `errorCount >= 1`，对齐 ESLint 默认「有 error 则非 0」）；`backendCode`/`frontendCode`/`dbCode`（或等价）均为 0 且解析为 PASS/SKIP；未设置 `QA_GATE=off`；调用 `format-qa-report.js`（或经 stub 后跑 `qa-report.sh` 的门禁段）。 | 1. 门禁进程最终退出码 `!== 0`（与现有 BE/FE FAIL → `GATE_CODE=1` 一致）；<br>2. 裁决逻辑将 lint 套件记为 `status === 'FAIL'`，并纳入 `hasBlockingFailure`（或等价「任一 FAIL 则 exit 1」）；<br>3. stderr/报告中可区分 lint 失败（含 lint 输出片段或「后端 lint」类套件名），不得被其它套件 PASS 掩盖为整体 0 退出。 |
| UT-QA-LINT-03 | 仅 warning 不因 lint 拦截门禁 | 前置：backend `npm run lint`（或 stub）退出码 `=== 0`，且输出/JSON 汇总 `errorCount === 0`、`warningCount >= 1`（可用临时探针文件只触发 warning 级规则，或 stub 输出含 `0 errors, N warnings` 且 CLI exit 0）；其它套件均为 PASS；未改 `scripts.lint` 为 `--max-warnings 0`（若源码或调用行出现 `--max-warnings 0` / 把 warning 映射为 FAIL，本用例 FAIL）。 | 1. 就 lint 维度**不**产生阻断：`lint` 套件 `status === 'PASS'`（或未单独记 FAIL）；<br>2. 在其它套件均 PASS 时，`format-qa-report.js` / `qa-report.sh` 最终退出码 `=== 0`；<br>3. 明确禁止：仅因 `warningCount > 0` 将 lint 标 FAIL 或强制 `exit 1`。 |
| UT-QA-LINT-04 | 不改前端 lint 门禁、不执行 frontend `npm run lint` | 前置：静态审查 `scripts/qa-report.sh` 与 `scripts/format-qa-report.js`；可选对 `qa-report.sh` 做 PATH stub，记录实际 spawn 的命令行。 | 1. 脚本**不**出现 `(cd .../frontend && npm run lint)` / `npm run lint --prefix frontend` 等前端 lint 调用；<br>2. 前端相关门禁仍仅为既有 `cd .../frontend && npm test`（Vitest+Playwright），`results.json` **无** `frontendLintCode` 之类必填字段要求；<br>3. stub 记录的命令列表中，`lint` 仅出现在 backend 路径下；本项不得要求修改 `FE-STATIC-02` 或前端 `package.json` scripts。 |


### 2.37 提交说明校验脚本：feat 四段 / refactor 三段 / 轻量 type 有正文；钩子与日修沙盒共用（E11）（`tests/ops/commit-msg-gate.test.js` → 共享脚本 + `.githooks/commit-msg` + `scripts/automation/lib/git-sandbox.sh`）

对应 **E11**（`docs/backlog.md` §E11；对齐 `docs/git-commit-convention.md` §3–§4）。现状：`.githooks/commit-msg` 与 `git_sandbox_commit_msg_ok` **各写一份**规则，且 `feat` 只查「背景/设计」两段、无 `refactor` 三段、轻量 type（`docs`/`chore`/`test`/`perf`/`ci`）不要求正文。完成标准：**抽出**可单独喂消息文件的校验脚本；上述两入口都**调用它**（禁止继续维护第二份段落规则）。

**做**：

1. 存在可执行校验脚本，契约路径优先 `scripts/check-commit-msg.sh`（允许落在 `scripts/lib/` 等价名，但钩子与沙盒必须解析到**同一文件**）。调用约定：`bash <脚本> <消息文件路径>`（或 `exec` 同参）；退出码 `0` = 通过，非 `0` = 拦截；stderr/stdout 须能区分失败原因（缺 header / 缺段 / 轻量 type 无正文）。
2. Header 仍为 Conventional Commits：`^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-zA-Z0-9_\/-]+\))?: .+$`（与现网钩子一致；scope 可缺）。
3. **`fix`**：正文须同时含「问题现象|Symptoms」「根因分析|Root Cause」「解决方案|Solution」（公约 §4.1）。
4. **`feat`**：在「背景|Background」「设计|Design」之外，再须「变更内容|Changes」「测试与兼容性|Testing」（或 `Testing & Compatibility` / 小节标题 `【测试与兼容性`）；四段标题与公约 §4.2 一致。
5. **`refactor`**：须「动机|Motivation」「变更内容|Changes」「验证|Verification」（公约 §4.3）。
6. **轻量 type** `docs` / `chore` / `test` / `perf` / `ci`：header 之外至少 **一行非空正文**（trim 后长度 > 0；仅空行 / 仅 `#` git 注释不算）。
7. **`style` / `build` / `revert`**：只查 header（或直接放行正文）；**不得**按 feat 四段拦截。
8. **豁免首行**：`Merge` / `Revert` / `Initial commit` / `Release` / `Version` 前缀直接 `exit 0`（不查段落）。
9. 用**临时样例消息文件**做断言：缺段失败、齐全通过、轻量 type 空正文失败、有一行正文通过。

**不做**：改历史提交；加 PR/CI 检查（属 **E12**）；密钥扫描（属 **E13**）；把轻量 type 写成 feat 四段。

**residual**：`COMMIT_MSG_GATE=off` 时钩子跳过校验保持；**不**重写 `.agents/skills/commit-message/SKILL.md` 全文（允许技能日后另条对齐，本表不得以 SKILL 全文未改为 FAIL）。

**测法**：`node:test`；建议 `tests/ops/commit-msg-gate.test.js`。① 静态读 `.githooks/commit-msg` 与 `scripts/automation/lib/git-sandbox.sh`，断言二者均调用同一脚本路径（子串匹配脚本相对路径，且**不得**再内联一套完整 `feat`/`fix`/`refactor` 段落 `grep` 作为唯一裁决）；② 写临时消息文件，`spawnSync('bash', [script, msgFile], { env })` 断言退出码与输出；③ 禁止依赖真实 `git commit` / 网络 / 改仓库历史。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-COMMIT-MSG-01 | 共享校验脚本存在且可单独喂消息文件 | 前置：定位契约脚本（优先 `scripts/check-commit-msg.sh`，若实现用 `scripts/lib/*commit*msg*` 则以其为准）；构造临时文件，首行为合法 `chore(test): probe`，正文一行 `probe body`；`COMMIT_MSG_GATE` 未设或 `on`。 | 1. 脚本文件存在、可读、shebang 为 bash/sh；<br>2. `bash <脚本> <临时文件>` 退出码 `=== 0`；<br>3. 不依赖 `.git/COMMIT_EDITMSG` 固定路径——第二个位置参数（或文档约定的唯一入参）即为消息文件。 |
| UT-COMMIT-MSG-02 | `.githooks/commit-msg` 调用共享脚本而非自维护第二套段落规则 | 前置：读取 `.githooks/commit-msg` 全文；对照 UT-COMMIT-MSG-01 解析出的脚本路径 basename/相对路径。 | 1. 钩子源码出现对该脚本的调用（`bash …/check-commit-msg.sh "$1"` / `source` / `exec` 等价，路径与共享脚本一致）；<br>2. 钩子**不得**在调用共享脚本之外，再保留一套独立的 `feat` 四段 / `refactor` 三段 / 轻量正文完整裁决逻辑作为唯一门禁（允许保留水印清理、`COMMIT_MSG_GATE` 短路、空消息早退）；<br>3. 水印清理（Cursor `Co-authored-by` / `Made-with`）可仍在钩子内、在调用校验前执行。 |
| UT-COMMIT-MSG-03 | `git-sandbox.sh` 调用同一共享脚本 | 前置：读取 `scripts/automation/lib/git-sandbox.sh`；定位原 `git_sandbox_commit_msg_ok`（或后继等价函数）。 | 1. 沙盒校验路径调用与 UT-COMMIT-MSG-01 **同一**脚本文件（相对路径字符串全等或规范化后全等）；<br>2. **不得**再以内联 `grep '背景\|Background'` + 仅两段 `feat` 作为唯一通过条件；<br>3. 日修 `git commit -F` 前若做预检，失败时不得 `exit 0` 冒充通过（预检失败 → 非 0 或明确中止提交）。 |
| UT-COMMIT-MSG-04 | Header：合法 Conventional Commits 通过 | 前置：消息文件仅一行 `fix(ai-guard): 修复示例` 且含完整 fix 三段（见 UT-COMMIT-MSG-07）；或 `style: 调整缩进`（style 仅 header）。 | 1. 退出码 `=== 0`；<br>2. 允许的 type 集合至少含：`feat\|fix\|docs\|style\|refactor\|perf\|test\|build\|ci\|chore\|revert`；<br>3. 带 scope 形式 `type(scope): subject` 与无 scope 的 `type: subject` 均可通过（本行至少覆盖一种合法 header）。 |
| UT-COMMIT-MSG-05 | Header：非法首行拦截 | 前置：消息文件首行为 `更新了一点东西`（无 type）或 `Feat: 大写错误`（非法 type 大小写，若实现大小写敏感则本行适用）或 `feat 缺冒号`。 | 1. 退出码 `!== 0`；<br>2. 输出含「Header」或「不符合规范」或 Conventional / type 提示之一；<br>3. **不得**因正文齐全而放行非法 header。 |
| UT-COMMIT-MSG-06 | `fix`：缺任一段失败 | 前置：分别构造三份仅缺一段的 `fix(x): subject` 消息——A 无「问题现象/Symptoms」；B 无「根因分析/Root Cause」；C 无「解决方案/Solution」；其余两段与合法 header 齐全。 | 1. A/B/C 退出码均 `!== 0`；<br>2. 输出点名缺失小节（或列出 missing 段名）；<br>3. 证明三段为**合取**，不可只查其中一段。 |
| UT-COMMIT-MSG-07 | `fix`：三段齐全通过 | 前置：消息含合法 `fix(…): …` header，正文含【问题现象 (Symptoms)】【根因分析 (Root Cause)】【解决方案 (Solution)】（或英文关键词等价），每段下至少一行说明。 | 1. 退出码 `=== 0`；<br>2. 不要求 feat 四段字段；<br>3. 与公约 §4.1 同向。 |
| UT-COMMIT-MSG-08 | `feat`：仅背景+设计（旧两段）失败 | 前置：合法 `feat(gate): …` header；正文**只有**【背景 (Background)】与【设计概述 (Design)】（或 Background/Design 关键词），**故意不含**「变更内容/Changes」与「测试与兼容性/Testing」。 | 1. 退出码 `!== 0`；<br>2. 输出提示缺失「变更内容」和/或「测试与兼容性」（至少能观察到与四段相关的缺失信息）；<br>3. 证明 E11 相对旧钩子**升级**为四段，旧两段样例不得再 PASS。 |
| UT-COMMIT-MSG-09 | `feat`：缺「变更内容」或「测试与兼容性」分别失败 | 前置：A 有背景+设计+测试与兼容性、无变更内容；B 有背景+设计+变更内容、无测试与兼容性。 | 1. A、B 退出码均 `!== 0`；<br>2. 各自输出能区分所缺段（或列出 missing）；<br>3. 关键词匹配大小写不敏感（与现网 `grep -qiE` 同向）。 |
| UT-COMMIT-MSG-10 | `feat`：四段齐全通过 | 前置：header `feat(test): …`；正文按公约 §4.2 含【背景 (Background)】【设计概述 (Design)】【变更内容 (Changes)】【测试与兼容性 (Testing & Compatibility)】，每段非空。 | 1. 退出码 `=== 0`；<br>2. 四段标题字面可含中英括号形式；<br>3. 不得额外要求 fix 三段或 refactor 动机段。 |
| UT-COMMIT-MSG-11 | `refactor`：缺任一段失败 | 前置：合法 `refactor(backend): …`；分别缺「动机/Motivation」「变更内容/Changes」「验证/Verification」之一，另两段齐全。 | 1. 三份样例退出码均 `!== 0`；<br>2. 输出含缺失段提示；<br>3. 证明 refactor 为三段合取（公约 §4.3）。 |
| UT-COMMIT-MSG-12 | `refactor`：三段齐全通过 | 前置：header +【动机 (Motivation)】【变更内容 (Changes)】【验证 (Verification)】均非空。 | 1. 退出码 `=== 0`；<br>2. 不要求 feat 的「背景/测试与兼容性」；<br>3. 与 §4.3 同向。 |
| UT-COMMIT-MSG-13 | 轻量 type：仅 header、无非空正文失败 | 前置：分别构造 `docs(readme): 更新说明`、`chore(deps): 升级依赖`、`test(gate): 补充用例`、`perf(api): 降低延迟`、`ci(qa): 调整门禁`——文件**仅一行 header**（或 header + 仅空行 / 仅 `#` 注释行）。`COMMIT_MSG_GATE` 未 off。 | 1. 上述五种 type 退出码均 `!== 0`；<br>2. 输出提示须有正文 / body / 非空行之一；<br>3. **不得**按 feat 四段文案报错（轻量 type 只要一行正文，不做四段）。 |
| UT-COMMIT-MSG-14 | 轻量 type：header + 一行非空正文通过 | 前置：同上五种 type，各在 header 下增加一行非空正文（如 `- 更新部署章节环境变量表`）。 | 1. 五种退出码均 `=== 0`；<br>2. 正文一行即可，**不**要求【背景】等 feat 小节；<br>3. 证明「有一行正文通过」契约。 |
| UT-COMMIT-MSG-15 | `style` / `build` / `revert`：仅 header 通过 | 前置：三份消息各仅一行：`style: 格式化空白`、`build: 调整打包配置`、`revert: 回滚误提交`（无正文）。 | 1. 退出码均 `=== 0`；<br>2. **不得**因无正文或无四段而失败；<br>3. 与 backlog「仍只查 header 或直接放行」一致。 |
| UT-COMMIT-MSG-16 | 豁免：Merge / Revert / Initial commit / Release / Version 直接放行 | 前置：五份消息首行分别为 `Merge branch 'main' into x`、`Revert "feat(x): y"`、`Initial commit`、`Release 1.2.3`、`Version 1.2.3`（可无 Conventional header、可无正文）。 | 1. 五份退出码均 `=== 0`；<br>2. 不因缺 type/段落失败；<br>3. 与现网钩子豁免前缀一致（E12 亦保持；本行只锁 E11 脚本行为）。 |
| UT-COMMIT-MSG-17 | residual：`COMMIT_MSG_GATE=off` 时钩子跳过 | 前置：经 `.githooks/commit-msg` 入口（或钩子在调用共享脚本前的短路）；消息故意非法（如首行 `bad message`）；环境变量 `COMMIT_MSG_GATE=off`。 | 1. 钩子进程退出码 `=== 0`；<br>2. 证明跳过发生在校验之前或校验尊重该开关；<br>3. 未设该变量时同消息须非 0（可与 UT-COMMIT-MSG-05 合取对照）。 |
| UT-COMMIT-MSG-18 | 不做：轻量 type 不得被要求 feat 四段 | 前置：`chore(e11): 调整脚本` + 一行正文；正文**不含**背景/设计/变更内容/测试与兼容性。 | 1. 退出码 `=== 0`；<br>2. FAIL 条件：因缺 feat 四段而拦截轻量 type；<br>3. 与 backlog E11 **不做**「把轻量 type 写成 feat 四段」字面一致。 |
| UT-COMMIT-MSG-19 | 不做：本表不要求 PR/CI 接线（E12 分界） | 前置：只读本小节与 backlog E11/E12 **不做**；可选扫描 `.github/workflows/*.yml`。PR/CI 接线契约见 **§2.38** `UT-COMMIT-PR-*`。 | 1. PASS **不**要求 `qa.yml` / PR workflow 调用本脚本；<br>2. **不**以「CI 未跑提交说明」为本表 FAIL；<br>3. E12 由 §2.38 锁「PR 调同一脚本」；本表只锁本地钩子 + 日修沙盒。 |
| UT-COMMIT-MSG-20 | 不做：不要求密钥扫描 / 不改历史提交（E13 分界） | 前置：只读 backlog E11 **不做**；本表测文件不构造 PEM/连接串断言。 | 1. PASS **不**要求 `.githooks/pre-commit` 扫密钥（属 **E13**）；<br>2. **不**要求 `git filter-repo` / 改写历史提交说明；<br>3. 测码只写临时消息文件，不 `git commit --amend` 仓库历史。 |
| UT-COMMIT-MSG-21 | residual：不强制重写 commit-message SKILL 全文 | 前置：只读 `.agents/skills/commit-message/SKILL.md`（若存在）与 backlog E11 residual。 | 1. 本表 PASS **不**以「SKILL.md 未逐字改为四段模板」为 FAIL；<br>2. 允许 SKILL 仍描述旧两段 feat，由后续文档项对齐；<br>3. 运行时门禁以共享脚本 + UT-COMMIT-MSG-08/10 为准。 |

### 2.38 PR CI 使用与 E11 同一套提交说明校验（E12）（`tests/ops/commit-msg-pr-gate.test.js` → `.github/workflows/*.yml` + E11 `scripts/check-commit-msg.sh`；对照 `.githooks/pre-commit`）

对应 **E12**（`docs/backlog.md` §E12；对齐 `docs/git-commit-convention.md`；规则本体属 **E11** / §2.37）。现状：`qa.yml` 在 `pull_request` 上只跑 `./scripts/qa-report.sh`，**未**对 PR 提交范围调用 `scripts/check-commit-msg.sh`。完成标准：**做**——PR 的 CI 对本次提交调用 E11 的同一脚本，失败则该检查失败；豁免与钩子相同；断言锁住入口是 E11 脚本，不是第二份规则。

**做**：

1. 存在对 `pull_request`（可与现有 `qa.yml` 同文件新 step/job，或独立 workflow）触发的门禁步骤，对 PR **本次提交范围**（契约：`github.event.pull_request.base.sha`…`github.sha` / `HEAD`，或等价 `git rev-list`/`git log` 区间）逐条取出提交说明，调用 E11 契约脚本。
2. 调用入口必须是 E11 已落地的 **`scripts/check-commit-msg.sh`**（与 `UT-COMMIT-MSG-01` 解析路径规范化后全等；允许经薄封装脚本转发，但最终 `bash`/`exec` 目标仍是该文件）。
3. 任一非豁免提交经该脚本退出码 `!== 0` 时，对应 CI step/job **必须**非 0 退出，使该检查在 PR 上标失败（不得被后续 step `continue-on-error: true` 吞掉，除非另有显式阻断 job）。
4. 豁免与钩子 / E11 脚本相同：首行 `Merge` / `Revert` / `Initial commit` / `Release` / `Version` 前缀由**同一脚本**放行（`exit 0`）；CI 侧不得另写一套更严/更松的豁免表替代脚本裁决。
5. 断言锁住「入口是 E11 脚本」：workflow / CI 封装脚本源码须出现 `scripts/check-commit-msg.sh`（或规范化等价路径）；**不得**在 CI 内再内联一套完整的 `feat` 四段 / `refactor` 三段 / 轻量正文 `grep` 作为唯一裁决。

**不做**：改 E11 的段落规则（`feat` 四段 / `refactor` 三段 / 轻量正文等仍以 §2.37 与 `scripts/check-commit-msg.sh` 为准）；在 `.githooks/pre-commit` 再跑一遍提交说明校验。

**residual**：E11 未合入（共享脚本不存在）时，**不得**在 CI 另写第二套段落规则凑绿；Merge 提交保持豁免（经同一脚本）。`COMMIT_MSG_GATE=off` 仍属本地钩子 residual（§2.37 UT-COMMIT-MSG-17），本表**不**要求 CI 默认尊重该开关放行非法消息。

**测法**：`node:test`；建议 `tests/ops/commit-msg-pr-gate.test.js`。① 静态读 `.github/workflows/qa.yml` 及同目录其它 `*.yml`/`*.yaml`，定位提交说明门禁 step（或被其 `run:`/`bash` 调用的仓库内封装脚本）；② 断言调用链终点为 `scripts/check-commit-msg.sh`，且无第二套段落规则；③ 读取 `.githooks/pre-commit`，断言**不**调用该脚本；④ 可选：对封装脚本用临时消息文件 `spawnSync` 验证「脚本非 0 → 封装非 0」透传；⑤ 禁止依赖真实向 GitHub 发 PR / 改仓库历史。`it()` 标题须包含下表 ID。段落缺段/齐全样例**不**在本表重复枚举（复用 §2.37）；本表只锁 **PR 接线、同脚本、失败传导、豁免同源、不做边界**。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-COMMIT-PR-01 | PR workflow 存在提交说明校验步骤 | 前置：读取 `.github/workflows/` 下全部 yml/yaml；定位含 `on.pull_request`（或 `pull_request:` 触发）且与提交说明相关的 job/step（名称或 `run` 含 commit-msg / check-commit-msg / 提交说明）。 | 1. 至少一处 workflow 在 `pull_request` 事件下会执行提交说明校验（可与现有 QA job 同文件新增 step，或独立 job/workflow）；<br>2. 该 step 的 `run` / `uses` 指向的仓库内脚本最终会调用校验逻辑（非注释死代码）；<br>3. **不**以「仅 push 到 main」满足本行——必须覆盖 PR 路径。 |
| UT-COMMIT-PR-02 | 入口是 E11 的 `scripts/check-commit-msg.sh`（禁止第二套规则） | 前置：由 UT-COMMIT-PR-01 定位到的 step 文本 + 其直接 `bash`/`./` 调用的仓库内封装脚本（若有）；对照 `UT-COMMIT-MSG-01` 的契约路径 `scripts/check-commit-msg.sh`（若实现落在 `scripts/lib/*commit*msg*` 则以 E11 实测路径为准，须与钩子/沙盒同一文件）。 | 1. 源码出现对该脚本相对路径的调用（`bash scripts/check-commit-msg.sh` / `"$ROOT/scripts/check-commit-msg.sh"` / `exec` 等价）；<br>2. workflow 与封装脚本**不得**再内联一套完整 `feat` 四段 / `fix` 三段 / `refactor` 三段 / 轻量正文裁决作为**唯一**门禁；<br>3. 证明「断言锁住：入口是 E11 的脚本，不是第二份规则」。 |
| UT-COMMIT-PR-03 | 校验对象为 PR 本次提交范围 | 前置：读取门禁 step / 封装脚本；检索 `git log` / `git rev-list` / `github.event.pull_request.base.sha` / `GITHUB_BASE_REF` / `...HEAD` 等区间表达式。 | 1. 存在对「基线…头」提交区间的遍历或逐条取出 `%B`/`%s%n%b` 消息的逻辑（或文档化等价：对 PR commits API 列表逐条喂文件）；<br>2. 每条非空消息写入临时文件后调用共享脚本（或 stdin/参数约定与 E11「喂消息文件」兼容）；<br>3. FAIL：只校验仓库最新一次 `HEAD` 而忽略 PR 中其余 commits（除非 workflow 显式 `fetch-depth`+区间证明覆盖全部 PR commits）。 |
| UT-COMMIT-PR-04 | 共享脚本非 0 → CI 该检查失败 | 前置：若存在仓库内 CI 封装脚本，构造临时消息文件首行 `bad message`（非法 header）；`spawnSync` 跑封装（或直接模拟 step 中「脚本失败则 `exit 1`」分支）。若仅 inline `run:`，则静态断言：调用后无 `\|\| true` / 无 `continue-on-error: true` 作用于该 step。 | 1. 封装路径：共享脚本退出码 `!== 0` 时，封装进程退出码 `!== 0`；<br>2. workflow 路径：该 step **未**设 `continue-on-error: true`，且失败未被 `\|\| true` 抹成 0；<br>3. 证明 backlog「失败则该检查失败」。 |
| UT-COMMIT-PR-05 | 合法轻量提交说明 → 校验步骤可通过 | 前置：临时消息 `chore(e12): probe\n\n- PR 接线同脚本\n`（对齐 E11 轻量 type 一行正文）；经 CI 封装或直接 `bash scripts/check-commit-msg.sh`。 | 1. 退出码 `=== 0`；<br>2. 证明 CI 接线未额外要求 feat 四段；<br>3. 与 §2.37 UT-COMMIT-MSG-14/18 同向（本行只抽一条冒烟，不重复五种 type）。 |
| UT-COMMIT-PR-06 | residual：Merge 提交保持豁免（同源脚本） | 前置：消息首行 `Merge branch 'main' into feature/x`（可无 Conventional header）；经 **同一** `scripts/check-commit-msg.sh`（CI 路径与本地钩子相同入口）。 | 1. 退出码 `=== 0`；<br>2. CI 封装**不得**在调用脚本前因「非 Conventional」先 `exit 1` 杀掉 Merge；<br>3. 与 backlog E12 residual「Merge 提交保持豁免」及 UT-COMMIT-MSG-16 一致。 |
| UT-COMMIT-PR-07 | 豁免与钩子相同：Revert / Initial commit / Release / Version | 前置：四份消息首行分别为 `Revert "chore(x): y"`、`Initial commit`、`Release 1.2.3`、`Version 1.2.3`；经同一共享脚本（CI 入口）。 | 1. 四份退出码均 `=== 0`；<br>2. 证明豁免表未在 CI 侧收窄；<br>3. 与 E11 脚本 `^(Merge\|Revert\|Initial commit\|Release\|Version)` 行为一致（Merge 见 UT-COMMIT-PR-06）。 |
| UT-COMMIT-PR-08 | 不做：不改 E11 段落规则 | 前置：只读 `scripts/check-commit-msg.sh`（或 E11 契约路径）与本小节；对照 §2.37 做列表（feat 四段、refactor 三段、轻量正文）。 | 1. E12 测码 / workflow **不得**要求修改共享脚本内段落关键词或放宽/收紧四段规则作为本项 PASS 条件；<br>2. 本表 PASS **不**以「重写 UT-COMMIT-MSG-08/10 规则」为必要；<br>3. 与 backlog E12 **不做**「改 E11 的段落规则」字面一致。 |
| UT-COMMIT-PR-09 | 不做：pre-commit 不再跑一遍提交说明 | 前置：读取 `.githooks/pre-commit` 全文；检索 `check-commit-msg` / `commit-msg` 校验脚本调用。 | 1. `pre-commit` **不**调用 `scripts/check-commit-msg.sh`（或等价提交说明校验）；<br>2. 允许跑密钥扫描（**E13** / §2.39）与 `scripts/qa-report.sh`；仍禁止为 E12 在此钩子加提交说明门禁；<br>3. FAIL：为满足 E12 在 pre-commit 增加提交说明二次门禁。 |
| UT-COMMIT-PR-10 | residual：禁止在 E11 脚本缺失时另写第二套规则 | 前置：静态审查 CI workflow + 封装脚本；对照 backlog「E11 未合入时不得另写一套规则」。 | 1. CI 源码对段落的唯一裁决入口仍指向 E11 脚本路径；<br>2. **不得**出现「若脚本不存在则用内联 grep 背景/设计凑过」的回退分支；<br>3. 脚本缺失时允许 CI 显式失败（非 0）或 skip 并标失败——但**禁止**用第二套规则标绿。 |
| UT-COMMIT-PR-11 | 与 E11 分界：本表不以本地钩子未改为 FAIL | 前置：只读 §2.37 与 backlog E11/E12；`.githooks/commit-msg` 已由 E11 调用共享脚本。 | 1. PASS **不**要求再次断言钩子/沙盒接线（属 UT-COMMIT-MSG-02/03）；<br>2. **不**以「日修沙盒未改」为本表 FAIL；<br>3. 本表范围 = PR/CI 接线 + 同脚本 + 失败传导 + pre-commit 不做边界。 |
| UT-COMMIT-PR-12 | checkout 深度足以列出 PR 提交（若用 git log 区间） | 前置：若 UT-COMMIT-PR-03 采用 `git log/rev-list` 本地遍历，则读取对应 workflow 的 `actions/checkout` 配置。 | 1. `fetch-depth` 为 `0` 或足够覆盖 `base…HEAD`（不得默认 depth=1 导致区间为空却假 PASS）；<br>2. 若改用 GitHub API / `pull_request` commits 列表而不依赖完整 clone 历史，本行改为断言该 API/列表路径存在且非空时才逐条校验；<br>3. 区间为空且未校验任何 commit 时**不得**静默 `exit 0` 冒充通过（应失败或明确跳过策略写进断言）。 |

### 2.39 pre-commit 拦截暂存区硬编码口令、密钥、私钥与连接串（E13）（`tests/ops/precommit-secret-scan.test.js` → 扫描脚本 + `.githooks/pre-commit`；对照 OSV / `vulnerability-report.yml` / `qa.yml`）

对应 **E13**（`docs/backlog.md` §E13；E1「口令与密钥」单独检查，**不**并进漏洞扫描）。现状：`.githooks/pre-commit` 仅调用 `./scripts/qa-report.sh`，**不**检查暂存 diff 中的明文口令/密钥。完成标准：**做**——在 `qa-report.sh` **之前**检查暂存 diff；命中则退出码非 0，输出 `文件:行`，并说明明文不要入库、改走环境变量；只认三类；占位字面量与约定路径放行；用构造的 diff 文本做单测，命中与放行都要有断言。

**做**：

1. 存在可单独喂入「构造的 diff 文本」的扫描入口（契约路径优先 `scripts/check-staged-secrets.sh`，允许落在 `scripts/lib/*secret*` 等价名；钩子须解析到**同一**实现）。调用约定：`bash <脚本> <diff 文件路径>`，或导出可测函数 / `node` 模块接收字符串；退出码 `0` = 放行，非 `0` = 拦截。
2. `.githooks/pre-commit` 在调用 `./scripts/qa-report.sh` **之前**执行该扫描（对 `git diff --cached` / 等价暂存 diff）；密钥命中时**不得**再跑 `qa-report.sh`（短路非 0）。
3. **只认三类**（合取范围外一律不因「像密钥」而拦）：
   - ① PEM 私钥块：同一新增行（或连续块）同时出现子串 `BEGIN` 与 `PRIVATE KEY`（典型 `-----BEGIN … PRIVATE KEY-----`）。整行 `#` 注释只点名这两个词、且没有 `-----BEGIN` 装甲头的，不算私钥块；注释中的装甲头仍拦截。
   - ② 带用户名和密码的 URL：匹配 `://` … `:` … `@`（如 `https://user:p@ssw0rd@host/db`）；
   - ③ 变量名含 `PASSWORD`、`SECRET`、`TOKEN`、`API_KEY`、`PRIVATE_KEY` 之一（大小写不敏感子串即可），且赋值右侧为**引号字面量**（单/双引号），字面量内容长度 **≥ 8**。
4. 命中输出：至少一行含 `文件:行`（或 `path:lineno` 等价，路径相对仓库根、行号为 diff 新增行可映射的正整数）；并含「明文不要入库」与「环境变量」语义提示（中英任一）。
5. **放行**（即使行面看似敏感，亦须 exit 0）：
   - ③ 类字面量精确为 `change_me`，或以 `your_` / `example` 开头（如 `your_secret_here`、`example_api_token_xx`）；
   - 路径属于 `*.example`、`docs/**`、`*.test.js`、`*.spec.ts`、`*.test.ts`、`package-lock.json`（路径匹配在扫该文件的 diff hunk 时生效）。
6. 无命中的干净暂存 diff → 扫描退出码 `0`，钩子可继续 `qa-report.sh`。

**不做**：并进 OSV 或 `vulnerability-report.yml`；扫描 git 历史（`git log`/`git show` 旧提交）；升级依赖；让 `qa.yml` 因漏洞失败；改写已入库的密钥（`git filter-repo` / rewrite）。

**residual**：Base64/hex 混淆、拆分拼接、已在历史中的密钥——本项**不**要求检出或清除；本表不得以「未扫历史 / 未解混淆」为 FAIL。

**测法**：`node:test`；建议 `tests/ops/precommit-secret-scan.test.js`。① 静态读 `.githooks/pre-commit`，断言密钥扫描调用出现在 `qa-report.sh` 之前，且命中分支 `exit` 非 0；② 构造 unified diff / 纯文本探针（含 `+++ b/path` 与 `+` 新增行，或直接调扫描函数喂 `{ path, line, text }[]`），`spawnSync` 或直接调导出函数断言退出码与输出；③ 只读 `.github/workflows/vulnerability-report.yml` 与 `qa.yml`，断言本项**未**把密钥规则并进 OSV 月报、**未**要求 `qa.yml` 因依赖漏洞非 0；④ 禁止真实 `git commit` 写入仓库、禁止改写历史、禁止联网。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-SECRET-SCAN-01 | 扫描入口可单独喂构造的 diff 文本 | 前置：定位契约脚本/模块（优先 `scripts/check-staged-secrets.sh`，若实现为 `scripts/lib/*secret*` 或可 `require` 的扫描函数则以实测为准）；构造**无**三类命中的干净 diff（如 `+++ b/src/ok.js` + 行 `+const x = 1;`）。 | 1. 入口存在且可脱离真实 `git commit` 调用；<br>2. 喂入该 diff 后退出码 `=== 0`（或函数返回「无命中」）；<br>3. 证明单测以构造文本为输入，不依赖当前工作区脏状态。 |
| UT-SECRET-SCAN-02 | `.githooks/pre-commit` 在 `qa-report.sh` 之前调用扫描 | 前置：读取 `.githooks/pre-commit` 全文；对照 UT-SECRET-SCAN-01 的入口路径。 | 1. 钩子源码在 `./scripts/qa-report.sh`（或 `qa-report.sh`）调用**之前**出现对扫描入口的调用；<br>2. 扫描非 0 时钩子 `exit` 非 0，且该失败路径上**不再**执行 `qa-report.sh`（`set -e` + 前置失败，或显式 `if ! scan; then exit 1; fi`）；<br>3. FAIL：仅在 `qa-report.sh` 之后扫密钥，或只文档说明却无调用。 |
| UT-SECRET-SCAN-03 | 命中①：PEM 私钥块 → 非 0 + `文件:行` | 前置：构造 diff，路径 `backend/src/leak-key.js`（非放行路径）；新增行含 `-----BEGIN RSA PRIVATE KEY-----`（或任意同时含 `BEGIN` 与 `PRIVATE KEY` 的 PEM 头）。 | 1. 退出码 `!== 0`；<br>2. 输出含 `backend/src/leak-key.js:` + 正整行号（或等价 `文件:行`）；<br>3. 输出含「明文不要入库」与「环境变量」语义（子串即可）；<br>4. 证明①类独立可拦，不依赖③变量名规则。 |
| UT-SECRET-SCAN-04 | 命中②：带用户名密码的连接串 URL → 非 0 | 前置：构造 diff，路径 `backend/src/db.js`；新增行 `+const url = 'postgres://appuser:s3cretPW@db.internal:5432/app';`（含 `://`…`:`…`@`）。 | 1. 退出码 `!== 0`；<br>2. 输出 `文件:行` 指向该新增行；<br>3. 含改走环境变量提示；<br>4. 证明②类独立可拦。 |
| UT-SECRET-SCAN-05 | 命中③：`PASSWORD`/`SECRET`/`TOKEN`/`API_KEY`/`PRIVATE_KEY` + ≥8 引号字面量 | 前置：五份 diff（或一份多行），路径均非放行表；新增行分别为：`+const DB_PASSWORD = "abcdefgh";`、`+API_SECRET = '12345678';`、`+export AUTH_TOKEN = "tok_abcd12";`、`+OPENAI_API_KEY = "sk_live_xx";`、`+CLIENT_PRIVATE_KEY = "pk_abcd12";`（字面量 trim 后长度均 ≥ 8；变量名含对应关键词）。 | 1. 五份（或五行各自）扫描退出码均 `!== 0`；<br>2. 每条命中输出含对应文件与行号；<br>3. 证明五个关键词为**析取**，任一带 ≥8 引号字面量即拦。 |
| UT-SECRET-SCAN-06 | ③类：字面量长度 &lt; 8 不拦 | 前置：路径 `backend/src/short.js`；`+const API_SECRET = "short";`（字面量长度 5 &lt; 8）；无①②命中。 | 1. 退出码 `=== 0`；<br>2. 输出**无**拦截用 `文件:行` 命中行（允许无输出或仅 info）；<br>3. 证明「不少于 8」为硬门槛。 |
| UT-SECRET-SCAN-07 | ③类：变量名不含敏感关键词则不拦 | 前置：`+const DB_HOST = "abcdefghij";`（≥8 引号字面量，但名中无 PASSWORD/SECRET/TOKEN/API_KEY/PRIVATE_KEY）；无①②。 | 1. 退出码 `=== 0`；<br>2. 不因「长字符串」误拦；<br>3. 证明只认三类中的③名约束。 |
| UT-SECRET-SCAN-08 | ②类：无密码段的 URL 不拦 | 前置：`+const u = 'https://example.com/path';` 或 `+const u = 'https://user@host/db';`（无 `://`…`:`…`@` 密码形态）；无①③命中。 | 1. 退出码 `=== 0`；<br>2. **不得**仅因出现 `://` 或 `@` 而失败；<br>3. 与 backlog「带用户名和密码的 URL」字面一致。 |
| UT-SECRET-SCAN-09 | 放行：字面量 `change_me` | 前置：非放行路径；`+AI_CLIENT_TOKEN = "change_me";`（或 `PASSWORD`/`SECRET` 等价名 + `"change_me"`）。 | 1. 退出码 `=== 0`；<br>2. 即使变量名含 TOKEN/PASSWORD 也不拦；<br>3. 与 backlog 放行表一致。 |
| UT-SECRET-SCAN-10 | 放行：字面量以 `your_` 或 `example` 开头 | 前置：A `+API_SECRET = "your_api_secret_here";`；B `+DB_PASSWORD = "example_password_xx";`；路径非放行表。 | 1. A、B 退出码均 `=== 0`；<br>2. 前缀匹配作用于字面量内容（非变量名）；<br>3. 证明 `your_` / `example` 开头放行。 |
| UT-SECRET-SCAN-11 | 放行：路径 `*.example` / `docs/**` | 前置：A 文件路径 `backend/.env.example`，内容含 `+OPENAI_API_KEY="sk_live_realish";`；B 路径 `docs/runbook.md`，内容含 `+-----BEGIN PRIVATE KEY-----`。 | 1. A、B 退出码均 `=== 0`；<br>2. 路径放行优先于三类命中；<br>3. 证明 `*.example` 与 `docs/**` 在放行表内。 |
| UT-SECRET-SCAN-12 | 放行：`*.test.js` / `*.spec.ts` / `*.test.ts` | 前置：三份 diff 路径分别为 `backend/src/tests/foo.test.js`、`frontend/src/x.spec.ts`、`frontend/src/y.test.ts`；各含一类本应命中的探针（③ ≥8 字面量或 PEM 头）。 | 1. 三份退出码均 `=== 0`；<br>2. 测试文件路径放行；<br>3. 与 backlog 放行扩展名表一致。 |
| UT-SECRET-SCAN-13 | 放行：`package-lock.json` | 前置：diff 路径为 `backend/package-lock.json`（或根 `package-lock.json`）；新增行故意含 `+"_token": "abcdefghijklmnop"` 或类似长串。 | 1. 退出码 `=== 0`；<br>2. 不因 lockfile 哈希/元数据误拦；<br>3. 与放行表一致。 |
| UT-SECRET-SCAN-14 | 干净 diff 放行后钩子可继续 qa-report | 前置：静态读 `pre-commit`；或集成：stub 扫描返回 0、stub `qa-report.sh` 记录是否被调用。 | 1. 扫描 0 之后控制流到达 `qa-report.sh`；<br>2. 扫描非 0 时 `qa-report.sh` 调用次数为 0；<br>3. 证明「之前检查」+ 短路顺序（与 UT-SECRET-SCAN-02 合取）。 |
| UT-SECRET-SCAN-15 | 不做：不并进 OSV / `vulnerability-report.yml` | 前置：读取 `.github/workflows/vulnerability-report.yml`（若存在）及本扫描脚本；检索 OSV / `osv-scanner` / 密钥规则交叉。 | 1. 密钥扫描实现**不**作为该 workflow 的 step 依赖，也不把 PEM/连接串规则写入 OSV 月报脚本；<br>2. PASS **不**要求改 `docs/vulnerability-report.md`；<br>3. 与 backlog「单独检查，不并进漏洞扫描」及 **不做**「并进 OSV」一致。 |
| UT-SECRET-SCAN-16 | 不做：不扫描 git 历史 / 不改写已入库密钥 | 前置：只读扫描脚本与测码；检索 `git log`/`git rev-list`/`filter-repo`/`bfg`。 | 1. 扫描输入仅为**暂存 diff**（或测码构造的等价文本），**无**遍历历史提交内容的必经路径；<br>2. 本表 PASS **不**要求 `git filter-repo` 清历史；<br>3. 与 **不做**「扫描 git 历史」「改写已入库的密钥」一致。 |
| UT-SECRET-SCAN-17 | 不做：不升级依赖；不让 `qa.yml` 因漏洞失败 | 前置：读取 `.github/workflows/qa.yml`；对照本项 diff（实现阶段）不得借 E13 升级 `package-lock` 或把 OSV 高危设为 `qa.yml` 失败条件。 | 1. E13 测码 / 实现 **不以**「升级 axios/tar 等依赖」为 PASS 条件；<br>2. `qa.yml` **不**因本项新增「依赖漏洞非 0 则失败」门禁；<br>3. 与 **不做**「升级依赖」「让 `qa.yml` 因漏洞失败」字面一致。 |
| UT-SECRET-SCAN-18 | residual：不要求检出混淆/编码秘密 | 前置：构造 `+const API_SECRET = Buffer.from('YWI=', 'base64').toString();` 或 `+const API_SECRET = ['a','b'].join('');`（无明文 ≥8 引号字面量、无 PEM、无 user:pass@ URL）。 | 1. 退出码 `=== 0`（允许漏过）；<br>2. **不得**以未拦截混淆秘密为本表 FAIL；<br>3. 与 residual「混淆或编码后的秘密…本项不清除」同向。 |
| UT-SECRET-SCAN-19 | 与 E11/E12 分界：本表不锁提交说明段落 | 前置：只读 §2.37 / §2.38 与 backlog E13。 | 1. PASS **不**要求改 `scripts/check-commit-msg.sh` 或 PR 提交说明 step；<br>2. `pre-commit` 仍**不**调用提交说明校验（E12 **不做**保持）；<br>3. 本表范围 = 暂存 diff 密钥扫描 + 钩子顺序 + 命中/放行 + 不做/residual。 |
| UT-SECRET-SCAN-20 | 删除行（`-`）中的旧秘密不拦 | 前置：diff 仅含删除行 `-const API_SECRET = "abcdefghijklmnop";`，无 `+` 新增命中行；路径非放行表。 | 1. 退出码 `=== 0`；<br>2. 只扫暂存**新增**内容（`+` / 新文件），不因清理旧明文而失败；<br>3. 与「检查暂存 diff」防泄漏目标一致（拦的是入库增量）。 |
| UT-SECRET-SCAN-21 | 规则注释点名 BEGIN 与 PRIVATE KEY 不拦 | 前置：非放行路径。A 整行 `#` 注释只点名这两个词、没有 `-----BEGIN`；B 非注释代码行同时含这两个词；C 整行 `#` 注释含 `-----BEGIN` 与 `PRIVATE KEY`。 | 1. A 退出码 `=== 0`；<br>2. B、C 退出码均 `!== 0`，且输出对应 `文件:行`；<br>3. 证明放行的是规则说明，不是注释里的私钥装甲头，也不是代码里的 PEM 标记。 |

### 2.40 qa-report 采集前后端行覆盖率并写入报告、不因比例失败（E14）（`tests/ops/qa-report-coverage.test.js` → `scripts/qa-report.sh` + `scripts/format-qa-report.js` + `backend/package.json` `test:coverage` + 前端 Vitest coverage 配置）

对应 **E14**（`docs/backlog.md` §E14；**硬口径**为**行覆盖率 Lines**，同次可报告 Branch/Stmts/Funcs）。完成标准：**做**——采集并写入报告两端可解析 Lines %，并可同表展示其它指标；比例高低不拦截；采集命令失败或无法解析 Lines 则门禁非 0。**不做**——因比例失败（E15/E16）；为凑比例改业务代码；把 E2E 算进覆盖率；对 Branch 做硬拦截（棘轮暂不做）。

**做**：

1. `scripts/qa-report.sh` 在组装临时 `results.json` / 调用 `format-qa-report.js` **之前**（或同一次报告生成路径内）执行后端与前端行覆盖率采集，捕获 stdout/stderr 与退出码，并写入 JSON 载荷（字段名可为 `backendCoverageCode`/`backendCoverageOutput` + `frontendCoverageCode`/`frontendCoverageOutput`，或解析后的 `backendLineCoveragePct`/`frontendLineCoveragePct`；须与 `format-qa-report.js` 读取名一致）。
2. **后端**：沿用 `backend/package.json` 的 `npm run test:coverage`（现网：`node --test --experimental-test-coverage --test-coverage-include=src/** --test-coverage-exclude=src/tests/** "src/tests/**/*.test.js"`）。覆盖范围 = `src/**`，**排除** `src/tests/**`；口径为**行**覆盖率（Node `--experimental-test-coverage` 的 line 汇总，或报告中显式标注「行 / line」）。
3. **前端**：Vitest 行覆盖率（`coverage.provider` 为 `v8`/`istanbul` 均可），`coverage.include`（或等价）只统计 `frontend/src`（如 `src/**/*.{ts,tsx,vue,js}`）；**不得**把 `e2e/**`、Playwright 用例计入 coverage include；不得用 `frontend npm test`（含 Playwright）冒充覆盖率命令。
4. `docs/qa_report.md` 生成结果中须同时出现**后端**与**前端**两个可解析的百分比数字（契约：各匹配可被正则抽出的 `N%` / `N.N%`，且上下文可区分 backend/frontend 或「后端/前端」标签；允许落在大盘表新列、独立「行覆盖率」小节或 JSON 旁路字段再渲染进 md）。
5. **比例高低都不得让门禁失败**：当 BE/FE/lint/db 等既有套件均为 PASS（或 db SKIP），仅覆盖率百分比为任意合法值（含 `0%`、`<60%`、`≥80%`、`100%`）时，`format-qa-report.js` / `qa-report.sh` 最终退出码 `=== 0`（未设 `QA_GATE=off`）。覆盖率**不得**作为 `hasBlockingFailure` 的 FAIL 源。
6. **采集命令本身跑不起来则失败**：后端 `test:coverage` 或前端 coverage 命令进程退出码 `!== 0`（命令缺失、配置错误、测试失败导致 coverage 未产出等），则对应套件记 `FAIL`，门禁退出码 `!== 0`（与现有测试 FAIL 裁决一致）。「比例低」≠「命令失败」。

**不做**：因覆盖率比例拦截（属 **E15** 历史 ≥60%、**E16** PR 新增 ≥80%）；为凑比例修改业务生产代码或缩小 include；把 Playwright / `e2e/**` 算进行覆盖率。

**residual**：历史行覆盖率前后端各 ≥60% 才拦截、PR 新增行 ≥80% 才失败——仍是 E15/E16；本表 PASS **不**要求、也**禁止**在 E14 实现里按比例 `exit 1`。禁止周扫描把 E15/E16 提前改成 `auto`（文档/队列操作，测码只锁「E14 门禁不读阈值」）。

**测法**：`node:test`；建议 `tests/ops/qa-report-coverage.test.js`。① 静态读 `scripts/qa-report.sh`、`scripts/format-qa-report.js`、`backend/package.json`、`frontend/package.json` / `frontend/vitest.config.*`（或实现新增的 coverage 配置文件）；② 用临时 `results.json` stub 覆盖率输出/退出码，调用 `format-qa-report.js` 断言 `docs/qa_report.md` 含两端可解析 `%` 且低比例不 `exit 1`；③ 注入采集命令非 0，断言门禁非 0；④ 禁止依赖真实全量前端 E2E、禁止为绿改业务源码。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-QA-COV-01 | `qa-report.sh` 在报告链路中执行后端 `npm run test:coverage` | 前置：读取仓库根 `scripts/qa-report.sh` 全文；对照现有步骤（backend `npm test`、backend lint、frontend `npm test`、`verify-db`、写 `results.json`、调 `format-qa-report.js`）。 | 1. 脚本在调用 `format-qa-report.js` **之前**存在对后端覆盖率的调用，形如 `(cd "$PROJECT_ROOT/backend" && npm run test:coverage)`（或等价先 `cd backend` 再 `npm run test:coverage`），且捕获 stdout/stderr 与退出码；<br>2. 该调用**不是**注释死代码；<br>3. 写入 `results.json` 的 payload **包含**后端覆盖率退出码与输出（或已解析的行覆盖率百分比字段），字段名与 `format-qa-report.js` 读取名一致。 |
| UT-QA-COV-02 | 后端 `test:coverage` 口径：`src/**` 含、`src/tests/**` 排除 | 前置：读取 `backend/package.json` 的 `scripts["test:coverage"]`（现网含 `--experimental-test-coverage --test-coverage-include=src/** --test-coverage-exclude=src/tests/**`）；若实现改走封装脚本，则静态读该脚本的 include/exclude。 | 1. 命令行或配置显式 include `src/**`（或规范化后等价覆盖 `backend/src` 业务文件）；<br>2. 显式 exclude `src/tests/**`（测试文件不计入覆盖分母/分子）；<br>3. FAIL：去掉 exclude 导致 `src/tests/**` 计入，或 include 缩到个别文件凑比例。 |
| UT-QA-COV-03 | `qa-report.sh` 执行前端 Vitest 行覆盖率采集 | 前置：读取 `scripts/qa-report.sh`；对照 `frontend/package.json` scripts 与 Vitest coverage 配置（`vitest.config.*` 或实现新增的 coverage 专用 script，如 `test:coverage` / `vitest run --coverage`）。 | 1. 脚本在 `format-qa-report.js` 之前存在前端覆盖率调用（`cd frontend` + coverage 相关 npm script / `vitest … --coverage`），并捕获退出码与输出；<br>2. **不是**仅复用 `npm test`（`vitest run && playwright test`）而不开 coverage；<br>3. `results.json` 含前端覆盖率退出码/输出或已解析百分比字段，与 format 脚本字段名一致。 |
| UT-QA-COV-04 | 前端覆盖范围只统计 `frontend/src`，不含 e2e | 前置：读取前端 Vitest coverage 配置（`coverage.include` / `coverage.exclude` / `test.exclude`）；对照目录 `frontend/src` 与 `frontend/e2e`（或仓库内 Playwright 用例目录）。 | 1. coverage include 限定在 `src/**`（相对 frontend 根）或等价只含 `frontend/src` 下源文件；<br>2. `e2e/**`（及 Playwright 规格文件）出现在 coverage exclude，或根本不在 include 内；<br>3. FAIL：`coverage.include` 含 `e2e/**`，或把 E2E 跑通率当成行覆盖率写入报告。 |
| UT-QA-COV-05 | 报告写入后端与前端两个可解析的行覆盖率百分比 | 前置：构造临时 `results.json`：既有 BE/lint/FE/db 均为 PASS；注入可解析的覆盖率输出（或直接注入 `backendLineCoveragePct: 72.5`、`frontendLineCoveragePct: 61` 等，两端均 ≥60 以免触发 UT-QA-COV-GATE-*）；调用 `format-qa-report.js`；读取生成的 `docs/qa_report.md`（或测试隔离写出的等价报告路径）。 | 1. 报告正文同时出现后端与前端两个百分比（各匹配 `/\d+(?:\.\d+)?%/`）；<br>2. 两端数字可被标签/表头区分（含「后端」/「frontend」/ `backend` 等可判定上下文，不得两行无法分辨归属）；<br>3. 文案或表头体现**行**覆盖率（「行覆盖率」/ `line` / `Lines` 之一），不得仅写分支/语句却声称满足 E14。 |
| UT-QA-COV-17 | 报告同表写出 Branch/Stmts/Funcs；硬裁决仍只认 Lines；暂不做 Branch 棘轮 | 前置：`backendCoverageOutput` 为 Node `all files \| line \| branch \| funcs`；`frontendCoverageOutput` 为 Vitest summary（Statements/Branches/Functions/Lines）；无预解析 `*LineCoveragePct`；两端 Lines 汇总均 ≥60（如后端 `70.28`、前端 `Lines : 61.96%`），Branch/Funcs 取任意值；调用 `format-qa-report.js`。 | 1. 报告 §1.1 表头含 Lines（主）与 Branch/Stmts/Funcs；<br>2. 两端可区分写出解析到的多指标（后端无 Stmts 时允许 `—`）；<br>3. 退出码 `=== 0`（多指标比例不拦截）；<br>4. `format-qa-report.js` **不**对 `branchPct` 做 40/50 阈值比较（Branch 棘轮暂不做）。 |
| UT-QA-COV-06 | Lines ≥60% 时 Branch/Stmts/Funcs 再低也不单独拦截 | 前置：BE/lint/FE/db（或 db SKIP）均为 PASS；后端 Lines `62%`、Branch `5%`、Funcs `8%`；前端 Lines `60%`、Branch `3%`、Stmts `20%`、Funcs `4%`；未设 `QA_GATE=off`；调用 `format-qa-report.js`（或 stub 后的门禁段）。 | 1. 进程最终退出码 `=== 0`；<br>2. 覆盖率套件**不得**被标为 `status === 'FAIL'` 并进入 `hasBlockingFailure`；<br>3. 报告 §1.1 仍写出两端 Lines 与上述低 Branch/Stmts/Funcs（可解析）；与 UT-QA-COV-GATE-07 合取。 |
| UT-QA-COV-07 | 行覆盖率高于门槛时门禁仍只由既有套件裁决 | 前置：同 UT-QA-COV-06 结构；后端 stub `95%`、前端 stub `88%`；其它套件 PASS。 | 1. 退出码 `=== 0`；<br>2. **不得**因「比例高」额外改写准出逻辑或要求 E16 diff 门槛；<br>3. 证明高低比例对称：都不单独决定 GATE_CODE。 |
| UT-QA-COV-08 | 后端覆盖率采集命令非 0 → 门禁失败 | 前置：其它套件 PASS；`backendCoverageCode`（或等价）`!== 0`，输出可为「command not found」/测试失败摘要；未设 `QA_GATE=off`；调用 format / 门禁段。 | 1. 最终退出码 `!== 0`；<br>2. 裁决将「后端覆盖率采集」标 `FAIL`（或并入可阻断套件列表）；<br>3. 报告/stderr 可区分是**采集失败**而非「比例过低」；证明「采集命令本身跑不起来则失败」。 |
| UT-QA-COV-09 | 前端覆盖率采集命令非 0 → 门禁失败 | 前置：其它套件 PASS；前端 coverage 退出码 `!== 0`（缺 `@vitest/coverage-*`、配置非法、vitest 非 0 等）；调用 format / 门禁段。 | 1. 最终退出码 `!== 0`；<br>2. 前端覆盖率采集记 `FAIL` 并阻断；<br>3. 与 UT-QA-COV-08 对称；不得被 FE 单测 PASS 掩盖为整体 0。 |
| UT-QA-COV-10 | 覆盖率输出缺失百分比但命令 exit 0 时的契约 | 前置：覆盖率命令退出码 `=== 0`，但 stdout 无法解析出 `N%`（空输出或无 line 汇总）；其它套件 PASS。 | 1. 实现须二选一且测码锁定：**A)** 视为采集失败 → 门禁非 0，报告注明无法解析；或 **B)** 仍 exit 0，但报告明确写出「未解析/N/A」且**不得**伪造 `0%` 冒充已采集成功却又按比例拦截；<br>2. 禁止静默当作「比例 0 → E15 失败」；<br>3. 选定分支须在断言注释写明，避免实现漂移。 |
| UT-QA-COV-11 | 比例裁决只限 Lines 历史 60%，不含 diff 80% / 非 Lines 指标 | 前置：静态检索 `format-qa-report.js` / `qa-report.sh` 中对覆盖率数值的比较与 `exit 1` 路径。 | 1. 仅存在对 **Lines**（`linePct`）与常量 `60` 的阈值比较；<br>2. **不**存在对 `branchPct` / `stmtsPct` / `funcsPct` 的阈值比较，**不**存在「新增行 &lt; 80% → 非 0」的 diff 裁决（该门槛属 E16 / §2.40 之外）；<br>3. UT-QA-COV-06 与本行合取证明非 Lines 指标不决定 GATE_CODE。 |
| UT-QA-COV-12 | 不做：不把 E2E 算进行覆盖率 | 前置：对照 UT-QA-COV-04；读取 `qa-report.sh` 覆盖率命令行；确认未对 Playwright 报告做 line-rate 解析写入「前端行覆盖率」。 | 1. 前端行覆盖率数字来源为 Vitest coverage summary（或 v8/istanbul 报告），**不是** `playwright test` 的 passed/failed 比率；<br>2. 脚本**不得**要求先跑 E2E 才写出前端行覆盖率；<br>3. 与 backlog **不做**「把 E2E 算进行覆盖率」一致。 |
| UT-QA-COV-13 | 不做：不为凑比例改业务代码 / 缩小 include | 前置：只读 backlog E14 **不做**；本表测码只断言脚本与配置，不修改 `backend/src` / `frontend/src` 业务文件。 | 1. PASS **不**以「删除难测模块 / 把 include 缩成单文件」为条件；<br>2. UT-QA-COV-02/04 的 include/exclude 与仓库约定一致即可；<br>3. 测码禁止借 E14 提交业务功能改动。 |
| UT-QA-COV-14 | 采集用例不读队列状态、diff 80% 裁决不内联在采集/报告脚本与工作流里 | 前置：静态读 `scripts/qa-report.sh`、`scripts/format-qa-report.js`、`.github/workflows/qa.yml`。 | 1. 三处均**不**读取 `docs/backlog.md` 队列状态；<br>2. `qa-report.sh` / `format-qa-report.js` **不**含 PR diff 新增行覆盖率（80%）的计算或 `exit 1`；`qa.yml` 不内联 `git diff` 与 80 比较，diff 门槛只经独立脚本调用（见 §2.62 `UT-DIFF-COV-*`）；<br>3. 历史 Lines 60% 门槛的断言见 UT-QA-COV-GATE-*。 |
| UT-QA-COV-15 | 与 A82 lint 门禁共存：覆盖率采集不取代 lint | 前置：静态读 `qa-report.sh`；对照 §2.16 `UT-QA-LINT-*`。 | 1. backend `npm run lint` 调用仍在；<br>2. 覆盖率步骤为**新增**采集，不删除 lint / 既有 `npm test` 门禁；<br>3. lint error → 非 0 的契约保持（可由 UT-QA-LINT-02 回归，本行只断言覆盖率未移除 lint）。 |
| UT-QA-COV-16 | 既有测试 FAIL 时门禁仍非 0（覆盖率数字不放行） | 前置：`backendCode !== 0`（或 frontend/lint FAIL）；覆盖率两端均为 `99%` 且采集 exit 0；未设 `QA_GATE=off`。 | 1. 最终退出码 `!== 0`；<br>2. 高覆盖率**不得**掩盖测试/lint FAIL；<br>3. 证明覆盖率只写入报告，不改变既有 `hasBlockingFailure` 语义。 |

### 2.41 部署文档 §3 环境变量名与代码及 `.env.example` 三方一致（E17）（`tests/ops/deployment-env-doc.test.js` → 只读 `docs/deployment-and-operations.md` §3 + `backend/.env.example` + `frontend/.env.example` + 前后端源码 env 引用）

对应 **E17**（`docs/backlog.md` §E17；E1「文档」只锁 `docs/deployment-and-operations.md` §3）。回归点：部署白皮书 §3「生产环境变量清单」表格第一列与运行时读取名、两端 `.env.example` 键漂移时，运维按文档配置会漏项或配错名，且门禁此前**无**单测拦截。完成标准：**做**——单测锁 §3 表第一列名字；表中每个名字必须在后端 `process.env.<名>` 或前端 `import.meta.env.<名>` 出现（`VITE_` 前缀**只查前端**）；`backend/.env.example` 与 `frontend/.env.example` 里的键必须出现在该节的表中；缺任一侧则测试失败；允许补表或补 example 使测试变绿，**不得**删掉代码里仍在读的变量来凑通过。**不做**——改 `docs/security-ai-guard.md`（**S8/S11/S14**）；对齐散文、架构图或 Nginx 段落；新增环境变量。**residual**——两份 `.env.example` 都没有的内部开关不要求进表。

**做**：

1. 按 ATX 切出 `docs/deployment-and-operations.md` 的 `## 3.`（标题含「生产环境变量」即可）至下一同级 `## `（现网为 `## 4.`）为 **§3 文本**；只在该切片内解析 Markdown 表格。
2. **表 → 名**：§3 内每张表取**第一列**单元格；抽出形如 `` `PORT` `` / `` `VITE_API_BASE_URL` `` 的环境变量标识符（`[A-Z][A-Z0-9_]*`，允许 `VITE_` 前缀）；去重得到集合 `T`。表头行（「配置项」「环境变量」等）不计为名。
3. **表 → 代码**：对 `T` 中每个名字 `N`：若 `N` 以 `VITE_` 开头，则须在 `frontend/src/**`（`.ts`/`.tsx`/`.vue`/`.js`）源码中出现 `import.meta.env.N`（或 `import.meta.env['N']` 等价字面）；**不得**仅因后端出现同名字符串而 PASS。若 `N` **不以** `VITE_` 开头，则须在后端业务源码（`backend/src/**`，**排除** `backend/src/tests/**`；可另含生产会读 env 的 `backend/scripts/**`，但测码注释须写明扫描根）出现 `process.env.N`（或 `process.env['N']` 等价字面）。缺任一名 → 该用例失败，失败信息须点名缺失的 `N`。
4. **example → 表**：解析 `backend/.env.example` 与 `frontend/.env.example`：非空、非 `#` 注释行，取 `KEY=...` 的 `KEY`（`^[A-Z][A-Z0-9_]*`）；分别得集合 `B`、`F`。每个 `k ∈ B ∪ F` 必须属于 `T`；缺任一侧（example 有、表无）→ 失败，失败信息点名缺失键与来源文件。
5. **缺任一侧则失败**：上述「表→代码」与「example→表」任一方向不满足，整组相关 `it()` 失败（与 backlog「缺任一侧则测试失败」字面一致）。
6. **修法约束（断言向）**：本表 PASS **允许**实现阶段通过**补 §3 表行**或**补 `.env.example` 键**使绿；**禁止**以「删除/注释掉仍被业务读取的 `process.env.*` / `import.meta.env.*`」作为使测试变绿的手段——测码对「代码仍读取但被从表与 example 双侧抹掉」的情形，以 residual 与 UT-DOC-DEPLOY-12 分界，不得把删代码读当成合法修复路径写进预期。

**不做**：改 `docs/security-ai-guard.md`；对齐 §1 架构图、§2/§4 Nginx、§5 PM2、§6 `static-server.js` 字典等非 §3 段落的散文措辞；为通过本表而在业务代码中**新增**此前不存在的环境变量读取。

**residual**：仅出现在代码、但**两份** `.env.example` 都未列出的内部开关（如调试用 `AI_GUARD_DEBUG`）**不要求**进入 §3 表；本表不得以「代码有读、表无该名」单独判 FAIL（除非该名已在某张 `.env.example` 中，则走 example→表）。

**测法**：`node:test`；建议文件 `tests/ops/deployment-env-doc.test.js`。① `fs.readFileSync` 仓库根 `docs/deployment-and-operations.md`、`backend/.env.example`、`frontend/.env.example`（UTF-8）；② 切 §3、解析表第一列与 example 键；③ 用 `fs`/`glob` 扫后端/前端源码字符串做 `process.env.` / `import.meta.env.` 子串或正则命中（禁止启动 Express / Vite / 连 Redis / 发 HTTP 作为本表 PASS）；④ 可用临时夹具字符串单测解析函数，但对仓库真实三文件的集成断言至少覆盖「现网 §3 ∩ example ∩ 代码」主路径。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-DEPLOY-01 | 部署文档存在且可切出 §3 | 前置：读取仓库根 `docs/deployment-and-operations.md`（UTF-8）；按 ATX 定位以 `## 3.` 开头且标题含「环境变量」的节，截取至下一同级 `## ` 之前。 | 1. 文件存在且非空；<br>2. §3 切片长度 &gt; 0，且**不**包含下一节标题行（现网不得把 `## 4.` Nginx 正文算进切片）；<br>3. 切片内至少出现一处 Markdown 表格分隔行（`\|` + `---`）。 |
| UT-DOC-DEPLOY-02 | §3 表格第一列可解析出环境变量名集合 `T` | 前置：同 UT-DOC-DEPLOY-01 的 §3 切片；解析其中所有 Markdown 表；取每行第一列。 | 1. 第一列可抽出至少 1 个匹配 `/^[A-Z][A-Z0-9_]*$/` 的名字（现网后端表含 `PORT`、`OPENAI_API_KEY` 等）；<br>2. 表头「配置项」「环境变量」「必填」等中文/非标识符单元格**不**进入 `T`；<br>3. 名字去重；允许单元格带反引号 `` `NAME` ``，解析后为裸 `NAME`。 |
| UT-DOC-DEPLOY-03 | 非 `VITE_` 表名须出现 `process.env.<名>` | 前置：由 UT-DOC-DEPLOY-02 得 `T`；过滤出不以 `VITE_` 开头的名字集合 `T_BE`；扫描 `backend/src/**`（排除 `backend/src/tests/**`）源码文本。 | 1. 对每个 `N ∈ T_BE`，至少一处出现 `process.env.N` 或 `process.env['N']` / `process.env["N"]`；<br>2. 若某 `N` 全库业务源码零命中 → 该 `it` 失败，断言消息含精确缺失名 `N`；<br>3. **不得**用注释里的口头提及（无 `process.env` 访问形）冒充命中——须匹配访问形。 |
| UT-DOC-DEPLOY-04 | `VITE_` 表名只查前端 `import.meta.env.<名>` | 前置：`T_FE = { N ∈ T \| N 以 VITE_ 开头 }`；扫描 `frontend/src/**`（`.ts`/`.tsx`/`.vue`/`.js`）。 | 1. 若 `T_FE` 非空：每个 `N` 须出现 `import.meta.env.N` 或 `import.meta.env['N']` / `import.meta.env["N"]`；<br>2. 仅在后端字符串/文档中出现同名**不足以** PASS；<br>3. 若实现阶段 §3 尚无任何 `VITE_` 行：本行对「集合为空」不强制 FAIL，但与 UT-DOC-DEPLOY-07 合取——`frontend/.env.example` 键进表后本行必须开始生效。 |
| UT-DOC-DEPLOY-05 | `backend/.env.example` 每个键 ∈ `T` | 前置：解析 `backend/.env.example`：跳过空行与整行 `#` 注释；对 `KEY=VALUE` 行取 `KEY`（`/^[A-Z][A-Z0-9_]*$/`）得集合 `B`；对照 `T`。 | 1. 每个 `k ∈ B` 满足 `k ∈ T`；<br>2. 若存在 `k ∈ B \ T` → 失败，消息含 `k` 与路径 `backend/.env.example`；<br>3. 证明 example→表方向；修法为补 §3 表（或从 example 移除该键，但不得违反「代码仍在读则不得删代码读」——删 example 键仅当确认非运维交付项，且 residual 允许其不进表）。 |
| UT-DOC-DEPLOY-06 | `frontend/.env.example` 每个键 ∈ `T` | 前置：同 UT-DOC-DEPLOY-05 算法解析 `frontend/.env.example` 得 `F`；对照 `T`。 | 1. 每个 `k ∈ F` 满足 `k ∈ T`；<br>2. 若存在 `k ∈ F \ T` → 失败，消息含 `k` 与 `frontend/.env.example`；<br>3. 现网若 §3 仅有后端表而无前端 `VITE_*` 行，则本行应对现网 `F`（如 `VITE_API_BASE_URL`、`VITE_AI_CLIENT_SECRET` 等）报缺失，直到补表。 |
| UT-DOC-DEPLOY-07 | example→表与表→代码同时满足（主路径合取） | 前置：一次性加载 §3、`B`、`F`、源码扫描结果；在仓库真实文件上跑完整校验函数（非仅夹具）。 | 1. `B ∪ F ⊆ T`；<br>2. `T` 中每个名字按 UT-DOC-DEPLOY-03/04 规则在对应端代码命中；<br>3. 任一侧失败则本 `it` 失败；与 backlog「缺任一侧则测试失败」一致。 |
| UT-DOC-DEPLOY-08 | 夹具：表有名但代码无读 → 失败 | 前置：单元测解析/校验纯函数；构造 `T' = {'NOT_A_REAL_ENV_VAR_XYZ'}`（非 `VITE_`），源码扫描语料不含 `process.env.NOT_A_REAL_ENV_VAR_XYZ`；example 集合为空或子集。 | 1. 校验返回失败 / 抛断言；<br>2. 错误信息含 `NOT_A_REAL_ENV_VAR_XYZ`；<br>3. 证明表→代码缺侧可独立检出（不依赖真实仓库变红）。 |
| UT-DOC-DEPLOY-09 | 夹具：example 有键但表无 → 失败 | 前置：构造 `T' = {'PORT'}`（或任意非空合法子集）；`B' = {'PORT','ORPHAN_EXAMPLE_KEY_XYZ'}`；代码语料对 `PORT` 命中。 | 1. 校验失败；<br>2. 错误信息含 `ORPHAN_EXAMPLE_KEY_XYZ`；<br>3. 证明 example→表缺侧可独立检出。 |
| UT-DOC-DEPLOY-10 | 夹具：`VITE_` 名不得用后端 `process.env` 冒充 | 前置：`T' = {'VITE_FAKE_ONLY'}`；后端语料含 `process.env.VITE_FAKE_ONLY`；前端语料**无** `import.meta.env.VITE_FAKE_ONLY`。 | 1. 校验失败；<br>2. 不得因后端命中而 PASS；<br>3. 与契约「`VITE_` 前缀只查前端」字面一致。 |
| UT-DOC-DEPLOY-11 | 扫描范围不含把测试文件当唯一命中源 | 前置：对某真实 `N ∈ T_BE`，若业务 `backend/src`（非 tests）已有 `process.env.N` 则本行作对照；另构造夹具：仅 `backend/src/tests/foo.test.js` 含 `process.env.ONLY_IN_TEST_ENV`，业务源码无。 | 1. `ONLY_IN_TEST_ENV` 若进入 `T` 则表→代码应失败（测试文件命中不算）；<br>2. 真实业务已读变量不因「tests 里也有」而重复计分要求；<br>3. 防止靠测试夹具字符串伪装生产配置契约。 |
| UT-DOC-DEPLOY-12 | 修法：允许补表/补 example，禁止删代码读凑绿 | 前置：只读 backlog E17「允许补表或补 example…不得删掉代码里仍在读的变量」；本表预期与测码注释。 | 1. PASS **不**要求、也**不允许**把「删除业务源码中的 `process.env.N`」列为使本表变绿的合法步骤；<br>2. 合法修法仅：**补 §3 表第一列**、**补对应 `.env.example` 键**，或去掉 example 中确非交付的键（且代码若仍读该键则走 residual，不要求进表）；<br>3. 与「新增环境变量」**不做**分界：补的是文档/example 对齐，不是新造运行时开关。 |
| UT-DOC-DEPLOY-13 | 不做：不改 `docs/security-ai-guard.md` | 前置：只读 backlog E17 **不做**；对照 §2.33 / §2.36 / §2.45；本表测码文件列表。 | 1. 本表读取文件集合**不包含** `docs/security-ai-guard.md` 作为必改/必断言对象；<br>2. PASS **不**要求改 S8/S11/S14 文档措辞；<br>3. 与 UT-DOC-GUARD-* / UT-DOC-QUOTA-* / UT-DOC-MONTH-* 分界：那些 ID 锁 AI 防护白皮书，本表只锁部署文档 §3。 |
| UT-DOC-DEPLOY-14 | 不做：不对齐散文 / 架构图 / Nginx / §6 字典 | 前置：同文档中 `## 1.` / `## 2.` / `## 4.` / `## 6.` 切片；本表只解析 §3 表名。 | 1. PASS **不**要求 §1 架构图、§4 Nginx、§6 `static-server.js` 环境变量字典与代码一致；<br>2. §6 表中多出的名**不**自动并入 `T`，也**不**因未进 §3 而失败；<br>3. 本表**不**断言 §3 说明列散文、默认值示例字符串与代码默认值逐字相等（只锁**变量名**）。 |
| UT-DOC-DEPLOY-15 | 不做：不要求业务代码新增环境变量 | 前置：只读 backlog E17 **不做**「新增环境变量」。 | 1. PASS **不**以「在 `ai-guard.js` / `llm.js` 等新增 `process.env.NEW_*` 读取」为条件；<br>2. 若表或 example 出现代码从未读取的名 → 应按表→代码失败，修法是改表/example 而非强行加读取（除非产品另开条目）；<br>3. 与「补 example」合取时：补进 example 的键必须已是代码在读或即将仅作文档暴露且同步补代码读——本项仍禁止无产品契约地新增。 |
| UT-DOC-DEPLOY-16 | residual：两份 example 都没有的内部开关不要求进表 | 前置：选一代码中存在、但 `B ∪ F` 均不含的内部名（现网候选如 `AI_GUARD_DEBUG`，以扫描实值为准；若现网已进 example 则改用测码夹具名 `INTERNAL_ONLY_SWITCH`）；`T` 亦不含该名。 | 1. 完整校验（仓库主路径）**不得**仅因「代码有读、§3 无该名」而失败；<br>2. 一旦该名出现在任一 `.env.example`，则必须 ∈ `T`（回归 UT-DOC-DEPLOY-05/06）；<br>3. 与 residual 字面一致。 |
| UT-DOC-DEPLOY-17 | `.env.example` 解析忽略注释与空行 | 前置：夹具文件内容含空行、`# PORT=ignore`、合法行 `PORT=3000`、无 `=` 的垃圾行。 | 1. 解析结果含 `PORT`，**不含**从纯注释行抽出的键；<br>2. 无 `=` 行不产生键；<br>3. 值中含 `#` 不影响键名（如 `JWT_SECRET=abc#def` → 键仍为 `JWT_SECRET`）。 |
| UT-DOC-DEPLOY-18 | §3 范围：不得把 §4/§6 表误并入 `T` | 前置：完整文档含 §4 Nginx 与 §6 静态服变量表；校验函数仅吃 §3 切片。 | 1. `T` **不**因 §6「全量环境变量字典」而自动膨胀；<br>2. 人为把 §6 某名（若与 example 无关）排除在 §3 外时，只要其不在 `B ∪ F`，主路径不因「§6 有、§3 无」失败；<br>3. 证明锁约边界 = **仅 §3**。 |
| UT-DOC-DEPLOY-19 | 与 E13/E14 分界：本表不锁密钥扫描或覆盖率门禁 | 前置：只读 §2.39 / §2.40 与 backlog E17。 | 1. PASS **不**要求改 `.githooks/pre-commit` 密钥规则或 `qa-report.sh` 覆盖率；<br>2. 本表范围 = 部署文档 §3 变量名 ↔ 代码 ↔ `.env.example`；<br>3. 不得以 E13/E14 的 PASS/FAIL 替代本表。 |
| UT-DOC-DEPLOY-20 | 失败信息可判定：点名缺失侧与标识符 | 前置：触发 UT-DOC-DEPLOY-08 或 09 同类失败（夹具）。 | 1. 断言错误字符串同时可区分方向（「表中有但代码无」vs「example 有但表无」语义子串或枚举码）；<br>2. 含具体缺失标识符；<br>3. 便于下一阶段 `it()` 与 CI 日志无人值守定位。 |


### 2.49 流程飞轮：运行记录与流程队列决策（`tests/ops/process-decide.test.js` → `scripts/automation/process-decide.js` / `lib/run-record.sh`）

日修与周扫描的失败记在 `logs/automation-runs.ndjson`（不入库）。`process-decide.js` 只改 `docs/process-backlog.md`：同一原因在最近 20 条计次记录里达到 3 次，才追加 `assist` 或降低已有项优先级；次数没有下降则写待决，不再降低同一项。`ok` 与 `empty_queue` 不计。**F11**（§2.51 `UT-LOG-PARSE-*`）另做 NDJSON+cron → 提案对象纯函数，**不**写盘、**不**改本表阈值。**F12**（§2.52 `UT-LOG-WRITE-*`）消费 F11 提案落盘 process-backlog 的 assist/待决，**禁止**降优先级、**禁止**标 `auto`，不得替代本表「满 3 次」门槛。**F13**（§2.53 `UT-LOG-CLI-*`）提供串联 F11+F12 的 CLI/`--dry-run`/可选 cron 壳，与本表 decide 入口**并存**，不得冒充 `daily-fix`/`weekly-scan` 计次。`it()` 标题须含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-PROCESS-01 | 未达 3 次不改流程队列 | 两条 `qa_failed` 加一条 `ok`，空流程队列。 | `action === 'none'`，队列原文不变。 |
| UT-PROCESS-02 | 满 3 次追加 assist | 三条 `qa_failed`，空流程队列。 | 追加 `| P1 | fix | qa_failed | assist | todo | 10 |`，状态记下 `countAtAction === 3`。 |
| UT-PROCESS-03 | 次数没下降写待决 | 先满 3 次生成 P1，再喂 4 次同一原因。 | 待决含「次数没有下降」；P1 仍是 `assist` 且优先级仍为 10；不出现 `auto`。 |
| UT-PROCESS-04 | 记录脚本写出一行 | 调用 `automation_classify_message` 与 `automation_record`；**必须** `AUTOMATION_NOTIFY_DISABLE=1`（禁止读本机 SMTP 发真信）。 | 空队列文案归为 `empty_queue`，缺契约归为 `contract_missing`；NDJSON 含 `kind`、`taskId`、`reason`、`exitCode`、`prOpened`、`qaPassed`；输出含禁用发信提示且**无**「已发送通知邮件」。 |

### 2.50 拆条双评裁决（`tests/ops/split-review.test.js` → `scripts/automation/lib/split-review.js`）

对应自制飞轮「拆条」环（见 `docs/automation-harness.md`）：提案人不计票；评 A/B 计票；**2/2 PASS** 才采纳。`parseReviewerOutput` / `decideSplitRound` 锁格式与动作。`it()` 标题须含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-SPLIT-01 | 解析 PASS | 输出含 `VERDICT: PASS`。 | `verdict === 'PASS'`，`failCodes` 为空。 |
| UT-SPLIT-02 | 解析 FAIL 与条款号 | `VERDICT: FAIL` 且 `FAIL_CODES: 1, 4`。 | `verdict === 'FAIL'`，`failCodes` 含 1 与 4。 |
| UT-SPLIT-03 | PASS 与失败条款矛盾 | `CHECK-2: FAIL` 且 `VERDICT: PASS`。 | 按 `FAIL` 处理，`failCodes` 含 2。 |
| UT-SPLIT-04 | 双评 PASS → adopt | 两评均为 PASS，`revisionUsed=false`。 | `action === 'adopt'`。 |
| UT-SPLIT-05 | 一过一否未改版 → revise | 一评 PASS、一评 FAIL，尚未改版。 | `action === 'revise'`。 |
| UT-SPLIT-06 | 改版后仍非 2/2 → reject | `revisionUsed=true` 且仍非双 PASS。 | `action === 'reject'`。 |
| UT-SPLIT-07 | 未知结论不当 PASS | 一评无 `VERDICT`、一评 PASS。 | `action === 'revise'`（不得 adopt）。 |
| UT-SPLIT-08 | CHECK-6 否决乱标 low | 评委输出 `CHECK-6: FAIL` 与 `FAIL_CODES: 6`。 | `verdict === 'FAIL'` 且 `failCodes` 含 `6`。 |

### 2.51 流水线日志解析：NDJSON + 近日 cron 摘要 → reason 聚类提案（F11）（`tests/ops/process-log-parse.test.js` → `scripts/automation/` 可单测纯函数；可与未来 CLI 同文件导出）

对应 **F11**（`docs/backlog.md` §F11；父项 **F1** 已拆）。现状：日修/周扫描结局已写入 `logs/automation-runs.ndjson`（§2.49 `UT-PROCESS-04`），`process-decide.js` 按「最近 20 条满 3 次」改 `process-backlog`；**尚无**「读 NDJSON + 近日 cron 日志 → 产出提案对象、且自身不写盘」的解析纯函数。完成标准：**做**——新增可单测解析纯函数；**不做**写 markdown / 改 decide 阈值 / 读业务审计 / 发信 / 改日修选单；落盘与 CLI 属 **F12/F13**。

**做**：

1. 在 `scripts/automation/` 存在可 `import`/`require` 的纯函数（契约建议名 `analyzePipelineLogs` / `clusterReasonProposals`，实现若用别名须在测码注释写明；允许与未来 F13 CLI 同文件导出）。签名接受至少：`ndjsonText: string`（样例 `automation-runs.ndjson` 全文或多行 NDJSON）、`cronLogText: string`（近日 `*cron*.log` 片段，可多文件拼接）。**禁止**在函数体内 `fs.writeFile` / `appendFile` / 改写任意 `.md`。
2. 按记录的 `reason` 字段聚类（同一 `reason` 合并为一条提案）；产出**数组**，每项为提案对象，字段至少：
   - `reason`：非空字符串（与源记录一致）；
   - 一句话现象：非空字符串（可附截断摘录；字段名以实现为准，如 `summary` / `phenomenon`，测码注释写明）；
   - `level`：精确为 `'assist'` 或 `'pending'`（字符串全等）；
   - 推荐动作：非空一句（字段名如 `recommendation` / `actionHint`，测码注释写明）。
3. **忽略**（不产生提案、不计入聚类分子）`reason` ∈ {`ok`, `empty_queue`, `already_running`, `dry_run`, `cancelled`}（与 `process-decide.js` 的 `IGNORED_REASONS` 对齐；本函数**不**要求满 3 次才提案，亦**不**改 decide 的 `limit`/`threshold`）。
4. 摘录须有**硬上限**（契约建议 ≤ 200 字符；实现常量名/数值须在测码注释写明且为有限正整数）。超长 cron/NDJSON 相关摘录被截断后长度 `<=` 该上限；不得把整份超大日志原样塞进提案字段。
5. **跳过疑似密钥/连接串行**：若某日志行变量名含 `PASSWORD` / `SECRET` / `TOKEN` / `API_KEY`（大小写不敏感子串），**或** URL 含用户口令形态（`://`…`:`…`@`），则该行**整行丢弃**，不得出现在任一提案的摘录/现象字符串中。
6. 夹具下对返回数组做全量扫描：任意提案的 `level` **从不**等于 `'auto'`；亦不得出现 `| auto |` 字面量（本阶段不写 md，但对象序列化/字段值亦禁 `auto` 分级）。

**不做**：写入任何 markdown（含 `docs/process-backlog.md` / `docs/backlog.md`）；改 `process-decide.js` 的计次窗口、阈值或状态文件读写；读 `ai_audit_logs`（属 **F2**）；发邮件；改 `daily-fix.sh` 选单逻辑。

**residual**：提案落盘见 **F12**（§2.52 `UT-LOG-WRITE-*`）；可执行 CLI/cron 壳见 **F13**（§2.53 `UT-LOG-CLI-*`）；本机任务计划挂载见 **F14**。本表**不得**以「未写 process-backlog」「未提供 CLI」为 FAIL。

**测法**：`node:test` + `node:assert/strict`；建议 `tests/ops/process-log-parse.test.js`。① 用内存字符串夹具调用纯函数，禁止依赖真实 `logs/` 脏文件（可用 `AUTOMATION_RUN_FILE` 无关的临时字符串）；② stub/`mock` `fs.writeFileSync`/`fs.appendFileSync`（若实现误引用）断言调用次数为 0，或静态确认导出函数体无写盘 API；③ 对照只读 `scripts/automation/process-decide.js` 的 `IGNORED_REASONS` 集合与阈值常量，本项测码**不**修改该文件；④ 禁止真实发信、禁止读 SQLite `ai_audit_logs`、禁止改 `daily-fix.sh`。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-LOG-PARSE-01 | 纯函数可对内存 NDJSON+cron 文本产出提案数组 | 前置：构造合法 NDJSON 两行（`reason: 'qa_failed'`、`kind: 'daily-fix'`）+ 短 cron 片段含同一失败摘要；调用解析纯函数（不传文件路径，或路径参数可省略）。 | 1. 返回值为数组且 `length >= 1`；<br>2. 首项（或唯一 `qa_failed` 项）含非空 `reason === 'qa_failed'`、非空现象句、非空推荐动作句、`level` ∈ {`'assist'`,`'pending'`}；<br>3. 调用过程**零次**写盘（无新建/改写 `.md`；若 stub `fs.*Sync` 写接口则调用次数为 0）。 |
| UT-LOG-PARSE-02 | 夹具下提案 `level` 从不含 `auto` | 前置：夹具混合 ≥3 种非忽略 `reason`（如 `qa_failed`、`dirty_worktree`、`agent_auth`）及可选 cron 噪音行；调用纯函数。 | 1. 对返回数组每一项断言 `level` 精确为 `'assist'` 或 `'pending'`（集合外一律 FAIL）；<br>2. **零**项满足 `level === 'auto'`；不得存在其它分级字段取值为 `'auto'`；<br>3. 与 backlog「禁 auto」「level 仅为 assist 或 pending」字面一致（现象文案中偶然出现英文词 `automation` 不构成 FAIL）。 |
| UT-LOG-PARSE-03 | 同 `reason` 聚类稳定（多行合并为一条） | 前置：NDJSON 含 4 行同一 `reason: 'qa_failed'`（可夹杂不同 `ts`/`taskId`）+ 1 行 `reason: 'fetch_failed'`；无忽略 reason。 | 1. 返回数组中 `reason === 'qa_failed'` 的提案**恰好 1** 条；`fetch_failed` 恰好 1 条；总提案数 `=== 2`（或仅含这两类）；<br>2. 对同一夹具连续调用 2 次，两次数组按 `reason` 排序后深相等（聚类稳定，不因 Map 遍历抖动改序——若实现无排序，测码对拷贝按 `reason` localeCompare 后再比）；<br>3. `qa_failed` 现象/摘录可反映多次出现，但不得输出 4 条独立提案。 |
| UT-LOG-PARSE-04 | 忽略 ok / empty_queue / already_running / dry_run / cancelled | 前置：NDJSON 五行分别 `reason` 为 `ok`、`empty_queue`、`already_running`、`dry_run`、`cancelled`（`kind` 可为 `daily-fix`）；另加一行 `qa_failed`。 | 1. 返回数组中**不存在**上述五个忽略 reason 的提案；<br>2. 存在且仅因 `qa_failed`（及夹具内其它非忽略 reason）产生的提案；<br>3. 与 `process-decide.js` `IGNORED_REASONS` 五元集合对齐；本行**不**要求满 3 次才出提案。 |
| UT-LOG-PARSE-05 | 超长日志摘录被硬上限截断 | 前置：cron 片段含单行或连续文本长度 > 硬上限（如 500+ 字符可打印 ASCII/`x`.repeat(N)，N 大于实现上限）；NDJSON 含对应非忽略 `reason`（如 `scan_rejected`）使该摘录进入提案。 | 1. 实现导出或测码可读的摘录上限为有限正整数 `MAX`（注释写明默认建议 200）；<br>2. 提案中附带摘录的字段 `length <= MAX`；<br>3. 原始超长尾巴（如末尾 sentinel `TAIL_SENTINEL_XYZ`）**不**完整出现在该字段中（证明截断而非原样拷贝）。 |
| UT-LOG-PARSE-06 | 含伪密钥行时摘录不含该行（PASSWORD/SECRET/TOKEN/API_KEY） | 前置：cron 文本含三行：① 普通失败行 `daily-fix: qa_failed at gate`；② `export OPENAI_API_KEY=sk_live_fake_probe_001`（或 `DB_PASSWORD=...` / `AUTH_TOKEN=...` / `CLIENT_SECRET=...`）；③ 另一普通行 `retry scheduled`。NDJSON 触发非忽略 reason 提案。 | 1. 所有提案的现象/摘录字符串 **均不包含** `sk_live_fake_probe_001` 及该伪密钥整行原文；<br>2. 普通失败行语义仍可出现在摘录或现象中（证明不是清空全部 cron）；<br>3. 变量名关键词按大小写不敏感子串匹配（`api_key` / `Api_Key` 等价命中）。 |
| UT-LOG-PARSE-07 | URL 用户口令形态整行丢弃 | 前置：cron 含 `postgres://appuser:s3cretPW@db.internal:5432/app` 一行，另含无口令的 `https://example.com/status`；NDJSON 有非忽略 reason。 | 1. 任一提案摘录/现象**不含** `s3cretPW` 与完整 `appuser:s3cretPW@` 子串；<br>2. 允许保留无口令 URL `example.com`（不得仅因 `://` 误杀全部 URL）；<br>3. 与 backlog「URL 含用户口令形态则整行丢弃」一致。 |
| UT-LOG-PARSE-08 | 空输入 → 空提案列表 | 前置：`ndjsonText === ''` 且 `cronLogText === ''`（或仅空白/换行）。 | 1. 返回 `[]`（或 `length === 0`）；<br>2. 不抛异常；<br>3. 不写盘。 |
| UT-LOG-PARSE-09 | 残缺/非法 NDJSON 行可跳过 | 前置：三行文本：合法 JSON 行 `qa_failed`；一行非 JSON `not-json`；一行缺 `reason` 字段的 JSON `{"kind":"daily-fix"}`。 | 1. 不抛未捕获异常；<br>2. 仅合法且含非忽略 `reason` 的行进入聚类；<br>3. 非法行被跳过（可计入内部 warn，但不得污染提案 `reason` 为 `undefined`）。 |
| UT-LOG-PARSE-10 | 近日 cron 摘要可参与现象/摘录（与 NDJSON 联合） | 前置：NDJSON 仅一行 `reason: 'agent_auth'` 无长 message；cron 片段含 `agent not logged in` / `CLI not in PATH` 类摘要行（无密钥）。 | 1. 对应提案 `reason === 'agent_auth'`；<br>2. 现象或摘录字符串包含 cron 摘要中的可判定子串（如 `not logged in` 或 `PATH`）；<br>3. 证明输入契约含「NDJSON + cron 片段」二者，而非只读其一。 |
| UT-LOG-PARSE-11 | 不做：调用后不写任何 markdown | 前置：临时目录内放置只读拷贝的 `process-backlog.md` 与 `backlog.md` 内容哈希/原文快照；调用纯函数（即使传入路径参数也不应写入）。 | 1. 两份 markdown 原文与调用前逐字节（或 hash）相同；<br>2. 临时目录无新增 `.md`；<br>3. 与 **不做**「写入任何 markdown」及任务「不写盘」一致——本行 FAIL 条件含「函数直接 append 了 assist 行」（那属 F12）。 |
| UT-LOG-PARSE-12 | 不做：不改 process-decide 阈值或状态文件 | 前置：只读 `scripts/automation/process-decide.js`；记录 `IGNORED_REASONS`、计次 `limit`（20）、`threshold`（3）等字面量；调用 F11 纯函数前后再读该文件。 | 1. `process-decide.js` 原文不变；<br>2. 本表 PASS **不**要求改 20/3 阈值，亦**不**调用 `decideFromRuns` 写状态；<br>3. 与 **不做**「改 process-decide.js 阈值或状态文件」一致；与 §2.49 分界：满 3 次落盘仍属 decide，本函数只产出提案对象。 |
| UT-LOG-PARSE-13 | 不做：不读 ai_audit_logs（属 F2） | 前置：stub / 监视任何 `sqlite`/`ai_audit_logs` / `dbPool.query`；夹具仅字符串输入；调用纯函数。 | 1. **零次**触及 `ai_audit_logs` 表名或业务审计文件路径；<br>2. PASS **不**要求连接真实 DB；<br>3. 与 **不做**「读 ai_audit_logs」及 residual「F2」分界一致。 |
| UT-LOG-PARSE-14 | 不做：不发邮件；不改 daily-fix.sh 选单 | 前置：A) stub `sendMail` / `automation_notify_human` / SMTP 相关；B) 读取 `scripts/automation/daily-fix.sh` 调用前哈希。 | 1. A：发信相关函数调用次数为 0；<br>2. B：`daily-fix.sh` 原文不变（本项实现不得改选单）；<br>3. 与 **不做**「发邮件」「改 daily-fix.sh 选单」字面一致。 |
| UT-LOG-PARSE-15 | residual：本表不要求 F12 落盘 / F13 CLI / F14 cron 挂载 | 前置：只读 backlog F11 residual 与本小节断言范围。 | 1. PASS **不**要求存在 `process-log-analyze-cron.sh` 或 `--dry-run` CLI（属 **F13** §2.53 `UT-LOG-CLI-*`）；<br>2. PASS **不**要求提案被写入 `docs/process-backlog.md`（属 F12）；<br>3. PASS **不**要求系统 crontab / 任务计划注册（属 F14）；以「未落盘/无 CLI」判 FAIL 则本行失败。 |
| UT-LOG-PARSE-16 | 与 UT-PROCESS 分界：不计 decide 的「满 3 次」门槛 | 前置：NDJSON 仅 **1** 条 `qa_failed`（少于 decide 阈值 3）；`cronLogText` 可空或短摘要；调用 F11 纯函数。 | 1. 返回数组中存在恰好一条 `reason === 'qa_failed'` 的提案，且其 `level` ∈ {`'assist'`,`'pending'`}（**不得**因出现次数 &lt; 3 返回空数组）；<br>2. 调用前后 `docs/process-backlog.md`（或测码临时 md 快照）原文不变；<br>3. 证明 F11 只做聚类提案，不替代 §2.49 `UT-PROCESS-01`（未满 3 次不改队列）/ `UT-PROCESS-02`（满 3 次才落盘）的计次语义。 |

### 2.52 分析提案写入 process-backlog：assist / 待决落盘（F12）（`tests/ops/process-log-write.test.js` → `scripts/automation/` 可单测写入函数；消费 F11 提案对象）

对应 **F12**（`docs/backlog.md` §F12；父项 **F1** 已拆）。现状：F11（§2.51）产出内存提案对象且不写盘；`process-decide.js`（§2.49）按「最近 20 条满 3 次」追加 assist、降优先级或写待决。完成标准：**做**——消费 F11 提案，只改 `docs/process-backlog.md`（测码用临时目录拷贝）；**不做**改业务 backlog、替代 decide 阈值、标 `auto`、改日修/周扫脚本；CLI/`--dry-run` 属 **F13**。

**做**：

1. 在 `scripts/automation/` 存在可 `import`/`require` 的写入函数（契约建议名 `applyLogProposals` / `writeProposalsToProcessBacklog`，实现别名须在测码注释写明）。签名至少接受：`proposals: Array`（F11 形态：`reason`、现象、`level`∈{`assist`,`pending`}、推荐动作）、`processBacklogMarkdown: string`（或指向临时 `process-backlog.md` 的路径）；返回 `{ markdown: string, action: 'assist'|'pending'|'skip'|'none'|… }`（字段名以实现为准，测码注释写明）。
2. **`level === 'assist'`**（或等价）：在 `## 队列表` 追加一行，列形态对齐现网队列表：`| ID | 类型 | 来源 | 分级 | 状态 | 优先级 | risk | 任务 |`——其中**来源列**精确等于提案 `reason`；**分级**为 `assist`；**状态**为 `todo`；**risk** 可写 `high`（缺省亦视同 high）；**任务列**须同时含现象与推荐动作的可判定子串（可拼接，不得空任务列）。
3. **`level === 'pending'`**（或等价）：在 `## 待决` 追加一行（表头：`ID | 提出日 | 角色 | 问题 | 推荐`），问题/推荐列可判定含 `reason` 或现象/推荐语义；日修不读待决——本函数**不得**把 pending 提案写成队列表 `auto`/`todo` 混入日修可读行（除非契约另有显式映射且测码注释写明；默认锁：pending → 仅待决节）。
4. **已有同 `reason` 且状态为 `todo` 的队列表行**：跳过追加；**不得**改该行优先级数字（「不抢 process-decide 降优先级」）；`action` 为 skip/none 类，差分中该行优先级单元格与调用前全等。
5. 单次写入后，对返回 markdown（或落盘全文）扫描：本函数**新增**的队列表/待决行**不得**出现 `| auto |` 分级单元格；全文不得因本函数把既有非 auto 行改成 `auto`。
6. 允许在 `## 修订记录` 追加**一行**，说明来源为日志分析（可判定子串如「日志分析」/`log-analyze`/`F11`/`pipeline`，测码注释写明约定关键词）；不得借修订记录改队列表优先级。
7. 差分可审：调用前后 markdown 可做行级 diff；有写入时至少能指出新增队列表行或待决行或修订行；跳过/空提案时原文不变（逐字节或 hash 相同）。

**不做**：改业务 `docs/backlog.md`（测码临时目录内业务 backlog 原文必须不变）；替代、删除或绕过 `process-decide` 的「满 3 次才动」（本函数**不**读 NDJSON 计次窗口、**不**调用 `decide`/`decideFromRuns` 写状态、**不**把已有 todo 优先级改小）；把未冻项标成 `auto`；改 `daily-fix.sh` / `weekly-scan.sh` 源文件。

**residual**：process 项冻成可日修 `auto` 仍走拆条或人改分级——本表 PASS **不**要求把新增行标 `auto`。邮件是否附分析摘要另条。可执行 CLI/`--dry-run`/cron 壳属 **F13**（§2.53 `UT-LOG-CLI-*`）；本机挂载属 **F14**。本表**不得**以「无 CLI」「未改 daily-fix 选单」为 FAIL。

**测法**：`node:test` + `node:assert/strict`；建议 `tests/ops/process-log-write.test.js`。① 以仓库 `docs/process-backlog.md` 为模板拷入 `fs.mkdtempSync` 临时目录（可另放伪 `docs/backlog.md` 哨兵内容）；② 提案夹具为内存对象数组（可手写，或先调 F11 纯函数再喂入——若 F11 未合入则手写最小提案对象）；③ 优先测「纯函数吃 markdown 字符串返回新 markdown」，若实现只写路径则对临时文件读写并断言；④ **禁止**改真实仓库 `docs/process-backlog.md` / `docs/backlog.md`；⑤ 对照只读 `process-decide.js` 的队列表/待决/修订写入形态，本项测码**不**修改 decide 阈值常量；⑥ 禁止真实发信、禁止改 `daily-fix.sh`/`weekly-scan.sh`。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-LOG-WRITE-01 | assist 提案 → 队列表追加 assist+todo 行 | 前置：临时目录 `process-backlog.md` 为仅含表头的空队列表（可基于仓库模板）；提案数组一项：`reason:'qa_failed'`，`level:'assist'`，现象=`闸门失败于 UT-X`，推荐=`检查 qa-report 日志`；调用写入函数。 | 1. 返回/落盘 markdown 的 `## 队列表` 中新增恰好一行，正则可匹配 `\| <ID> \| … \| qa_failed \| assist \| todo \| <正整数优先级> \|`（ID 形如 `P\d+`，与 decide 追加形态一致）；<br>2. 该行**来源列**精确为 `qa_failed`；**任务列**同时含 `闸门失败于 UT-X` 与 `检查 qa-report 日志`（或测码注释约定的截断/拼接后仍可判定的子串）；<br>3. `action`（或等价返回）表明发生了 assist 写入（非 skip/none）。 |
| UT-LOG-WRITE-02 | 已有同 reason 的 todo → 跳过追加且不降优先级 | 前置：样例 md 队列表已有 `\| P3 \| fix \| dirty_worktree \| assist \| todo \| 20 \| 既有任务文案 \|`；提案一项：`reason:'dirty_worktree'`，`level:'assist'`，现象/推荐为新文案 `NEW_PHENOMENON` / `NEW_HINT`；调用写入。 | 1. 队列表中 `dirty_worktree` 且 `todo` 的数据行**仍恰好 1** 条（未再追加第二行）；<br>2. 该行优先级单元格仍为 `20`（**未**变为更小数字；与 backlog「不降低其优先级」一致）；<br>3. 任务列**可不**被改成含 `NEW_PHENOMENON`（跳过即不改行）；`action` 为 skip/none 类；证明不抢 `process-decide` 降优先级路径（对照 §2.49 `UT-PROCESS-03`）。 |
| UT-LOG-WRITE-03 | pending 提案 → 只写入待决节 | 前置：空待决表 + 空队列表；提案一项：`reason:'agent_auth'`，`level:'pending'`，现象=`CLI 未登录`，推荐=`人确认 agent 登录态`；调用写入。 | 1. `## 待决` 下新增恰好一行，可判定含 `agent_auth` 或 `CLI 未登录` / `人确认 agent 登录态`；<br>2. `## 队列表` **无**新增 `agent_auth` 的 `todo`/`auto` 行（pending 不得误写入日修可读队列为 auto）；<br>3. 全文扫描本函数新增行不含 `| auto |`。 |
| UT-LOG-WRITE-04 | 单次写入后新增行不得出现 `\| auto \|` | 前置：空队列表；提案 ≥2 项，`level` 分别为 `assist` 与 `pending`（reason 如 `qa_failed` / `fetch_failed`）；调用一次写入。 | 1. 对返回 markdown 做全文（或新增行）扫描：新增队列表行分级单元格**不得**为 `auto`；不得出现匹配 `\|\s*auto\s*\|` 且位于本函数新增队列表数据行的片段；<br>2. assist 项分级为 `assist`、状态为 `todo`；pending 项仅在待决；<br>3. 与 backlog「单次写入后新增行不得出现 `| auto |`」「禁 auto」字面一致（修订记录中英文词 `automation` 不构成 FAIL）。 |
| UT-LOG-WRITE-05 | 可写修订记录一行：来源为日志分析 | 前置：模板含空或已有修订表；assist 提案一项导致队列表写入；调用写入（`today`/`date` 可注入为 `2026-11-21`）。 | 1. `## 修订记录` 相对调用前**恰增多 1 行**数据行（或至少 1 行新增），日期列含注入日；<br>2. 说明列含可判定「日志分析」来源关键词（如 `日志分析` / `log analysis` / `log-analyze` / `pipeline`，实现选定后测码注释锁死）；<br>3. 修订行**不**改写队列表既有行的优先级单元格。 |
| UT-LOG-WRITE-06 | 差分可审：有写入时可定位新增行 | 前置：记录调用前 markdown 全文；assist 提案写入成功。 | 1. 调用后 markdown ≠ 调用前；<br>2. 行级 diff（或 `split('\n')` 集合差）至少能指出 1 条新增队列表数据行，且该行含提案 `reason` 与 `assist`/`todo`；<br>3. 证明「差分可审」，不得整文件无差别却声称写入成功。 |
| UT-LOG-WRITE-07 | 空提案数组 → process-backlog 原文不变 | 前置：任意合法样例 md 快照；`proposals === []`；调用写入。 | 1. 返回 markdown 与输入逐字节（或 hash）相同；<br>2. `action === 'none'`（或等价「无变更」）；<br>3. 临时目录内业务 `backlog.md` 哨兵亦不变。 |
| UT-LOG-WRITE-08 | 不做：绝不改业务 docs/backlog.md | 前置：临时根目录同时放置 `docs/process-backlog.md`（可写）与 `docs/backlog.md`（哨兵正文含唯一标记 `BUSINESS_BACKLOG_SENTINEL_F12`，记录 hash）；提案一项 assist 必触发 process 写入；调用写入（路径指向临时 process-backlog）。 | 1. `docs/backlog.md` 原文与调用前 hash 全等；<br>2. 仅 `process-backlog.md`（或返回的 process markdown）发生变化；<br>3. 与 **不做**「改业务 docs/backlog.md」一致。 |
| UT-LOG-WRITE-09 | 不做：不替代 process-decide「满 3 次才动」/ 不降优先级 | 前置：A) 样例 md 已有 `\| P1 \| fix \| qa_failed \| assist \| todo \| 10 \| … \|`；提案 `qa_failed`+`assist`；B) 只读记录 `process-decide.js` 中 `threshold`/`limit` 字面量；调用 F12 写入前后再读该文件。 | 1. A：P1 优先级仍为 `10`，未因本函数变为 `0`/`5` 等更小值；未删除 P1；<br>2. B：`process-decide.js` 原文不变；本函数调用**不**要求、亦**不**执行「先读 NDJSON 计满 3 次」才写入（F12 可直接落盘提案，但不抢 decide 降优先级）；<br>3. 与 **不做**「替代、删除或绕过 process-decide 的满 3 次才动」及任务「不抢 process-decide 降优先级」一致。 |
| UT-LOG-WRITE-10 | 不做：不改 daily-fix.sh / weekly-scan.sh | 前置：读取 `scripts/automation/daily-fix.sh` 与 `weekly-scan.sh`（若存在）调用前 hash；执行本表夹具写入（仅临时 md）。 | 1. 两脚本原文 hash 不变；<br>2. 本项实现文件不得以改选单/强制串联日修主路径为交付（串联属 F13，挂载属 F14）；<br>3. 与 **不做**「改 daily-fix.sh / weekly-scan.sh」字面一致。 |
| UT-LOG-WRITE-11 | 多提案：仅缺失 reason 落盘，已存在 reason 跳过 | 前置：队列表已有 `qa_failed`+`todo`；提案两项：① `qa_failed`+`assist`；② `scan_rejected`+`assist`（队列表尚无）。 | 1. 写入后 `scan_rejected` 新增恰好 1 条 `assist`+`todo` 行；<br>2. `qa_failed` 仍恰好 1 条且优先级数字未变；<br>3. 不得因「批量写入」把已存在项改成 `auto` 或复制第二行。 |
| UT-LOG-WRITE-12 | 待决路径：同 reason 已在待决则可跳过重复 | 前置：待决已有含 `agent_auth` 的一行；提案再给 `level:'pending'`、`reason:'agent_auth'`；调用写入。 | 1. 待决中含 `agent_auth` 的数据行数**不增加**（跳过重复），或实现若允许更新文案则行数仍为 1 且**不**写入队列表 `auto`（测码注释锁选定语义；默认推荐：跳过、行数不变）；<br>2. 队列表不新增该 reason 的 `todo`/`auto`；<br>3. 与「或待决行」及禁 auto 一致。 |
| UT-LOG-WRITE-13 | residual：本表不要求标 auto / 不要求 F13 CLI / 不要求邮件摘要 | 前置：只读 backlog F12 residual 与本小节断言范围；assist 写入成功的夹具一次。 | 1. PASS **不**要求新增行分级为 `auto`，亦**不**要求调用拆条双评；<br>2. PASS **不**要求存在 `--dry-run` CLI 或 `process-log-analyze-cron.sh`（属 **F13** §2.53 `UT-LOG-CLI-*`）；<br>3. PASS **不**要求发信或邮件正文附分析摘要；以「未标 auto / 无 CLI / 未发信」判 FAIL 则本行失败。 |
| UT-LOG-WRITE-14 | 与 UT-LOG-PARSE / UT-PROCESS 分界：只落盘不解析 NDJSON、不计次 | 前置：写入函数入参仅为提案对象数组 + process markdown（**不**传 NDJSON 计次文本，或传入也被忽略）；提案 1 条 `assist`（未满 decide 的 3 次语义）。 | 1. 仍可追加 `assist`+`todo`（F12 不实施「满 3 次」门槛——门槛属 decide；解析属 F11）；<br>2. 测码断言调用栈/依赖：**未**调用 `decide`/`decideFromRuns`（可 stub 计数为 0），**未**读取 `automation-runs.ndjson` 作为计次输入；<br>3. 与 §2.51「F11 不写盘」、§2.49「decide 满 3 次才动」分界清晰：本函数只消费提案写 assist/待决。 |

### 2.53 低频分析 CLI/cron 壳：串联 F11+F12、`--dry-run`、与 process-decide 并存（F13）（`tests/ops/process-log-cli.test.js` → `scripts/automation/` CLI；可选 `process-log-analyze-cron.sh`）

对应 **F13**（`docs/backlog.md` §F13；父项 **F1** 已拆）。现状：F11（§2.51）解析纯函数与 F12（§2.52）落盘函数已可单测；`process-decide.js` + `process-decide-cron.sh`（§2.49）按「满 3 次」改 process-backlog。完成标准：**做**——提供可执行 CLI（及可选 `process-log-analyze-cron.sh` 风格壳），默认读 NDJSON + 近日 `*cron*.log`，串联 F11→F12；支持 `--dry-run`；独立 `automation_record` kind；与 decide 并存。**不做**改日修选单/强制插入日修主路径、脚本内注册 crontab/Windows 任务、读业务审计、发邮件正文。本机挂载属 **F14**。

**做**：

1. 在 `scripts/automation/` 存在可执行 Node CLI（契约建议文件名 `process-log-analyze.js`；实现别名须在测码注释写明）。入口在被直接执行时（对齐 `process-decide.js` 的 `process.argv[1].endsWith(...)` 守卫）解析 argv，至少支持：
   - `--dry-run`：只打印提案（stdout/stderr 可判定含 `reason` 与 `level`），**不**改写任何 `.md`；
   - 可选路径覆盖（建议 `--runs` / `--backlog` / `--cron-glob` 或 `--logs-dir`，测码注释锁死选定旗标），使单测可指向临时目录而不碰仓库真文件。
2. **默认输入**：未覆盖路径时读 `logs/automation-runs.ndjson`（缺文件则按空文本）与近日 `logs/*cron*.log` 片段（可 glob 拼接；「近日」窗口以实现为准，测码注释写明天数或 mtime 规则）。
3. **调用顺序**：先 F11 解析纯函数（§2.51）产出提案数组，再（非 dry-run）调 F12 写入（§2.52）。测码可用 spy/import 计数断言：dry-run 时 F12 写盘路径调用次数为 0；非 dry-run 且有可落盘提案时 F11 与 F12 各至少 1 次。
4. **`--dry-run` 锁约**：临时目录内 `docs/process-backlog.md` 与 `docs/backlog.md` 调用前后 hash 全等；stdout（或约定的 JSON 打印）至少能解析出提案 `reason`（有提案时）或显式空列表语义（无提案时）。
5. **非 dry-run 锁约**：对临时根目录断言——仅 `process-backlog.md`（及实现若写修订记录仍属该文件）可变；业务 `backlog.md` 哨兵 hash 不变；不得改 `process-decide.js` / `daily-fix.sh` / `weekly-scan.sh` 源文件。
6. **`automation_record`**：若入口（或 cron 壳）记录运行结局，`kind` 必须为**独立**值（契约建议 `log-analyze` / `process-log-analyze` / `log-analyze-cron`，测码注释锁死），**不得**等于 `daily-fix`、`weekly-scan`、`daily-fix-cron`、`weekly-scan-cron`（避免进入 `process-decide.js` 的 `COUNTED_KINDS` 冒充日修/周扫计次）。单测写独立 `AUTOMATION_RUN_FILE` 临时 NDJSON 断言 `kind`；**必须** `AUTOMATION_NOTIFY_DISABLE=1`。
7. **与 process-decide 并存**：仓库同时保留 `process-decide-cron.sh` 与 F13 入口（CLI 必有；cron 壳可选）。F13 **不**调用 `decide`/`decideFromRuns`，**不**读写 `process-decide-state.json`（除非测码证明只读且无副作用——默认禁止），**不**改 decide 的 `limit`/`threshold` 字面量。

**不做**：改 `daily-fix.sh` 选单逻辑或把分析强制串进日修主路径（源文件 hash 不变；脚本正文不得出现「每次日修必跑分析」的强制调用）；在脚本内执行 `crontab`、写 `/etc/cron.*`、或注册 Windows 任务计划（`schtasks` 等）；读 `ai_audit_logs` / 业务审计；发邮件正文（通知另条；测时禁用发信）。

**residual**：本机任务计划/cron 挂载 F13 入口属 **F14**（manual）。本表 PASS **不**要求系统 crontab 已挂载、**不**要求改 `daily-fix.sh` 默认串联、**不**要求部署文档强制「日修后必跑分析」。

**测法**：`node:test` + `node:assert/strict`；建议 `tests/ops/process-log-cli.test.js`。① `fs.mkdtempSync` 搭临时 `logs/` + `docs/process-backlog.md` + 哨兵 `docs/backlog.md`；② 用 `spawnSync('node', [cliPath, ...])` 或可导出的 `main(argv)`/`runLogAnalyze(opts)`（若导出，测码优先直调避免真 spawn）；③ dry-run / 非 dry-run 两组对照 hash；④ stub 发信与 `ai_audit_logs`；⑤ 只读断言 `process-decide.js` 的 `COUNTED_KINDS` 与 F13 写入的 `kind` 无交集；⑥ **禁止**改真实仓库 `docs/*.md` / 安装系统 crontab。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-LOG-CLI-01 | CLI 入口存在且可被直接执行 | 前置：定位 `scripts/automation/process-log-analyze.js`（或测码注释写明的等价 CLI 路径）；临时目录含空/最小 `automation-runs.ndjson`、空 cron 日志、可写 `process-backlog.md`；以 `node <cli> --dry-run` 并指向临时路径旗标（或导出 `main`）。 | 1. 进程退出码为 `0`（或约定的「无提案仍成功」非 0 策略须在测码注释锁死且 dry-run/非 dry-run 一致）；<br>2. 证明入口可执行（非仅导出库函数而无 CLI 守卫）；<br>3. 不抛未捕获异常导致信号杀进程。 |
| UT-LOG-CLI-02 | 默认串联顺序：先 F11 解析再（非 dry-run）F12 落盘 | 前置：临时 NDJSON 含 ≥1 条非忽略 `reason: 'qa_failed'` + 短 `*cron*.log`；空队列表 process-backlog；spy/计数 F11 纯函数与 F12 写入函数（或等价 import）；**非** `--dry-run` 调用入口。 | 1. F11 解析调用次数 ≥ 1，且发生在 F12 写盘之前（调用序可判定）；<br>2. F12 写入调用次数 ≥ 1（有可落盘提案时）；<br>3. 落盘后队列表存在 `qa_failed`+`assist`+`todo` 行（或与 F12 跳过语义一致时 `action` 为 skip 且未新增重复行——夹具选空队列以保证追加）。 |
| UT-LOG-CLI-03 | `--dry-run` 后 process-backlog 原文不变 | 前置：临时 `process-backlog.md` 写入唯一哨兵 `PROCESS_BACKLOG_SENTINEL_F13_DRY` 并记录 hash；NDJSON 含必能产出提案的 `qa_failed`；调用 CLI/`main` 带 `--dry-run` 与临时路径。 | 1. 调用后 `process-backlog.md` 与调用前 hash **全等**（逐字节）；<br>2. 业务 `backlog.md` 哨兵 hash 亦全等；<br>3. 与 backlog「`--dry-run`（只打印提案、不改 md）」及单测锁约字面一致。 |
| UT-LOG-CLI-04 | `--dry-run` 只打印提案（stdout 可判定） | 前置：同 UT-LOG-CLI-03 夹具（有 `qa_failed` 提案）；捕获 stdout+stderr 文本。 | 1. 合并输出含可判定子串 `qa_failed`，且含 `assist` 或 `pending`（level）；<br>2. **不**出现「已写入 process-backlog」类成功落盘文案（若实现有该类文案）；<br>3. F12 写盘 API / `fs.writeFileSync` 对 `.md` 的调用次数为 0（spy 或 hash 已在 -03 证明）。 |
| UT-LOG-CLI-05 | 非 dry-run：临时目录只碰 process-backlog、不碰业务 backlog | 前置：临时根含 `docs/process-backlog.md`（空队列表）与 `docs/backlog.md`（哨兵 `BUSINESS_BACKLOG_SENTINEL_F13`，记 hash）；NDJSON+cron 可产出 assist 提案；**不加** `--dry-run`。 | 1. `process-backlog.md` 相对调用前发生变化，且新增行可匹配 `qa_failed`+`assist`+`todo`（或待决路径的可判定行）；<br>2. `docs/backlog.md` hash 与调用前全等；<br>3. 临时目录外仓库真实 `docs/backlog.md` / `docs/process-backlog.md` **未被**本用例改写（测码只操作临时路径）。 |
| UT-LOG-CLI-06 | 默认读 NDJSON + 近日 `*cron*.log`（路径契约） | 前置：A) 仅通过默认相对布局（临时 `PROJECT_ROOT`/`cwd` 指向临时根，内含 `logs/automation-runs.ndjson` 与 `logs/daily-fix-cron-….log`），不传覆盖旗标；或 B) 显式 `--runs` + cron 旗标指向上述文件（若实现强制要求旗标，测码注释写明并测默认值常量）。NDJSON `reason:'agent_auth'`；cron 含 `agent not logged in`。 | 1. 非 dry-run 或 dry-run 打印结果中出现 `agent_auth`；<br>2. 现象/打印文本含 cron 摘要可判定子串（`not logged in` 或 `PATH`）；<br>3. 证明输入契约含「NDJSON + 近日 cron」，而非只读其一（对照 §2.51 UT-LOG-PARSE-10）。 |
| UT-LOG-CLI-07 | `automation_record` 独立 kind，不冒充日修/周扫计次 | 前置：`AUTOMATION_NOTIFY_DISABLE=1`；`AUTOMATION_RUN_FILE` 指向临时空 NDJSON；触发入口（或 cron 壳）在结束时记录一行（若实现选择「仅成功/失败才 record」，夹具走会 record 的路径；若 CLI **永不** record，则本行改为：静态/运行断言入口源码与默认参数**不**把 `kind` 设为下列禁值，且测码注释标明「无 record 亦 PASS」）。 | 1. 若写出记录：解析末行 JSON，`kind` ∈ 独立集合（如 `log-analyze` / `process-log-analyze` / `log-analyze-cron`），**且** `kind` ∉ {`daily-fix`,`weekly-scan`,`daily-fix-cron`,`weekly-scan-cron`}；<br>2. 对照只读 `process-decide.js` 的 `COUNTED_KINDS`：F13 的 `kind` **不是**其成员（不得冒充计次）；<br>3. 输出无「已发送通知邮件」（发信禁用）。 |
| UT-LOG-CLI-08 | 与 process-decide 并存：不调 decide、不改阈值/状态 | 前置：只读记录 `process-decide.js` 原文 hash 与 `threshold`/`limit`/`COUNTED_KINDS` 字面量；临时目录放置伪 `process-decide-state.json` 哨兵；spy `decide`/`decideFromRuns`（若可 import）；跑一遍 F13 CLI（dry-run 与非 dry-run 各至少一次，或一次非 dry-run 足够）。 | 1. `process-decide.js` hash 不变；`decide`/`decideFromRuns` 调用次数为 0；<br>2. 伪 `process-decide-state.json` 原文不变（F13 不抢 decide 状态机）；<br>3. `process-decide-cron.sh` 文件仍存在且本项实现**不**删除/合并进日修；证明「与 process-decide 并存」。 |
| UT-LOG-CLI-09 | 可选 cron 壳：风格对齐 process-decide-cron 且调 CLI | 前置：若 `scripts/automation/process-log-analyze-cron.sh` **不存在**，本行标记为 skip/软 PASS（注释：壳可选），但仍断言 CLI（UT-LOG-CLI-01）已满足「可执行入口」。若存在：只读对照 `process-decide-cron.sh`（cd 项目根、日志重定向 `logs/…`、调用 node 脚本）；在临时/`AUTOMATION_*` 安全环境下 `bash` 该壳（可注入 env 指临时根，或测码只做源码静态断言+一次 `--dry-run` 子调用）。 | 1. 壳存在时：源码或运行可判定调用了 F13 CLI（`process-log-analyze.js` 或等价），而非 `process-decide.js`；<br>2. 壳存在时：日志重定向路径含独立名字（如 `process-log-analyze-cron-`），**不**覆盖写入 `process-decide-cron-*.log` 为唯一通道；<br>3. 壳**不**含 `crontab -`、`schtasks`、写 `/etc/cron` 的命令（静态扫描）。 |
| UT-LOG-CLI-10 | 不做：不改 daily-fix.sh 选单 / 不强制插入日修主路径 | 前置：记录 `scripts/automation/daily-fix.sh` 调用前 hash；执行本表 CLI 夹具（临时目录）。 | 1. `daily-fix.sh` hash 不变；<br>2. 静态读取 `daily-fix.sh`：**不**因本项新增「无条件调用 process-log-analyze」的默认主路径步骤（允许注释中的可选说明，但不得变成必跑代码路径）；<br>3. 与 **不做**「改 daily-fix.sh 选单逻辑或强制插入日修主路径」一致。 |
| UT-LOG-CLI-11 | 不做：脚本内不注册系统 crontab / Windows 任务 | 前置：对 F13 CLI 源文件与（若存在）`process-log-analyze-cron.sh` 做静态扫描；可选跑一次 CLI。 | 1. 源码中**不**出现可执行的 `crontab`、`schtasks`、`/etc/cron.` 写入配方（文档字符串举例可用，但不得是实际调用）；<br>2. 本表 PASS **不**要求本机已安装定时任务；<br>3. 与 **不做**「在脚本内注册系统 crontab / Windows 任务」及 residual「挂载见 F14」分界一致。 |
| UT-LOG-CLI-12 | 不做：不读 ai_audit_logs；不发邮件正文 | 前置：`AUTOMATION_NOTIFY_DISABLE=1`；stub/监视 sqlite / `ai_audit_logs` / `sendMail` / `automation_notify_human`；跑 CLI dry-run 与非 dry-run 各一次（临时夹具）。 | 1. **零次**触及 `ai_audit_logs` 表名或业务审计查询；<br>2. 发信相关函数调用次数为 0，或仅被 disable 短路且无「已发送通知邮件」；<br>3. 与 **不做**「读业务审计」「发邮件正文」一致（邮件摘要另条）。 |
| UT-LOG-CLI-13 | 空输入 / 无提案：两类 md 均不变 | 前置：临时 NDJSON 为空或仅忽略 reason（`ok`/`empty_queue`）；cron 空；`process-backlog.md` 与 `backlog.md` 记 hash；分别跑 `--dry-run` 与非 dry-run。 | 1. 两次运行后两份 md hash 均与运行前全等；<br>2. dry-run 输出为空列表语义或明确「无提案」（可判定）；<br>3. 退出码仍为成功约定（与 UT-LOG-CLI-01 一致）。 |
| UT-LOG-CLI-14 | residual：不要求 F14 挂载 / 不要求日修默认串联分析 | 前置：只读 backlog F13 residual 与本小节断言范围；CLI 夹具已绿。 | 1. PASS **不**要求系统 crontab / 任务计划已挂载 F13；<br>2. PASS **不**要求改 `daily-fix.sh` 或部署文档把「每次日修必跑分析」写成仓库代码默认；<br>3. 以「未挂载 crontab / 日修未串联分析」判 FAIL 则本行失败——挂载属 **F14**。 |
| UT-LOG-CLI-15 | 与 UT-PROCESS / UT-LOG-WRITE 分界：不实施满 3 次门槛、不降优先级 | 前置：临时 NDJSON **仅 1** 条 `qa_failed`（&lt; decide 阈值 3）；队列表已有 `\| P9 \| fix \| qa_failed \| assist \| todo \| 15 \| 旧文案 \|`；非 dry-run 跑 F13。 | 1. **不**因次数 &lt; 3 而拒绝调用 F11/F12（空跑除外：若 F12 因同 reason 跳过，则 P9 优先级仍为 `15`）；<br>2. P9 优先级单元格仍为 `15`（F13/F12 **不**降优先级；降优先级仍属 §2.49）；<br>3. 证明 F13 只是壳，计次门槛仍属 decide，落盘语义仍属 F12。 |

### 2.54 业务审计 reason 排行：ai_audit_logs（+可选 NDJSON）→带门控提案对象（F21）（`tests/ops/audit-reason-rank.test.js` → `scripts/automation/` 可单测纯函数；可与未来 CLI 同文件导出）

对应 **F21**（`docs/backlog.md` §F21；父项 **F2** 已拆）。现状：S18 已让 `ai_audit_logs` / 审计 NDJSON 带可排行 `reason` 与可选 `upstream_status` 等列（§2.44 `UT-AUDIT-REASON-*`）；F11（§2.51）只读流水线 NDJSON+cron、**不**读业务审计。完成标准：**做**——新增可单测排行纯函数（带样本/变化自检门控）；**不做**写 markdown / 改 backlog / 改 schema / 以流水线日志或 `/api/metrics` 为主源 / 发信 / 改日修选单；落盘与 CLI 属 **F22/F23**。对齐 S18 residual：须自检窗口样本足够且相对上次有意义变化才出提案，禁止「看见最高失败就提案」。

**做**：

1. 在 `scripts/automation/` 存在可 `import`/`require` 的纯函数（契约建议名 `rankAuditReasons` / `clusterAuditReasonProposals`，实现若用别名须在测码注释写明；允许与未来 F23 CLI 同文件导出）。签名接受至少：
   - `auditRows`：样例 `ai_audit_logs` 行集（对象数组，或可解析为行集的导出文本；每行至少含 `reason` 字符串）；
   - 可选 `ndjsonAuditText: string`（业务审计 NDJSON 片段，字段名与 SQL 行语义对齐，如 `reason` / `upstreamStatus`）；
   - 可选 `previousSnapshot`：「上次排行快照」（结构以实现为准：至少能表达 top `reason` 及其计数或占比；测码注释写明）。
   **禁止**在函数体内 `fs.writeFile` / `appendFile` / 改写任意 `.md`。
2. 按 `reason` 聚类排行；产出**数组**，每项为提案对象，字段至少：
   - `reason`：非空字符串（失败/异常类，见下条成功类排除）；
   - 窗口内计数与占比：有限非负（字段名如 `count`/`ratio` 或 `share`，测码注释写明；占比可用 0–1 或百分数，断言与实现统一）；
   - 一句话现象：非空字符串（可附截断摘录；字段名如 `summary` / `phenomenon`）；
   - `level`：精确为 `'assist'`（字符串全等；**不得**为 `'pending'` 或 `'auto'`——与 F11 的 assist|pending 不同，本项 backlog 明文「仅为 assist」）；
   - 推荐动作：非空一句，语义为「调某已有 backlog 项优先级」**或**「开 assist 草案」其一（字段名如 `recommendation` / `actionHint`；测码可用子串如 `优先级` / `assist` / `草案` 判定，注释锁死约定）。
3. **成功类 reason**（至少 `stream_done`、`generated_answer`、`cached_answer`）可计入窗口总分母，**不得**单独产出「失败飙升」提案（返回数组中不存在这三项为 `reason` 的提案）。
4. **自检门（硬门槛）**：
   - 窗口总样本数 &lt; 实现写死的最小阈值 `MIN_SAMPLES`（有限正整数，测码注释写明常量名与值）→ 返回 `[]`；
   - 传入 `previousSnapshot` 且相对上次**无意义变化**（同 top `reason` 且计数/占比波动的绝对值低于写死阈值 `MIN_DELTA` / `MIN_RATIO_DELTA`，测码注释写明）→ 返回 `[]`；
   - 禁止仅因「当前失败 reason 计数最高」在未过门时产出提案。
5. 摘录须有**硬上限**（契约建议 ≤ 200 字符；实现常量名/数值须在测码注释写明且为有限正整数）。超长摘录被截断后长度 `<=` 该上限。
6. **跳过疑似密钥/连接串行**：若某审计行/NDJSON 行的文本字段（或序列化串）变量名含 `PASSWORD` / `SECRET` / `TOKEN` / `API_KEY`（大小写不敏感子串），**或** URL 含用户口令形态（`://`…`:`…`@`），则该行**整行丢弃**（不计入聚类分子/摘录），不得出现在任一提案的摘录/现象字符串中。丢弃行是否仍计入「总样本」以实现注释为准；默认推荐：整行不计入窗口样本与聚类。
7. 夹具下对返回数组做全量扫描：任意提案的 `level` **从不**等于 `'auto'`；亦不得出现其它分级字段取值为 `'auto'`。
8. 旧审计行缺 S18 新列（`upstream_status` / `upstream_reached` / `token_source` 为 `null`/缺省）时，**忽略**这些列，排行仍以 `reason` 为准，不抛异常、不要求回填。

**不做**：写入任何 markdown（含 `docs/backlog.md` / `docs/process-backlog.md`）；改 reason 名字或审计表/NDJSON schema；读流水线 `logs/automation-runs.ndjson` / `*cron*.log` 当**主**数据源（属 **F1**/F11）；做 Grafana/看板；把 `GET /api/metrics` 当唯一数据源；发邮件；改 `daily-fix.sh` 选单逻辑。

**residual**：提案落盘见 **F22**（§2.55 `UT-AUDIT-WRITE-*`）；可执行 CLI/cron 壳见 **F23**（§2.56 `UT-AUDIT-CLI-*`）；本机任务计划挂载见 **F24**。本表**不得**以「未写 backlog」「未提供 CLI」「未挂 crontab」为 FAIL。旧行缺 S18 新列见上条「做-8」。

**测法**：`node:test` + `node:assert/strict`；建议 `tests/ops/audit-reason-rank.test.js`。① 用内存行集/字符串夹具调用纯函数，禁止依赖真实生产 DB 或脏 `logs/`；② stub/`mock` `fs.writeFileSync`/`fs.appendFileSync`（若实现误引用）断言调用次数为 0，或静态确认导出函数体无写盘 API；③ **禁止**把流水线 `automation-runs.ndjson` 行（`kind: daily-fix` 等）当作本函数主输入夹具冒充审计行；④ 禁止真实发信、禁止改 `daily-fix.sh`、禁止请求 `/api/metrics` 作为唯一输入；⑤ 对照只读 §2.44 / S18 reason 集合构造失败类夹具（如 `sse_idle_timeout`、`client_abort`、`upstream_http`、`circuit_open`）。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-AUDIT-RANK-01 | 纯函数可对内存审计行集产出提案数组 | 前置：构造窗口样本数 ≥ `MIN_SAMPLES` 的 `auditRows`：含足够多成功类分母行（如 `stream_done`）+ 失败类 `reason: 'sse_idle_timeout'` 多条（占比明显高于其它失败）；`previousSnapshot` 省略或为「不同 top / 大 delta」使门控通过；不传文件路径；调用排行纯函数。 | 1. 返回值为数组且 `length >= 1`；<br>2. 存在 `reason === 'sse_idle_timeout'`（或夹具主失败 reason）的提案，含非空现象句、非空推荐动作句、有限 `count` 与占比、`level === 'assist'`；<br>3. 调用过程**零次**写盘（无新建/改写 `.md`；若 stub `fs.*Sync` 写接口则调用次数为 0）。 |
| UT-AUDIT-RANK-02 | 样本不足 → 空提案列表 | 前置：`auditRows.length`（或实现定义的窗口总样本）严格 &lt; `MIN_SAMPLES`；即使失败 reason 占比 100%（如仅 3 条 `upstream_http`）；`previousSnapshot` 任意。 | 1. 返回 `[]`（`length === 0`）；<br>2. 不抛异常；不写盘；<br>3. 与 backlog「窗口总样本不足 → 空列表」「禁止看见最高失败就提案」及单测锁「样本不足→空提案」字面一致。 |
| UT-AUDIT-RANK-03 | 无意义变化 → 空提案列表 | 前置：窗口样本 ≥ `MIN_SAMPLES`；当前 top 失败 reason 与 `previousSnapshot` 的 top `reason` **相同**，且计数差与占比差的绝对值均 &lt; 写死 `MIN_DELTA` / `MIN_RATIO_DELTA`（测码用恰好低于阈值的夹具）；成功类作分母。 | 1. 返回 `[]`；<br>2. 证明门控读取了上次快照（若实现导出比较函数可单测；否则通过「改大 delta 后同夹具能出提案」对照 UT-AUDIT-RANK-04）；<br>3. 与 backlog「相对上次无意义变化 → 空列表」及单测锁「无意义变化→空提案」一致。 |
| UT-AUDIT-RANK-04 | 足够且有变化 → 有提案且 `level` 从不含 `auto` | 前置：样本 ≥ `MIN_SAMPLES`；相对 `previousSnapshot` 满足有意义变化（换 top reason，或同 reason 但 count/ratio 增量 ≥ 阈值）；夹具含 ≥1 种失败 reason（如 `circuit_open`）与成功分母。 | 1. 返回数组 `length >= 1`；每一项 `level` **精确**为 `'assist'`；<br>2. **零**项满足 `level === 'auto'` 或 `level === 'pending'`；不得存在其它分级字段值为 `'auto'`；<br>3. 与 backlog「足够且有变化→有提案且 level 从不含 auto」「level 仅为 assist」字面一致（现象文案中偶然出现 `automation` 不构成 FAIL）。 |
| UT-AUDIT-RANK-05 | 同夹具排行稳定 | 前置：固定同一 `auditRows` + 同一可选 NDJSON + 同一 `previousSnapshot`（门控可通过）；连续调用纯函数 2 次。 | 1. 两次返回数组长度相等；<br>2. 按 `reason` 做 `localeCompare` 排序后深相等（聚类与排序稳定，不因 `Map`/`Object` 键序抖动）；<br>3. 与 backlog 单测锁「同夹具排行稳定」一致。 |
| UT-AUDIT-RANK-06 | 成功类 reason 可作分母、不得单独成失败提案 | 前置：窗口仅含成功类 `stream_done` / `generated_answer` / `cached_answer`（样本 ≥ `MIN_SAMPLES`），无失败 reason；或成功类占绝大多数且失败为 0；`previousSnapshot` 使门控不因「无失败」误过（预期仍空或无成功类提案）。 | 1. 返回数组中**不存在** `reason ∈ {stream_done, generated_answer, cached_answer}` 的提案；<br>2. 若无任何失败 reason，返回 `[]`；<br>3. 与 backlog「成功类可作分母，不得单独成失败飙升提案」一致。 |
| UT-AUDIT-RANK-07 | 同 `reason` 聚类为一条且含计数/占比 | 前置：门控可通过；`auditRows` 含 5 条 `client_abort` + 2 条 `upstream_http` + 足够成功分母；无密钥行。 | 1. `reason === 'client_abort'` 的提案**恰好 1** 条，其 `count === 5`（或与实现「丢弃行不计」规则一致的可判定值）；<br>2. `upstream_http` 恰好 1 条；总失败提案数 === 2（或仅含这两类）；<br>3. 每条提案占比为有限数，且各失败占比之和 ≤ 1（或 ≤ 100，与单位约定一致）；证明字段含「窗口内计数/占比」。 |
| UT-AUDIT-RANK-08 | 超长摘录被硬上限截断 | 前置：某失败审计行携带超长 message/detail（`x`.repeat(N)，N &gt; 实现上限，尾部含 sentinel `TAIL_SENTINEL_AUDIT_XYZ`）；门控可通过并产出含该 reason 的提案。 | 1. 实现导出或测码可读的摘录上限为有限正整数 `MAX`（注释写明默认建议 200）；<br>2. 提案中附带摘录的字段 `length <= MAX`；<br>3. 原始超长尾巴 sentinel **不**完整出现在该字段中。 |
| UT-AUDIT-RANK-09 | 含伪密钥行时摘录不含该行（PASSWORD/SECRET/TOKEN/API_KEY） | 前置：行集含：① 普通失败行 `reason:'sse_idle_timeout'`，detail=`idle timeout after 60s`；② 同行或另行列文本含 `OPENAI_API_KEY=sk_live_fake_audit_001`（或 `DB_PASSWORD=` / `AUTH_TOKEN=` / `CLIENT_SECRET=`）；③ 另两条普通失败同 reason；样本与变化门控可通过。 | 1. 所有提案的现象/摘录字符串 **均不包含** `sk_live_fake_audit_001` 及该伪密钥整行原文；<br>2. 普通失败语义（如 `idle timeout`）仍可出现；<br>3. 关键词大小写不敏感（`api_key` / `Api_Key` 等价命中）；与 backlog 单测锁「含伪密钥行时摘录不含该行」一致。 |
| UT-AUDIT-RANK-10 | URL 用户口令形态整行丢弃 | 前置：审计/NDJSON 某行 detail 含 `postgres://appuser:s3cretAudit@db.internal:5432/app`，另有无口令 `https://example.com/health` 与可聚类失败 reason；门控可通过。 | 1. 任一提案摘录/现象**不含** `s3cretAudit` 与完整 `appuser:s3cretAudit@`；<br>2. 允许保留无口令 URL 的 `example.com`（不得仅因 `://` 误杀全部 URL）；<br>3. 与 backlog「URL 含用户口令形态则整行丢弃」一致。 |
| UT-AUDIT-RANK-11 | 可选 NDJSON 审计片段可并入聚类（非流水线 NDJSON） | 前置：`auditRows` 仅少量失败；`ndjsonAuditText` 含多行业务审计 JSON（`reason:'upstream_http'`，可含 `upstreamStatus:502`），使合并后样本与变化门控通过；**不**传入 `automation-runs` 形态（无 `kind:daily-fix`）。 | 1. 返回中存在 `reason === 'upstream_http'` 提案，且 `count` 反映 SQL 行集 + NDJSON 合并后的次数（可判定 ≥ NDJSON 行数）；<br>2. 现象/摘录可含上游状态可判定信息（若实现纳入；可选断言 `502`）；<br>3. 证明输入契约含「ai_audit_logs 行集 + 可选 NDJSON 审计」，而非只读流水线日志。 |
| UT-AUDIT-RANK-12 | 旧行缺 S18 新列仍按 reason 排行 | 前置：行对象仅有 `reason`/`ts` 等旧列，`upstream_status`/`upstream_reached`/`token_source` 缺省或 `null`；失败 reason 足够且门控通过。 | 1. 不抛异常；返回含对应 `reason` 的提案；<br>2. **不**要求实现回填或改 schema；<br>3. 与 residual「旧审计行缺 S18 新列可忽略该列，排行仍以 reason 为准」一致。 |
| UT-AUDIT-RANK-13 | 推荐动作语义：调优先级或开 assist 草案 | 前置：门控可通过；产出至少一条失败提案。 | 1. 该提案推荐动作字段为非空字符串；<br>2. 可判定匹配「调整优先级」类（子串如 `优先级` / `priority`）**或**「开 assist 草案」类（子串如 `assist` / `草案` / `backlog`）至少一类（测码注释锁死允许的关键词集）；<br>3. 推荐动作**不得**要求或暗示把分级写成 `auto`。 |
| UT-AUDIT-RANK-14 | 不做：调用后不写任何 markdown / 不改 backlog | 前置：临时目录放置 `docs/backlog.md` 与 `docs/process-backlog.md` 哨兵（含唯一标记，记录 hash）；调用纯函数（门控可通过、有提案）。 | 1. 两份 markdown 与调用前 hash 全等；临时目录无新增 `.md`；<br>2. 与 **不做**「写入任何 markdown」「改 docs/backlog.md / docs/process-backlog.md」及任务「不写盘」一致；<br>3. 本行 FAIL 条件含「函数直接改了业务 backlog 优先级」（那属 **F22**）。 |
| UT-AUDIT-RANK-15 | 不做：不以流水线 automation-runs/cron 为主源（属 F1） | 前置：A) 仅传入空 `auditRows` + 空 NDJSON 审计，同时若误传/实现内部去读 `logs/automation-runs.ndjson` 或 `*cron*.log` 则应被测码监视；B) 对照夹具：把流水线形态行（`{"kind":"daily-fix","reason":"qa_failed"}`）塞进**审计**输入槽——若实现只认审计字段，应忽略或不当作 F11 提案源。 | 1. A：在审计输入为空时返回 `[]`，且**零次**读取流水线 NDJSON/cron 路径作为主源（spy `fs.readFileSync` 对 `automation-runs.ndjson` / `*cron*.log` 次数为 0，或函数签名根本无默认读这些路径）；<br>2. B：不得因 `qa_failed`+`daily-fix` 形态而产出与 F11 混淆的流水线提案（本函数提案 reason 应来自业务审计语义）；<br>3. 与 **不做**「读流水线 automation-runs.ndjson / cron 日志当主源」及与 §2.51 F11 数据源分离一致。 |
| UT-AUDIT-RANK-16 | 不做：不改 reason 名/审计 schema；不以 /api/metrics 为唯一源；不做 Grafana/看板；不发信；不改 daily-fix 选单 | 前置：A) 只读 `backend/src/security/ai-guard.js` / schema 中既有 reason 字符串字面量集合作对照；B) stub `sendMail` / `automation_notify_human` / HTTP 对 `/api/metrics`；C) 记录 `scripts/automation/daily-fix.sh` hash；调用纯函数。 | 1. A：本项实现**不**重命名既有失败 reason（如不得把 `sse_idle_timeout` 改成新名才排行）；测码不要求 `ALTER TABLE`；<br>2. B：发信次数为 0；**零次**把 `GET /api/metrics` 当作唯一输入（纯函数入参为行集/NDJSON/快照）；PASS **不**要求接入 Grafana/看板或导出仪表盘；<br>3. C：`daily-fix.sh` hash 不变；与 **不做**「改 reason 名字或审计 schema」「把 /api/metrics 当唯一数据源」「做 Grafana/看板」「发邮件」「改 daily-fix.sh 选单」一致。 |
| UT-AUDIT-RANK-17 | residual：本表不要求 F22 落盘 / F23 CLI / F24 cron 挂载 | 前置：只读 backlog F21 residual 与本小节断言范围；有提案夹具一次。 | 1. PASS **不**要求提案被写入 `docs/backlog.md`（属 **F22** §2.55 `UT-AUDIT-WRITE-*`）；<br>2. PASS **不**要求存在 `audit-reason-rank-cron.sh` 或 `--dry-run` CLI（属 **F23** §2.56 `UT-AUDIT-CLI-*`）；<br>3. PASS **不**要求系统 crontab / 任务计划注册（属 **F24**）；以「未落盘/无 CLI/未挂载」判 FAIL 则本行失败。 |
| UT-AUDIT-RANK-18 | 与 UT-LOG-PARSE / S18 分界：消费业务审计而非流水线；不改 backlog 数字 | 前置：门控可通过并产出提案；调用前后业务/process backlog 哨兵 hash；对照 §2.51 纯函数若可 import 则**不**在本用例调用链中执行。 | 1. 提案 `reason` 取自审计失败类（如 `sse_idle_timeout`），而非流水线 `qa_failed`/`dirty_worktree`（除非审计行本身就是这些字符串——夹具避免混用）；<br>2. backlog md 原文不变（数字盲改属禁止；改数字属 F22 §2.55）；<br>3. 证明 F21 只做带门控的提案对象，对齐 S18 residual「必须自己读审计日志决定要不要动，而不是看见最高失败就改数字」。 |

### 2.55 审计提案写入业务 backlog：调优先级或追加 assist（F22）（`tests/ops/audit-reason-write.test.js` → `scripts/automation/` 可单测写入函数；消费 F21 提案对象）

对应 **F22**（`docs/backlog.md` §F22；父项 **F2** 已拆）。现状：F21（§2.54）产出内存提案对象且不写盘；F12（§2.52）只改 `process-backlog.md` 且**不**调优先级。完成标准：**做**——消费 F21 提案，只改业务 `docs/backlog.md`（测码用临时目录拷贝）：有关联 `todo` 则仅调优先级正整数（步长硬上限），无关联则追加 `assist`+`todo`；已存在同 reason/主题则跳过；禁 `auto`；无提案原文不变。**不做**改 process-backlog、替代 decide、读流水线主源、改 schema、标 `auto`、改日修/周扫脚本、本函数内 git commit/push；CLI/`--dry-run` 属 **F23**。

**做**：

1. 在 `scripts/automation/` 存在可 `import`/`require` 的写入函数（契约建议名 `applyAuditProposals` / `writeProposalsToBusinessBacklog`，实现别名须在测码注释写明）。签名至少接受：`proposals: Array`（F21 形态：`reason`、现象、`level === 'assist'`、推荐动作；可含计数/占比但本函数可不依赖）、`backlogMarkdown: string`（或指向临时 `docs/backlog.md` 的路径）；返回 `{ markdown: string, action: 'priority'|'assist'|'skip'|'none'|… }`（字段名以实现为准，测码注释写明）。
2. **已有可关联 `todo` 行**（关联规则：队列表来源列/任务列可判定匹配提案 `reason`，或实现声明的同主题键；测码注释写明）：**仅**调整该行**优先级**正整数单元格；分级/状态/任务列原文保持；**不得**把分级改成 `auto`。优先级调整的绝对值步长 ≤ 实现写死硬上限 `MAX_PRIORITY_STEP`（有限正整数；对齐队列表惯例步长 10 时建议默认 `10`，测码注释锁死常量名与值）；禁止一次把 `80` 直接改成 `10` 这类跨多档乱跳（`|old - new|` 必须 `<= MAX_PRIORITY_STEP`，且 `new` 仍为正整数）。
3. **无关联项**：在 `## 队列表` 追加一行，列形态对齐现网：`| ID | 类型 | 来源 | 分级 | 状态 | 优先级 | risk | 任务 |`——**来源列**为 `audit` **或**提案 `reason`（实现选定后测码注释锁死，二者皆合法）；**分级**为 `assist`；**状态**为 `todo`；**优先级**为正整数；**risk** 可写 `high`；**任务列**须同时含现象与推荐动作的可判定子串（可拼接，不得空任务列）。
4. **已有同 `reason`/同主题且状态为 `todo` 的队列表行**（且本调用语义为「追加草案」而非「调优先级」路径，或关联项已存在但提案未要求再调、或实现对「已存在」统一 skip）：跳过追加第二行；**不**把分级改成 `auto`；`action` 为 skip/none 类。若走「调优先级」路径，则适用上条步长上限，仍不得追加重复行。
5. **`done` / `split` 行**：**不得**被本函数改写（优先级、分级、状态、任务列均与调用前全等）；不得因同 `reason` 文案出现在已完成行而误改或误删。
6. 单次写入后，对返回 markdown（或落盘全文）扫描：本函数**新增**的队列表行**不得**出现 `| auto |` 分级单元格；全文不得因本函数把既有非 auto 行改成 `auto`。
7. **无提案**（`proposals === []`）或调用方已确认自检未过（空列表语义）：业务 backlog 原文不变（逐字节或 hash 相同）；`action === 'none'`（或等价）。
8. 允许在 `## 修订记录` 追加**一行**，说明来源为业务审计排行（可判定子串如「业务审计排行」/`audit-rank`/`F21`/`audit reason`，测码注释写明约定关键词）；不得借修订记录改其它无关队列表行的优先级。
9. 差分可审：调用前后 markdown 可做行级 diff；有写入时至少能指出「优先级数字变更的既有行」或「新增 assist+todo 行」或「新增修订行」；跳过/空提案时原文不变。

**不做**：改 `docs/process-backlog.md`（测码临时目录内 process-backlog 哨兵原文必须不变）；替代或绕过 `process-decide`（本函数**不**读 `automation-runs.ndjson` 计次、**不**调用 `decide`/`decideFromRuns`）；读流水线日志当主源；改审计 schema / reason 名；把未冻项标成 `auto`；改 `daily-fix.sh` / `weekly-scan.sh` 源文件；在本函数体内执行 `git commit` / `git push`（或等价写 `.git/`）。

**residual**：assist 冻成可日修 `auto` 仍走拆条或人改分级——本表 PASS **不**要求把新增行标 `auto`。日修/自动化壳是否 commit 由调用方决定，本项只负责 md 差分。可执行 CLI/`--dry-run`/cron 壳属 **F23**（§2.56 `UT-AUDIT-CLI-*`）；本机挂载属 **F24**。本表**不得**以「无 CLI」「未改 daily-fix 选单」「未 git commit」为 FAIL。

**测法**：`node:test` + `node:assert/strict`；建议 `tests/ops/audit-reason-write.test.js`。① 以仓库 `docs/backlog.md` 为模板精简拷入 `fs.mkdtempSync` 临时目录（须含 `## 队列表` 表头与可选修订表；可另放伪 `docs/process-backlog.md` 哨兵）；② 提案夹具为内存对象数组（可手写最小 F21 形态，或先调 F21 纯函数再喂入——若仅测写入则手写即可）；③ 优先测「纯函数吃 markdown 字符串返回新 markdown」，若实现只写路径则对临时文件读写并断言；④ **禁止**改真实仓库 `docs/backlog.md` / `docs/process-backlog.md`；⑤ stub/`mock` `child_process.exec*` / `spawn*` 对 `git` 的调用次数为 0（或静态确认函数体无 git 写操作）；⑥ 禁止真实发信、禁止改 `daily-fix.sh`/`weekly-scan.sh`。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-AUDIT-WRITE-01 | 无关联项 → 队列表追加 assist+todo 草案行 | 前置：临时 `backlog.md` 队列表仅有表头（或无可匹配 `sse_idle_timeout` 的 todo）；提案一项：`reason:'sse_idle_timeout'`，`level:'assist'`，现象=`空闲超时占比上升`，推荐=`开 assist 草案排查 SSE`；调用写入函数。 | 1. 返回/落盘 markdown 的 `## 队列表` 中新增恰好一行，正则可匹配 `\| <ID> \| … \| <audit\|sse_idle_timeout> \| assist \| todo \| <正整数优先级> \|`（ID 形如业务队列现网形态，如 `F\d+`/`S\d+`/`A\d+` 等，测码注释锁选定生成规则）；<br>2. 来源列为 `audit` **或**精确为 `sse_idle_timeout`；任务列同时含 `空闲超时占比上升` 与 `开 assist 草案排查 SSE`（或测码注释约定的截断/拼接后仍可判定子串）；<br>3. `action`（或等价）表明发生了 assist 追加（非 skip/none）。 |
| UT-AUDIT-WRITE-02 | 已有可关联 todo → 仅调优先级且步长不超过硬上限 | 前置：样例 md 队列表已有 `\| S99 \| fix \| audit \| assist \| todo \| 80 \| 排查 sse_idle_timeout 空闲超时 \|`（或来源/任务可关联 `sse_idle_timeout`）；提案一项同 reason、`level:'assist'`，推荐语义为调优先级；记录实现导出的 `MAX_PRIORITY_STEP`（建议 10）；调用写入。 | 1. 该行**仍恰好 1** 条（未追加第二行）；分级仍为 `assist`、状态仍为 `todo`；任务列可保持原文（本路径只改数字）；<br>2. 优先级单元格变为另一正整数 `P'`，且 `|80 - P'| <= MAX_PRIORITY_STEP` 且 `P' >= 1`；**不得**一次变为跨多档值（如直接 `10` 当 `MAX_PRIORITY_STEP===10` 且 \|80-10\|>10 时必须 FAIL）；<br>3. `action` 为 priority 类（或等价「已调优先级」）；与 backlog「仅调整其优先级正整数（步长有硬上限，不得一次跨多档乱跳）」及单测锁「调优先级」一致。 |
| UT-AUDIT-WRITE-03 | 已有同 reason/同主题 todo → 跳过追加且不改成 auto | 前置：队列表已有 `\| F90 \| feat \| sse_idle_timeout \| assist \| todo \| 60 \| 既有审计相关任务 \|`；提案再给同 `reason:'sse_idle_timeout'`+`assist` 且夹具语义为「追加草案」（若实现对已存在统一走 skip 而非再调优先级，本行锁 skip；若实现仍可再调优先级则本行改断言「行数仍为 1 且分级仍 assist」，测码注释锁选定——默认推荐：跳过、优先级与分级均不变）。 | 1. 队列表中可匹配该 reason/主题的 `todo` 数据行**仍恰好 1** 条；<br>2. 该行分级单元格**仍为** `assist`（**未**变为 `auto`）；状态仍为 `todo`；<br>3. `action` 为 skip/none 类（默认语义）或 priority 类但行数不增加；与 backlog「已有同 reason/同主题的 todo 则跳过追加，不把分级改成 auto」及单测锁「已存在则跳过」一致。 |
| UT-AUDIT-WRITE-04 | 无提案数组 → 业务 backlog 原文不变 | 前置：任意合法样例 md 快照（含至少一行 todo）；`proposals === []`；调用写入。 | 1. 返回 markdown 与输入逐字节（或 hash）相同；<br>2. `action === 'none'`（或等价「无变更」）；<br>3. 与 backlog「无提案或自检未过时 backlog 原文不变」及单测锁「无提案则原文不变」字面一致。 |
| UT-AUDIT-WRITE-05 | 单次写入后新增行不得出现 `\| auto \|` | 前置：空或无可关联 todo 的队列表；提案 ≥1 项 `level:'assist'`（reason 如 `upstream_http`）；调用一次写入。 | 1. 对返回 markdown 做全文（或新增行）扫描：新增队列表行分级单元格**不得**为 `auto`；不得出现匹配 `\|\s*auto\s*\|` 且位于本函数新增队列表数据行的片段；<br>2. 新增行分级为 `assist`、状态为 `todo`；<br>3. 与 backlog「单次写入后新增行不得出现 `| auto |`」「禁 auto」及单测锁「全文扫描不得因本函数新增 auto 分级」一致（修订记录中英文词 `automation` 不构成 FAIL）。 |
| UT-AUDIT-WRITE-06 | 差分可审：调优先级或追加行可定位 | 前置：A) 有关联 todo 走调优先级夹具；B) 无关联走追加 assist 夹具；分别记录调用前全文。 | 1. 每次调用后 markdown ≠ 调用前；<br>2. A：行级 diff 能指出同一 ID 行仅优先级单元格变化（或等价可审差分）；B：集合差至少能指出 1 条新增含 `assist`/`todo` 与提案 reason（或来源 `audit`）的队列表数据行；<br>3. 证明「差分可审」，不得整文件无差别却声称写入成功。 |
| UT-AUDIT-WRITE-07 | 可写修订记录一行：来源为业务审计排行 | 前置：模板含空或已有修订表；assist 追加或调优先级导致业务 backlog 变更；调用写入（`today`/`date` 可注入为 `2026-11-23`）。 | 1. `## 修订记录` 相对调用前**恰增多 1** 行数据行（或至少 1 行新增），日期列含注入日；<br>2. 说明列含可判定「业务审计排行」来源关键词（如 `业务审计排行` / `audit-rank` / `audit reason` / `F21`，实现选定后测码注释锁死）；<br>3. 修订行**不**改写无关队列表行的优先级单元格。 |
| UT-AUDIT-WRITE-08 | 不做：绝不改 docs/process-backlog.md | 前置：临时根目录同时放置 `docs/backlog.md`（可写）与 `docs/process-backlog.md`（哨兵正文含唯一标记 `PROCESS_BACKLOG_SENTINEL_F22`，记录 hash）；提案一项 assist 必触发业务 backlog 写入；调用写入（路径指向临时业务 backlog）。 | 1. `docs/process-backlog.md` 原文与调用前 hash 全等；<br>2. 仅 `docs/backlog.md`（或返回的业务 markdown）发生变化；<br>3. 与 **不做**「改 docs/process-backlog.md」及任务「只写入业务 backlog」一致。 |
| UT-AUDIT-WRITE-09 | 不做：不替代/绕过 process-decide；不读流水线日志当主源 | 前置：A) 只读记录 `process-decide.js` 中 `threshold`/`limit` 字面量；B) spy `fs.readFileSync`（或等价）对 `automation-runs.ndjson` / `*cron*.log`；C) stub `decide`/`decideFromRuns` 计数；提案 1 条 assist 写入业务 backlog。 | 1. A：`process-decide.js` 原文不变；本函数**不**要求「先读 NDJSON 计满 3 次」才写入；<br>2. B+C：对流水线 NDJSON/cron 的主源读取次数为 0；`decide`/`decideFromRuns` 调用次数为 0；<br>3. 与 **不做**「替代或绕过 process-decide」「读流水线日志当主源」一致。 |
| UT-AUDIT-WRITE-10 | 不做：不改 daily-fix.sh / weekly-scan.sh；本函数内不 git commit/push | 前置：读取 `scripts/automation/daily-fix.sh` 与 `weekly-scan.sh`（若存在）调用前 hash；stub `child_process` 的 `execFile`/`spawn`/`exec`（过滤命令行含 `git`）；执行本表夹具写入（仅临时 md）。 | 1. 两脚本原文 hash 不变；<br>2. 含 `git commit` / `git push` 的子进程调用次数为 0（或实现为纯 markdown 变换、无 git API）；<br>3. 与 **不做**「改 daily-fix.sh / weekly-scan.sh」「在本函数内 git commit/push」及 residual「是否 commit 由调用方决定」一致。 |
| UT-AUDIT-WRITE-11 | 不做：不改 done/split 行；不把未冻项标成 auto | 前置：样例 md 同时含：① `\| S80 \| fix \| sse_idle_timeout \| auto \| done \|  \| 已完成文案 \|`；② `\| F2 \| feat \| flywheel \| assist \| split \|  \| 已拆子项 \|`；③ 可选无关 `todo`；提案 `reason:'sse_idle_timeout'`+`assist`（关联语义可能命中 S80 文案）。 | 1. S80 与 F2 两行全文（或各单元格）与调用前全等——**未**改优先级、**未**改状态、**未**改分级；<br>2. 若追加新行，新行分级为 `assist` 而非 `auto`；不得把任何既有 `assist`/`manual` 行改成 `auto`；<br>3. 与 backlog「不改 done/split 行」「把未冻项标成 auto」属不做一致。 |
| UT-AUDIT-WRITE-12 | 不做：不改审计 schema / reason 名 | 前置：只读对照 S18/既有失败 reason 字面量（如 `sse_idle_timeout`）；提案使用该 reason；调用写入。 | 1. 落盘来源列若写 reason 则仍为夹具原串 `sse_idle_timeout`（或来源写 `audit` 而任务列保留原 reason 子串）——**不**要求/不实施 rename；<br>2. 本项测码**不**要求 `ALTER TABLE` 或改 NDJSON 字段名；<br>3. 与 **不做**「改审计 schema / reason 名」一致。 |
| UT-AUDIT-WRITE-13 | 多提案：仅缺失项追加，已关联项只调优先级或跳过 | 前置：队列表已有可关联 `sse_idle_timeout` 的 `todo`（优先级 `70`）；提案两项：① `sse_idle_timeout`+`assist`；② `circuit_open`+`assist`（队列表尚无）。 | 1. 写入后 `circuit_open`（或来源 `audit` 且任务含该 reason）新增恰好 1 条 `assist`+`todo` 行；<br>2. `sse_idle_timeout` 关联行仍恰好 1 条：或优先级按步长上限调整，或 skip 保持 `70`——**不得**复制第二行、不得改成 `auto`；<br>3. 不得因批量写入把任一行标 `auto`。 |
| UT-AUDIT-WRITE-14 | residual：本表不要求标 auto / 不要求 F23 CLI / 不要求本函数 git commit | 前置：只读 backlog F22 residual 与本小节断言范围；assist 写入成功的夹具一次。 | 1. PASS **不**要求新增行分级为 `auto`，亦**不**要求调用拆条双评；<br>2. PASS **不**要求存在 `--dry-run` CLI 或 `audit-reason-rank-cron.sh`（属 **F23** §2.56 `UT-AUDIT-CLI-*`）；<br>3. PASS **不**要求本函数执行 `git commit`/`push`；以「未标 auto / 无 CLI / 未 commit」判 FAIL 则本行失败。 |
| UT-AUDIT-WRITE-15 | 与 UT-AUDIT-RANK / UT-LOG-WRITE 分界：只落盘业务 backlog、不排行、不碰 process | 前置：写入函数入参仅为提案对象数组 + 业务 backlog markdown（**不**传 `ai_audit_logs` 行集作排行，或传入也被忽略）；临时目录含 process-backlog 哨兵；提案 1 条 `assist`。 | 1. 仍可追加 assist 或调优先级（F22 **不**实施 F21 样本/变化门控——门控属 F21；空列表由调用方传入）；<br>2. 测码断言：**未**调用 `rankAuditReasons`/`clusterAuditReasonProposals`（可 stub 计数为 0），**未**改 process-backlog 哨兵 hash；<br>3. 与 §2.54「F21 不写盘」、§2.52「F12 只改 process-backlog」分界清晰：本函数只消费提案写业务 backlog。 |

### 2.56 低频审计排行 CLI/cron 壳：串联 F21+F22、`--dry-run`、与 F13/process-decide 并存（F23）（`tests/ops/audit-reason-cli.test.js` → `scripts/automation/` CLI；可选 `audit-reason-rank-cron.sh`）

对应 **F23**（`docs/backlog.md` §F23；父项 **F2** 已拆）。现状：F21（§2.54）排行纯函数与 F22（§2.55）业务 backlog 落盘函数已可单测；F13（§2.53）串联流水线日志分析且只碰 process-backlog；`process-decide.js` + `process-decide-cron.sh`（§2.49）按「满 3 次」改 process-backlog。完成标准：**做**——提供可执行 CLI（及可选 `audit-reason-rank-cron.sh` 风格壳），默认读业务审计（可配置 SQLite/`ai_audit_logs` 导出夹具与可选 NDJSON 审计路径），串联 F21→F22；支持 `--dry-run`；独立 `automation_record` kind；与 F13、`process-decide` 并存。**不做**改日修选单/强制插入日修主路径、脚本内注册 crontab/Windows 任务、读流水线 NDJSON/cron 当主源、发邮件正文、改审计 schema。本机挂载属 **F24**。

**做**：

1. 在 `scripts/automation/` 存在可执行 Node CLI（契约建议文件名 `audit-reason-rank.js`；实现别名须在测码注释写明）。入口在被直接执行时（对齐 `process-decide.js` / F13 CLI 的 `process.argv[1].endsWith(...)` 守卫）解析 argv，至少支持：
   - `--dry-run`：只打印提案（stdout/stderr 可判定含 `reason` 与 `level`），**不**改写任何 `.md`；
   - 可选路径覆盖（建议 `--audit-db` / `--audit-export` / `--audit-ndjson` / `--backlog` / `--snapshot`，测码注释锁死选定旗标），使单测可指向临时 SQLite 或导出夹具 / NDJSON / 业务 backlog，而不碰仓库真文件与生产库。
2. **默认输入**：未覆盖路径时读业务审计主源——可配置 SQLite 中 `ai_audit_logs`（或实现声明的导出夹具路径）与可选业务审计 NDJSON；**不得**把 `logs/automation-runs.ndjson` / `logs/*cron*.log` 当默认主数据源（那属 F13）。缺文件/空表则按空行集处理。
3. **调用顺序**：先 F21 排行纯函数（§2.54）产出提案数组，再（非 dry-run）调 F22 写入（§2.55）。测码可用 spy/import 计数断言：dry-run 时 F22 写盘路径调用次数为 0；非 dry-run 且有可落盘提案时 F21 与 F22 各至少 1 次；F21 在 F22 之前。
4. **`--dry-run` 锁约**：临时目录内业务 `docs/backlog.md` 与哨兵 `docs/process-backlog.md` 调用前后 hash 全等；stdout（或约定的 JSON 打印）至少能解析出提案 `reason`（有提案时）或显式空列表语义（无提案/门控未过时）。
5. **非 dry-run 锁约**：对临时根目录断言——仅业务 `backlog.md`（及实现若写修订记录仍属该文件）可变；`process-backlog.md` 哨兵 hash 不变；不得改 `process-decide.js` / F13 CLI / `daily-fix.sh` / `weekly-scan.sh` 源文件。
6. **样本不足 / 自检未过路径**：审计夹具窗口总样本 &lt; F21 `MIN_SAMPLES`（或相对上次无意义变化使 F21 返回 `[]`）时，非 dry-run 亦**不**改业务 backlog（hash 全等）；与 backlog 单测锁「样本不足路径不改 md」字面一致。
7. **`automation_record`**：若入口（或 cron 壳）记录运行结局，`kind` 必须为**独立**值（契约建议 `audit-rank` / `audit-reason-rank` / `audit-rank-cron`，测码注释锁死），**不得**等于 `daily-fix`、`weekly-scan`、`daily-fix-cron`、`weekly-scan-cron`，亦**不得**等于 F13 分析 kind（如 `log-analyze` / `process-log-analyze` / `log-analyze-cron`）。单测写独立 `AUTOMATION_RUN_FILE` 临时 NDJSON 断言 `kind`；**必须** `AUTOMATION_NOTIFY_DISABLE=1`。
8. **与 F13 / process-decide 并存**：仓库同时保留 `process-decide-cron.sh`、F13 入口（若已合入）与 F23 入口（CLI 必有；cron 壳可选）。F23 **不**调用 `decide`/`decideFromRuns`，**不**读写 `process-decide-state.json`（默认禁止），**不**改 decide 的 `limit`/`threshold` 字面量；**不**调用 F11/F12，**不**把流水线 NDJSON 当主源；**不**删除或合并 F13 CLI / cron 壳。

**不做**：改 `daily-fix.sh` 选单逻辑或把审计排行强制串进日修主路径（源文件 hash 不变；脚本正文不得出现「每次日修必跑审计排行」的强制调用）；在脚本内执行 `crontab`、写 `/etc/cron.*`、或注册 Windows 任务计划（`schtasks` 等）；读流水线 `automation-runs.ndjson` / `*cron*.log` 当**主**数据源（属 **F1**/F13）；发邮件正文（通知另条；测时禁用发信）；改审计 schema / reason 名。

**residual**：本机任务计划/cron 挂载 F23 入口属 **F24**（manual）。本表 PASS **不**要求系统 crontab 已挂载、**不**要求改 `daily-fix.sh` 默认串联、**不**要求部署文档强制「日修后必跑审计排行」。

**测法**：`node:test` + `node:assert/strict`；建议 `tests/ops/audit-reason-cli.test.js`。① `fs.mkdtempSync` 搭临时根：可写业务 `docs/backlog.md` + 哨兵 `docs/process-backlog.md` + 审计夹具（临时 SQLite `ai_audit_logs` 或导出 JSON/CSV + 可选审计 NDJSON）+ 可选上次快照文件；② 用 `spawnSync('node', [cliPath, ...])` 或可导出的 `main(argv)`/`runAuditRank(opts)`（若导出，测码优先直调避免真 spawn）；③ dry-run / 非 dry-run / 样本不足三组对照 hash；④ stub 发信；spy 对流水线 `automation-runs.ndjson` / `*cron*.log` 的主源读取次数应为 0（除非测「不做」行显式监视）；⑤ 只读断言 `process-decide.js` 的 `COUNTED_KINDS` 与 F23 写入的 `kind` 无交集，且与 F13 kind 字面量无交集；⑥ **禁止**改真实仓库 `docs/*.md` / 安装系统 crontab / 连生产 SQLite。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-AUDIT-CLI-01 | CLI 入口存在且可被直接执行 | 前置：定位 `scripts/automation/audit-reason-rank.js`（或测码注释写明的等价 CLI 路径）；临时目录含空/最小审计夹具（空表或空导出）、可写业务 `backlog.md`；以 `node <cli> --dry-run` 并指向临时路径旗标（或导出 `main`）。 | 1. 进程退出码为 `0`（或约定的「无提案仍成功」非 0 策略须在测码注释锁死且 dry-run/非 dry-run 一致）；<br>2. 证明入口可执行（非仅导出库函数而无 CLI 守卫）；<br>3. 不抛未捕获异常导致信号杀进程。 |
| UT-AUDIT-CLI-02 | 默认串联顺序：先 F21 排行再（非 dry-run）F22 落盘 | 前置：临时审计夹具窗口样本 ≥ F21 `MIN_SAMPLES`，含足够成功分母 + 失败 `reason: 'sse_idle_timeout'`，且相对上次快照有意义变化（或省略快照使门控通过）；业务 backlog 队列表无可关联该项；spy/计数 F21 纯函数与 F22 写入函数（或等价 import）；**非** `--dry-run` 调用入口。 | 1. F21 排行调用次数 ≥ 1，且发生在 F22 写盘之前（调用序可判定）；<br>2. F22 写入调用次数 ≥ 1（有可落盘提案时）；<br>3. 落盘后队列表存在可匹配 `sse_idle_timeout`（或来源 `audit` 且任务含该 reason）的 `assist`+`todo` 行，或走调优先级路径时关联行优先级按步长上限变化——夹具选空关联以保证追加。 |
| UT-AUDIT-CLI-03 | `--dry-run` 后业务 backlog 原文不变 | 前置：临时 `docs/backlog.md` 写入唯一哨兵 `BUSINESS_BACKLOG_SENTINEL_F23_DRY` 并记录 hash；审计夹具必能产出提案；调用 CLI/`main` 带 `--dry-run` 与临时路径。 | 1. 调用后业务 `backlog.md` 与调用前 hash **全等**（逐字节）；<br>2. 哨兵 `process-backlog.md` hash 亦全等；<br>3. 与 backlog「`--dry-run`（只打印提案、不改 md）」及单测锁约字面一致。 |
| UT-AUDIT-CLI-04 | `--dry-run` 只打印提案（stdout 可判定） | 前置：同 UT-AUDIT-CLI-03 夹具（有 `sse_idle_timeout` 提案）；捕获 stdout+stderr 文本。 | 1. 合并输出含可判定子串 `sse_idle_timeout`，且含 `assist`（level；F21 仅为 assist，不得要求 `pending`）；<br>2. **不**出现「已写入 backlog」类成功落盘文案（若实现有该类文案）；<br>3. F22 写盘 API / `fs.writeFileSync` 对 `.md` 的调用次数为 0（spy 或 hash 已在 -03 证明）。 |
| UT-AUDIT-CLI-05 | 非 dry-run：临时目录只碰业务 backlog、不碰 process-backlog | 前置：临时根含 `docs/backlog.md`（空或无可关联队列表）与 `docs/process-backlog.md`（哨兵 `PROCESS_BACKLOG_SENTINEL_F23`，记 hash）；审计夹具可产出 assist 提案；**不加** `--dry-run`。 | 1. 业务 `backlog.md` 相对调用前发生变化，且新增/变更可匹配 `assist`+`todo` 或优先级调整（对照 §2.55）；<br>2. `docs/process-backlog.md` hash 与调用前全等；<br>3. 临时目录外仓库真实 `docs/backlog.md` / `docs/process-backlog.md` **未被**本用例改写（测码只操作临时路径）。 |
| UT-AUDIT-CLI-06 | 默认读业务审计（SQLite/导出 + 可选 NDJSON），非流水线主源 | 前置：A) 仅通过默认相对布局或显式审计旗标指向临时 SQLite/`ai_audit_logs` 导出（含 `reason:'upstream_http'`）与可选审计 NDJSON；**不**放置或放置但监视 `logs/automation-runs.ndjson` / `*cron*.log`；B) 若实现强制要求旗标，测码注释写明并测默认值常量指向业务审计而非流水线。 | 1. 非 dry-run 或 dry-run 打印结果中出现 `upstream_http`（或夹具主失败 reason）；<br>2. spy：对 `automation-runs.ndjson` / `*cron*.log` 作为主源的 `readFile` 次数为 0，或入口默认路径常量不含这两类流水线文件；<br>3. 证明输入契约为「业务审计 + 可选 NDJSON 审计」，与 §2.53 F13 / §2.54 UT-AUDIT-RANK-15 数据源分离一致。 |
| UT-AUDIT-CLI-07 | `automation_record` 独立 kind，不冒充日修/周扫/F13 计次 | 前置：`AUTOMATION_NOTIFY_DISABLE=1`；`AUTOMATION_RUN_FILE` 指向临时空 NDJSON；触发入口（或 cron 壳）在结束时记录一行（若实现选择「仅成功/失败才 record」，夹具走会 record 的路径；若 CLI **永不** record，则本行改为：静态/运行断言入口源码与默认参数**不**把 `kind` 设为下列禁值，且测码注释标明「无 record 亦 PASS」）。 | 1. 若写出记录：解析末行 JSON，`kind` ∈ 独立集合（如 `audit-rank` / `audit-reason-rank` / `audit-rank-cron`），**且** `kind` ∉ {`daily-fix`,`weekly-scan`,`daily-fix-cron`,`weekly-scan-cron`,`log-analyze`,`process-log-analyze`,`log-analyze-cron`}；<br>2. 对照只读 `process-decide.js` 的 `COUNTED_KINDS`：F23 的 `kind` **不是**其成员；亦**不等于** F13 测码锁死的分析 kind；<br>3. 输出无「已发送通知邮件」（发信禁用）。 |
| UT-AUDIT-CLI-08 | 与 F13 / process-decide 并存：不调 decide、不调 F11/F12、不改阈值/状态 | 前置：只读记录 `process-decide.js` 原文 hash 与 `threshold`/`limit`/`COUNTED_KINDS`；临时目录放置伪 `process-decide-state.json` 哨兵；spy `decide`/`decideFromRuns` 与 F11/F12 导出（若可 import）；跑一遍 F23 CLI（dry-run 与非 dry-run 各至少一次，或一次非 dry-run 足够）。 | 1. `process-decide.js` hash 不变；`decide`/`decideFromRuns` 调用次数为 0；F11/F12 调用次数为 0；<br>2. 伪 `process-decide-state.json` 原文不变；<br>3. `process-decide-cron.sh` 与（若已合入）F13 CLI/`process-log-analyze-cron.sh` 文件仍存在，本项实现**不**删除/合并进日修或 F13；证明「与 F13、process-decide 并存」。 |
| UT-AUDIT-CLI-09 | 可选 cron 壳：风格对齐且调 F23 CLI | 前置：若 `scripts/automation/audit-reason-rank-cron.sh` **不存在**，本行标记为 skip/软 PASS（注释：壳可选），但仍断言 CLI（UT-AUDIT-CLI-01）已满足「可执行入口」。若存在：只读对照 `process-decide-cron.sh` / F13 cron 壳（cd 项目根、日志重定向 `logs/…`、调用 node 脚本）；在临时/`AUTOMATION_*` 安全环境下 `bash` 该壳（可注入 env 指临时根，或测码只做源码静态断言+一次 `--dry-run` 子调用）。 | 1. 壳存在时：源码或运行可判定调用了 F23 CLI（`audit-reason-rank.js` 或等价），而非 `process-decide.js` / F13 CLI；<br>2. 壳存在时：日志重定向路径含独立名字（如 `audit-reason-rank-cron-`），**不**覆盖写入 `process-decide-cron-*.log` 或 `process-log-analyze-cron-*.log` 为唯一通道；<br>3. 壳**不**含 `crontab -`、`schtasks`、写 `/etc/cron` 的命令（静态扫描）。 |
| UT-AUDIT-CLI-10 | 样本不足路径：非 dry-run 亦不改 md | 前置：临时业务 `backlog.md` 记 hash；审计夹具窗口总样本严格 &lt; F21 `MIN_SAMPLES`（即使失败 reason 占比 100%）；**不加** `--dry-run` 调用入口。 | 1. 调用后业务 `backlog.md` hash 与调用前全等；<br>2. `process-backlog.md` 哨兵 hash 亦全等；<br>3. 与 backlog 单测锁「样本不足路径不改 md」及 F21「样本不足→空列表」一致（可另加对照：同 CLI、放大样本后非 dry-run 可变 md）。 |
| UT-AUDIT-CLI-11 | 不做：不改 daily-fix.sh 选单 / 不强制插入日修主路径 | 前置：记录 `scripts/automation/daily-fix.sh` 调用前 hash；执行本表 CLI 夹具（临时目录）。 | 1. `daily-fix.sh` hash 不变；<br>2. 静态读取 `daily-fix.sh`：**不**因本项新增「无条件调用 audit-reason-rank」的默认主路径步骤（允许注释中的可选说明，但不得变成必跑代码路径）；<br>3. 与 **不做**「改 daily-fix.sh 选单逻辑或强制插入日修主路径」一致。 |
| UT-AUDIT-CLI-12 | 不做：脚本内不注册系统 crontab / Windows 任务 | 前置：对 F23 CLI 源文件与（若存在）`audit-reason-rank-cron.sh` 做静态扫描；可选跑一次 CLI。 | 1. 源码中**不**出现可执行的 `crontab`、`schtasks`、`/etc/cron.` 写入配方（文档字符串举例可用，但不得是实际调用）；<br>2. 本表 PASS **不**要求本机已安装定时任务；<br>3. 与 **不做**「在脚本内注册系统 crontab / Windows 任务」及 residual「挂载见 F24」分界一致。 |
| UT-AUDIT-CLI-13 | 不做：不以流水线 NDJSON/cron 为主源；不发邮件正文；不改审计 schema | 前置：`AUTOMATION_NOTIFY_DISABLE=1`；stub/监视对 `automation-runs.ndjson` / `*cron*.log` 的主源读取、`sendMail` / `automation_notify_human`；只读对照既有 reason 字面量；跑 CLI dry-run 与非 dry-run 各一次（临时业务审计夹具）。 | 1. 流水线 NDJSON/cron **主源**读取次数为 0（对照 UT-AUDIT-CLI-06）；发信相关函数调用次数为 0，或仅被 disable 短路且无「已发送通知邮件」；<br>2. 本项实现**不**重命名既有失败 reason、**不**要求 `ALTER TABLE`；<br>3. 与 **不做**「读流水线 NDJSON/cron 当主数据源」「发邮件正文」「改审计 schema」一致。 |
| UT-AUDIT-CLI-14 | 无提案 / 自检未过：两类 md 均不变（含无意义变化） | 前置：临时审计夹具样本 ≥ `MIN_SAMPLES`，但相对上次快照无意义变化（同 top reason 且 delta 低于阈值）使 F21 返回 `[]`；或空审计表；业务与 process backlog 记 hash；分别跑 `--dry-run` 与非 dry-run。 | 1. 两次运行后两份 md hash 均与运行前全等；<br>2. dry-run 输出为空列表语义或明确「无提案」（可判定）；<br>3. 退出码仍为成功约定（与 UT-AUDIT-CLI-01 一致）。 |
| UT-AUDIT-CLI-15 | residual：不要求 F24 挂载 / 不要求日修默认串联审计排行 | 前置：只读 backlog F23 residual 与本小节断言范围；CLI 夹具已绿。 | 1. PASS **不**要求系统 crontab / 任务计划已挂载 F23；<br>2. PASS **不**要求改 `daily-fix.sh` 或部署文档把「每次日修必跑审计排行」写成仓库代码默认；<br>3. 以「未挂载 crontab / 日修未串联审计排行」判 FAIL 则本行失败——挂载属 **F24**。 |
| UT-AUDIT-CLI-16 | 与 UT-LOG-CLI / UT-AUDIT-WRITE / UT-PROCESS 分界：不碰 process、不实施满 3 次、不抢 F13 | 前置：临时审计夹具可产出提案；业务 backlog 可写；process-backlog 哨兵；可选放置流水线 NDJSON 含 `qa_failed` 但**不应**被本入口消费；非 dry-run 跑 F23。 | 1. 仅业务 `backlog.md` 可变；process-backlog 哨兵 hash 不变；队列表变更语义属 F22（assist/调优先级），**不**因流水线 `qa_failed` 追加 process 行；<br>2. **不**调用 F13 CLI / F11/F12；**不**要求 NDJSON 满 3 次才写入（门控属 F21 样本/变化，非 decide 计次）；<br>3. 证明 F23 只是业务审计排行壳，与 §2.53 F13、§2.49 decide 入口并存且数据源/落盘目标分离。 |
### 2.71 飞轮文档：F23 路径级 cron/任务计划可选挂载示例（F241）（`backend/src/tests/automation-harness-audit-rank-doc.test.js` → 只读 `docs/automation-harness.md` §6.2 + `scripts/automation/daily-fix.sh` / `weekly-scan.sh` 非注释正文 + F23 入口存在性；对照 §2.56 `UT-AUDIT-CLI-*`）

对应 **F241**（`docs/backlog.md` §F241；父项 **F24** 已拆）。现状：F23 入口已落地（`scripts/automation/audit-reason-rank-cron.sh` 调 `audit-reason-cli.js`，§2.56）；F141 已为 F13 补过同类可选挂载示例（§6.1）；**尚无** F23 侧的路径级 cron/任务计划文档示例。完成标准：**做**——`docs/automation-harness.md` 补**可选**路径级示例（本机 cron 或 Windows 任务计划低频调用 F23 入口），建议槽位与 F13 分析、`process-decide-cron` 及日修错开，写明与它们并存、互不替代；示例只给仓库相对路径与占位项目根，不含真实主机名、凭据、SMTP。**不做**——在本机执行 `crontab`/`schtasks` 或写 `/etc/cron.*`（属 **F242**）；改 `daily-fix.sh` / `weekly-scan.sh` 选单或默认串联排行；改 F21–F23 行为或 F21 自检阈值；改 `process-decide` 阈值或状态机；把 SMTP/仓库凭据写入文档；代做 **F141**。**residual**——本机是否真挂载见 **F242**（manual）。`it()` 标题须包含下表 ID。

**测法**：`node:test`；只读仓库文件，禁止执行 `crontab` / `schtasks` / 写 `/etc/cron.*`，禁止联网。① 按 ATX 切出 `docs/automation-harness.md` 的 `### 6.2` 至下一同级/上级标题为挂载示例语境；② 断言语境含 F23 壳或 CLI 相对路径字面量、「可选/非强制/非日修默认必跑」类表述、crontab 或任务计划示例行、错开槽位与并存措辞；③ 静态读 `daily-fix.sh` / `weekly-scan.sh` 去注释正文，断言未强制串联 `audit-reason-rank`；④ 全文扫描凭据实值形态（`smtp://user:pass@`、`ghp_`、长 `GITHUB_TOKEN` 赋值等）必须为 0。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-HARNESS-AUDIT-01 | automation-harness.md 存在且含 F23 挂载示例语境 | 前置：读取仓库根 `docs/automation-harness.md`；定位 §6.2（或含 `audit-reason-rank` 的挂载语境）。 | 1. 文件存在且非空；<br>2. 文档出现 `audit-reason-rank` 子串；<br>3. 语境含 `cron` 或「任务计划」/ `schtasks` 之一。 |
| UT-DOC-HARNESS-AUDIT-02 | 文档出现壳或 CLI 仓库相对路径字面量 | 前置：同上；对照 `scripts/automation/audit-reason-rank-cron.sh` 与 `scripts/automation/audit-reason-cli.js` 相对路径。 | 1. 文档至少出现其中一个相对路径字面量；<br>2. 出现的字面量对应的仓库文件真实存在；<br>3. 不使用虚构入口路径。 |
| UT-DOC-HARNESS-AUDIT-03 | 出现「可选」或等价「非日修默认必跑」表述 | 前置：§6.2 语境切片。 | 1. 语境含「可选」/「非强制」/「非日修默认必跑」之一；<br>2. **不得**出现无限定的「每次日修必跑排行」「日修主路径必串联」表述。 |
| UT-DOC-HARNESS-AUDIT-04 | 路径级示例：cron 与/或 Windows 任务计划调用 F23 入口 | 前置：§6.2 语境切片；检索 crontab 行（`分 时 … audit-reason-rank`）或「任务计划」/ `schtasks` 且含 F23 路径。 | 1. 至少一侧示例存在且含 F23 壳/CLI 相对路径；<br>2. **不得**用 `daily-fix.sh` 冒充排行入口；<br>3. 示例为可直接照抄的路径级写法（非只有散文）。 |
| UT-DOC-HARNESS-AUDIT-05 | 建议槽位：与 F13 分析、process-decide-cron 及日修错开 | 前置：§6.2 语境切片。 | 1. 语境含「错开」或「独立」+「低频」/「槽位」/「日修」组合；<br>2. **不得**把「与日修无条件同步阻塞」写成唯一挂法。 |
| UT-DOC-HARNESS-AUDIT-06 | 与 process-decide-cron、F13 分析并存、互不替代 | 前置：§6.2 语境切片与全文。 | 1. 文档出现 `process-decide-cron`；语境同时点名 F13 分析（含 `process-log-analyze` 字面量）；<br>2. 语境含「并存」且含「互不替代」（或等价）；<br>3. **不得**暗示装了排行作业可删掉/停跑 `process-decide-cron` 或 F13。 |
| UT-DOC-HARNESS-AUDIT-07 | 示例只用占位项目根与相对路径，无真实主机名必填 | 前置：§6.2 语境切片；扫描绝对路径与内网 FQDN 形态。 | 1. 调用目标含仓库相对路径 `scripts/automation/audit-reason-rank…`；<br>2. 出现的绝对路径仅为 `/path/to/…`、`<项目根>`、`%PROJECT_ROOT%`、`$PROJECT_ROOT` 之一类占位；<br>3. 不得出现 `*.corp` / `*.internal` / `*.lan` 形态的内网主机名必填。 |
| UT-DOC-HARNESS-AUDIT-08 | 文档不含 SMTP/仓库凭据实值 | 前置：`docs/automation-harness.md` 全文。 | 1. 无 `smtp://user:password@` 形态；<br>2. 无 `SMTP_PASS(WORD)=实值` 赋值；<br>3. 无 `ghp_` PAT 实值、无 `GITHUB_TOKEN=` 长密文赋值。 |
| UT-DOC-HARNESS-AUDIT-09 | daily-fix.sh / weekly-scan.sh 不因本项被改成强制串联排行 | 前置：读取两脚本，剥离整行 `#` 注释后的可执行正文。 | 1. `daily-fix.sh` 非注释正文不含 `audit-reason-rank` / `audit-reason-cli` 调用；<br>2. `weekly-scan.sh` 非注释正文同样不含；<br>3. 证明「可选挂载」未渗入日修/周扫默认主路径。 |
| UT-DOC-HARNESS-AUDIT-10 | 不做：本表不要求本机已挂载 crontab/任务计划（属 F242） | 前置：只读 backlog F241 **不做** 与本小节断言范围。 | 1. PASS **不**以 `crontab -l` / `schtasks /Query` 检出为条件；<br>2. 不得引入「必须已挂载」环境开关作为本表门槛；<br>3. 与 **不做**「在本机执行 crontab/schtasks 或写 /etc/cron.*」字面一致。 |
| UT-DOC-HARNESS-AUDIT-11 | 不做：不改 F21–F23 行为 / 不改 process-decide 阈值 / 不动 F141 §6.1 | 前置：只读 F23 入口存在性；`scripts/automation/process-decide.js` 源码；切出 §6.1 语境。 | 1. F23 壳或 CLI 文件存在（只读确认，本项不改其行为）；<br>2. `process-decide.js` 仍含既有 `threshold` / `limit` 逻辑（本表不改）；<br>3. §6.1 仍含 `process-log-analyze-cron.sh` 与 F142 挂载说明（F141 既有内容未被本项改写）。 |
| UT-DOC-HARNESS-AUDIT-12 | residual：真挂载属 F242；与 §2.56 UT-AUDIT-CLI 分界 | 前置：§6.2 语境切片。 | 1. 语境标明真挂载属 **F242**（或等价 residual）；<br>2. 本表 PASS **不**要求 CLI `--dry-run` 行为（属 §2.56 `UT-AUDIT-CLI-*`）；<br>3. 以「未真挂载 / CLI 行为未复测」判 FAIL 则本行失败。 |

### 2.72 审计排行本机挂载包装：调 F23 壳、业务 backlog 提案就地本地提交（F2421）（`tests/ops/audit-reason-rank-mount.test.js` → `scripts/automation/audit-reason-rank-mount.sh`；对照 F142 `process-log-analyze-mount.sh`）

对应 **F2421**（`docs/backlog.md` §F2421；父项 **F242** 已拆）。现状：F23 壳 `audit-reason-rank-cron.sh`（§2.56）只改业务 `docs/backlog.md`、不提交，直接挂载会让次日日修以 `dirty_worktree` 拒跑。完成标准：**做**——新增挂载包装：运行前 `docs/backlog.md` 已脏则不调 F23 并非零退出；否则调 F23 壳，无差分退出 0，有差分只提交 `docs/backlog.md` 到当前本地分支（不 push），提交被钩子取消则还原该文件并非零退出。**不做**——注册 crontab/任务计划（属 **F2422**）；改 F21–F23、`daily-fix.sh`、F142 挂载；`git push` / `git stash`。

**测法**：`node:test`；`fs.mkdtempSync` 建临时 git 仓，把挂载脚本拷到 `scripts/automation/`，旁边放桩 `audit-reason-rank-cron.sh`（按环境变量决定是否改 md、写调用标记）；临时 `HOME`、清掉 `GIT_*` 环境变量、`core.hooksPath` 指向临时钩子目录；禁止联网、禁止动真实仓库。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-AUDIT-MOUNT-01 | 桩不改 md：无新提交、退出 0 | 前置：干净临时仓；桩 F23 壳不改任何文件。 | 1. 退出码 `0`；<br>2. 桩被调用一次；<br>3. `HEAD` 不变，工作区干净。 |
| UT-AUDIT-MOUNT-02 | 桩改 md：恰一条本地提交且只含业务 backlog | 前置：干净临时仓含 `docs/backlog.md` 与 `docs/process-backlog.md`；桩向业务 backlog 追加一行。 | 1. 退出码 `0`；<br>2. 恰新增一条提交，变更文件只有 `docs/backlog.md`，首行符合 Conventional Commits；<br>3. `docs/process-backlog.md` 未变，工作区干净。 |
| UT-AUDIT-MOUNT-03 | 运行前 backlog 已脏：不调 F23、不提交、非零退出 | 前置：临时仓 `docs/backlog.md` 有未提交的人手改动。 | 1. 退出码非 `0`，输出说明 backlog 已有未提交改动；<br>2. 桩未被调用；<br>3. `HEAD` 不变，人手改动原样保留（不 stash、不还原）。 |
| UT-AUDIT-MOUNT-04 | 提交被钩子取消：还原 backlog、非零退出 | 前置：临时仓 `commit-msg` 钩子恒失败；桩改业务 backlog。 | 1. 退出码非 `0`；<br>2. `HEAD` 不变；<br>3. `docs/backlog.md` 工作区与暂存区均还原为 `HEAD`。 |
| UT-AUDIT-MOUNT-05 | 不做：不注册定时任务、不 push/stash、日修不引用 | 前置：只读脚本正文与 `scripts/automation/daily-fix.sh`。 | 1. 挂载脚本不含 `crontab`、`schtasks`、`git push`、`git stash`；<br>2. 头注释写明与 F13 挂载、`process-decide-cron`、日修并存且不注册系统定时任务；<br>3. `daily-fix.sh` 不引用 `audit-reason-rank-mount`。 |


### 2.60 PR Test plan 必须已执行（`tests/ops/pr-test-plan.test.js` → `scripts/check-pr-test-plan.js`；`qa.yml` 在 pull_request 上调用）

只检查 `## Test plan` 到下一个二级标题之间的勾选。其它小节里的 `- [ ]`（例如周扫待决）不算。空勾、没有该节、或节内没有任何条目，检查失败。`qa.yml` 在 `pull_request` 上调用；日修/周扫/拆条（`git-sandbox.sh`）与月报工作流在 `gh pr create` 之前调用同一脚本。`push` 到 `main` 没有 PR 正文，不在该事件上查。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-PR-PLAN-01 | 已勾选的条目通过 | 正文含 `## Test plan` 与一条 `- [x]` 说明。 | `checkTestPlan` 的 `ok === true`。 |
| UT-PR-PLAN-02 | 空勾失败 | 同一节里同时有 `- [ ]` 与 `- [x]`。 | `ok === false`，错误含该空勾的文字。 |
| UT-PR-PLAN-03 | 缺少小节或没有任何条目时失败 | 只有 Summary，或 Test plan 下没有勾选行。 | 错误分别指出缺少小节、没有任何条目。 |
| UT-PR-PLAN-04 | 其它小节的空勾不计入 | `## 需要你拍板` 下有 `- [ ]`，Test plan 下只有 `- [x]`。 | `ok === true`。 |
| UT-PR-PLAN-05 | qa.yml 在 pull_request 上调用本检查 | 只读 `.github/workflows/qa.yml`。 | 工作流含 `pull_request` 与 `check-pr-test-plan.js`。 |
| UT-PR-PLAN-06 | 开 PR 前调用同一检查 | 只读 `scripts/automation/lib/git-sandbox.sh` 与 `.github/workflows/vulnerability-report.yml`。 | 两处均含 `check-pr-test-plan.js`，且该引用出现在各自文件中第一次 `gh pr create` 之前。 |

### 2.61 历史行覆盖率前后端各 ≥60% 才放行（E15）（`tests/ops/qa-report-coverage-gate.test.js` → `scripts/format-qa-report.js` + `scripts/qa-report.sh` + `.githooks/pre-commit` + `.github/workflows/qa.yml`）

对应 **E15**（`docs/backlog.md` §E15）。硬口径沿用 §2.40 的 **Lines**；阈值常量为 `60`，**低于** 60 才拦截（`=== 60` 放行）。测法：`node:test`；用临时 `results.json` + `QA_REPORT_PATH` 隔离写报告，`spawnSync` 调 `format-qa-report.js` 断言退出码与 stderr/报告；其余静态读脚本、钩子、工作流；禁止跑真实全量前端 E2E、禁止改业务源码。除特别说明外前置均为：BE/lint/FE 为 PASS，db 为 SKIP 或 PASS，两端覆盖率采集命令 `exit 0`，未设 `QA_GATE=off`。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-QA-COV-GATE-01 | 后端 Lines 低于 60% → 门禁非 0 | 前置：`backendLineCoveragePct: 59.99`，`frontendLineCoveragePct: 80`。 | 1. `format-qa-report.js` 退出码 `=== 1`；<br>2. 后端覆盖率套件 `status === 'FAIL'` 且进入 `hasBlockingFailure`，前端覆盖率套件仍为 `PASS`；<br>3. stderr 含「质量门禁未通过」，报告 §1.1 后端判定为 `❌ FAIL`、前端为 `✅ PASS`。 |
| UT-QA-COV-GATE-02 | 前端 Lines 低于 60% → 门禁非 0 | 前置：`backendLineCoveragePct: 80`，`frontendLineCoveragePct: 59.99`。 | 1. 退出码 `=== 1`；<br>2. 前端覆盖率套件 `FAIL`、后端覆盖率套件 `PASS`；<br>3. 报告 §1.1 前端判定为 `❌ FAIL`，且不被其它 PASS 套件掩盖为整体 0 退出。 |
| UT-QA-COV-GATE-03 | 两端均低于 60% → 非 0，两端都被点名 | 前置：`backendLineCoveragePct: 12.3`，`frontendLineCoveragePct: 5`。 | 1. 退出码 `=== 1`；<br>2. 后端与前端覆盖率套件均 `FAIL`；<br>3. 报告 §2.4 与 §2.5 各自写出本端实际 Lines（`12.3%` / `5%`）与阈值 `60%`。 |
| UT-QA-COV-GATE-04 | 恰好 60% 放行（边界） | 前置：A）`backendLineCoveragePct: 60`、`frontendLineCoveragePct: 60`；B）经输出解析：后端 `# all files \| 60.00 \| 50 \| 50 \|`，前端 `Lines : 60%`。 | 1. A、B 退出码均 `=== 0`；<br>2. 两端覆盖率套件均 `PASS`；<br>3. 与 UT-QA-COV-GATE-01/02 合取证明阈值为「`< 60` 拦截、`>= 60` 放行」。 |
| UT-QA-COV-GATE-05 | 两端均 ≥60% 且其它套件通过 → 退出码 0 | 前置：`backendLineCoveragePct: 70.28`，`frontendLineCoveragePct: 61.96`（对齐 2026-12-01 基线）。 | 1. 退出码 `=== 0`；<br>2. 两端覆盖率套件 `PASS`，报告写出两端 Lines；<br>3. `QA_REPORT_PATH` 报告总体验收状态含 `ALL PASSED`。 |
| UT-QA-COV-GATE-06 | 比例过低与采集失败可区分 | 前置：A）后端 `backendLineCoveragePct: 40`（采集 `exit 0`）；B）后端 `backendCoverageCode: 1`、输出 `command not found`，前端 `80`；C）后端 `exit 0` 但输出无法解析 Lines，前端 `80`。 | 1. A、B、C 退出码均 `=== 1`；<br>2. A 的报告 §2.4 含「低于 60%」类文案与 `40%`，且**不含**「采集命令非 0」；<br>3. B 含「采集命令非 0」、**不含**「低于 60%」；C 含「未解析」/`N/A`、**不**把缺失值当 `0%` 报「低于 60%」（与 UT-QA-COV-08/10 合取）。 |
| UT-QA-COV-GATE-07 | 硬裁决只认 Lines，Branch/Stmts/Funcs 不参与 | 前置：A）Lines `65`，Branch `10`、Stmts `10`、Funcs `10`（两端同构造）；B）Lines `59`，Branch `99`、Stmts `99`、Funcs `99`（两端同构造）。 | 1. A 退出码 `=== 0`；<br>2. B 退出码 `=== 1`；<br>3. 静态：`format-qa-report.js` 阈值比较只读 `linePct`，**不**读 `branchPct`/`stmtsPct`/`funcsPct` 做 `< 60`、`< 40`、`< 50` 等比较。 |
| UT-QA-COV-GATE-08 | 既有套件 FAIL 与覆盖率低都阻断且互不掩盖 | 前置：A）`backendCode: 1`，两端 Lines 均 `90`；B）`backendLintCode: 1`，两端 Lines 均 `90`；C）全部既有套件 PASS，仅前端 Lines `59`。 | 1. A、B、C 退出码均 `=== 1`；<br>2. A、B 中覆盖率套件仍为 `PASS`，只有对应测试/lint 套件 `FAIL`；<br>3. C 中只有前端覆盖率套件 `FAIL`，其余 `PASS`（与 UT-QA-COV-16 合取）。 |
| UT-QA-COV-GATE-09 | `QA_GATE=off` 仍可放行，覆盖率结论保留 | 前置：设置 `QA_GATE=off`；两端 Lines 均为 `12`。 | 1. 退出码 `=== 0`；<br>2. stderr/stdout 含 `QA_GATE=off` 放行提示；<br>3. 报告 §1.1 仍把两端判定写为 `❌ FAIL`，总体验收状态**不**含 `ALL PASSED`。 |
| UT-QA-COV-GATE-10 | 覆盖率字段缺失（旧载荷）不触发 60% 裁决 | 前置：`results.json` 不含任何 `backend*Coverage*` / `frontend*Coverage*` 字段；其余套件 PASS。 | 1. 退出码 `=== 0`；<br>2. 两端覆盖率套件 `status === 'SKIP'`、`display === 'N/A'`；<br>3. 不得把缺失当 `0%` 判「低于 60%」（保证 §2.16 `UT-QA-LINT-*` 旧载荷用例不被 E15 破坏）。 |
| UT-QA-COV-GATE-11 | 本地钩子与 `qa.yml` 经同一入口 `qa-report.sh` 拦截 | 前置：静态读 `.githooks/pre-commit`、`.github/workflows/qa.yml`、`scripts/qa-report.sh`。 | 1. `pre-commit` 调用 `./scripts/qa-report.sh`，其非 0 → `exit 1`；<br>2. `qa.yml` 的「运行全栈质量门禁」步骤执行 `./scripts/qa-report.sh`，该步骤**无** `continue-on-error: true`；<br>3. `qa-report.sh` 以 `format-qa-report.js` 的退出码（`GATE_CODE`）作为自身退出码；仓库内**不存在**第二处硬编码 60% 阈值的脚本或工作流步骤。 |
| UT-QA-COV-GATE-12 | 不靠缩小口径过门槛 | 前置：静态读 `backend/package.json` `scripts["test:coverage"]` 与前端 Vitest coverage 配置。 | 1. 后端仍 include `src/**`、exclude `src/tests/**`（同 UT-QA-COV-02）；<br>2. 前端 coverage include 仍为 `src/**` 级别，**不**含 `e2e/**`，且 exclude 未新增 `src` 下业务目录或单文件（同 UT-QA-COV-04）；<br>3. FAIL：为过 60% 缩小 include 或增加业务源码 exclude。 |

### 2.62 PR 新增可执行行行覆盖率 <80% 则 CI 失败（E16）（`tests/ops/diff-coverage-gate.test.js` → `scripts/check-diff-coverage.js` + `.github/workflows/qa.yml` + `.githooks/pre-commit` + `scripts/qa-report.sh`）

对应 **E16**（`docs/backlog.md` §E16）。口径：只统计本次 PR diff（`base...head`，新版本侧）新增行中、且在 lcov 里带 `DA:` 记录的**可执行行**，前后端合并后算一个比例；`covered / total * 100 < 80` 失败（`=== 80` 放行）。脚本导出纯函数 `parseAddedLines(diffText)`、`parseLcov(lcovText, { root })`、`evaluateDiffCoverage({ diffText, lcov })`（返回 `{ ok, pct, covered, total, files, errors }`）与常量 `DIFF_COVERAGE_THRESHOLD = 80`；CLI 读 `PR_BASE_SHA` / `PR_HEAD_SHA` 与前后端 lcov 路径，失败 `exit 1`。测法：`node:test`；纯函数用内联 unified diff（`-U0`）与 lcov 文本夹具；CLI 用 `os.tmpdir()` 下临时 git 仓库，**禁止**在工作区真实 `git commit`、禁止联网、禁止跑全量前端 E2E；静态用例只读脚本、钩子、工作流。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DIFF-COV-01 | 解析 diff 新增行（新版本行号） | 前置：`parseAddedLines` 喂 `-U0` diff：A）`backend/src/a.js` 两个 hunk，分别 `@@ -3,0 +4,2 @@`、`@@ -10 +12,3 @@`（含 `+++ b/backend/src/a.js`）；B）仅删行文件；C）整文件删除（`+++ /dev/null`）；D）纯重命名无内容变更。 | 1. A 返回 `backend/src/a.js` 的行号 `[4,5,12,13,14]`，路径相对仓库根；<br>2. B、C、D 均**不**产生任何新增行；<br>3. 删除行不进入结果。 |
| UT-DIFF-COV-02 | 解析 lcov：`DA` 才是可执行行，路径归一到仓库根 | 前置：`parseLcov` 喂两份 lcov：后端 `SF:src/a.js`（root=`backend`），前端 `SF:/abs/ws/frontend/src/b.ts`（root=`frontend`，绝对路径）；各含 `DA:1,3`、`DA:2,0`，无第 3 行记录。 | 1. 键为 `backend/src/a.js` 与 `frontend/src/b.ts`；<br>2. 第 1 行已覆盖（命中数 `> 0`），第 2 行未覆盖（命中数 `=== 0`）；<br>3. 第 3 行（无 `DA`）不属于可执行行。 |
| UT-DIFF-COV-03 | 只数可执行行：空行/注释行不进分母 | 前置：`backend/src/a.js` diff 新增第 1–10 行；lcov 仅 `DA` 第 2、4、6、8、10 行，其中 2、4、6、8 命中 `> 0`，第 10 行命中 `0`。 | 1. `total === 5`、`covered === 4`、`pct === 80`；<br>2. `ok === true`（边界放行）；<br>3. 第 1、3、5、7、9 行不计入分子分母。 |
| UT-DIFF-COV-04 | 低于 80% 失败并指出未覆盖行 | 前置：新增 10 条可执行行，7 条命中、3 条为 `DA:n,0`；CLI 或 `evaluateDiffCoverage`；其余 CI 步骤无关。 | 1. `ok === false`、CLI 退出码 `=== 1`；<br>2. 输出含实际 `70%`、阈值 `80%` 与「新增」语义；<br>3. 输出列出 3 条未覆盖的 `backend/src/a.js:行号`（`文件:行`）。 |
| UT-DIFF-COV-05 | 阈值边界：`80` 放行，`79.5` 失败 | 前置：A）4/5 命中；B）159/200 命中（`79.5%`）；C）7/9 命中；D）静态读脚本。 | 1. A 的 `ok === true`；B、C 的 `ok === false`；<br>2. D：`DIFF_COVERAGE_THRESHOLD === 80`，比较为 `pct < DIFF_COVERAGE_THRESHOLD` 失败，且数值 `80` 在脚本中只定义一处；<br>3. 比例不做四舍五入后再比较（`79.5` 不被进位成 `80`）。 |
| UT-DIFF-COV-06 | 命中数为 0 视为未覆盖，`>0` 视为已覆盖 | 前置：某新增行 `DA:7,0`，另一行 `DA:8,1`，再一行 `DA:9,250`。 | 1. 第 7 行记未覆盖；<br>2. 第 8、9 行记已覆盖，不因命中次数大小有别；<br>3. `covered === 2`、`total === 3`。 |
| UT-DIFF-COV-07 | 测试文件与 E2E 不计入 | 前置：diff 新增行落在 `backend/src/tests/x.test.js`、`frontend/e2e/main.spec.ts`、`frontend/src/utils/x.test.ts`、`frontend/src/utils/x.spec.ts`，且夹具 lcov 故意给这些文件全 `DA:n,0`；另有一份只含上述文件的 diff。 | 1. 这些文件的新增行不进 `total`，不计入未覆盖；<br>2. 只改测试文件的 PR：`total === 0`，`ok === true`；<br>3. 与测试文件混在一个 PR 里的业务源码仍按其自身 lcov 记录计算。 |
| UT-DIFF-COV-08 | 非源码文件不计入 | 前置：diff 新增行落在 `docs/test_cases.md`、`scripts/foo.sh`、`.github/workflows/qa.yml`、`backend/package.json`、`frontend/src/assets/a.css`；lcov 无这些文件。 | 1. 均不进 `total`，不因「lcov 缺失」报错；<br>2. 这类 PR 的 `ok === true`；<br>3. 范围限定：前后端 `src/` 下 `.js/.mjs/.cjs/.ts/.tsx/.vue` 非测试、非 `.d.ts` 文件。 |
| UT-DIFF-COV-09 | 无新增可执行行不是 0%，直接放行 | 前置：A）diff 为空；B）新增行全是注释/空行（lcov 无对应 `DA`）；C）只改文档。 | 1. A、B、C 的 CLI 退出码均 `=== 0`；<br>2. 输出含「无新增可执行行」（或 `N/A`）语义，**不**把 `0/0` 当 `0%` 报失败；<br>3. 此情形不要求 lcov 文件存在。 |
| UT-DIFF-COV-10 | 不补存量：未改动行的低覆盖不计入 | 前置：`backend/src/old.js` lcov 有 100 条可执行行且全 `DA:n,0`；diff 只在该文件新增 5 行（第 101–105 行），均 `DA:n,1`。 | 1. `total === 5`、`covered === 5`、`pct === 100`、`ok === true`；<br>2. 未改动的 100 行不进分母；<br>3. 被修改的行以新版本行号计为「新增」，按新版本命中数判定。 |
| UT-DIFF-COV-11 | 前后端合并成一个比例 | 前置：A）后端 10/10，前端 6/10；B）后端 4/4，前端 1/6；C）后端 8/10，前端 8/10。 | 1. A 合并 16/20 = `80%`，`ok === true`（前端单独 60% 不单独失败）；<br>2. B 合并 5/10 = `50%`，`ok === false`（后端 100% 不掩盖前端）；<br>3. C 合并 `80%`，`ok === true`；输出同时给出 backend / frontend 各自 `covered/total` 分项。 |
| UT-DIFF-COV-12 | 新增源码文件全无测试 → 0% 失败；不在 lcov 中也失败 | 前置：A）新增 `backend/src/new.js` 共 20 条可执行行，lcov 记录均 `DA:n,0`；B）新增 `frontend/src/utils/new.ts`（范围内源码），但 lcov 里没有该文件。 | 1. A `pct === 0`、`ok === false`；<br>2. B `ok === false`，错误点名 `frontend/src/utils/new.ts` 且含「未出现在覆盖率报告」语义；<br>3. 不允许因文件缺席 lcov 而静默放行。 |
| UT-DIFF-COV-13 | 覆盖率产物缺失/无法解析与比例过低可区分 | 前置：diff 含范围内源码新增行；A）lcov 文件不存在；B）lcov 为空文件；C）lcov 内容非法（无 `SF:`/`DA:`）；对照 UT-DIFF-COV-04 的低比例。 | 1. A、B、C 退出码均 `=== 1`；<br>2. 输出含「无法读取/解析覆盖率」语义，**不含**「低于 80%」，**不**当作 `0%`；<br>3. UT-DIFF-COV-04 的输出反之含「低于 80%」且不含「无法读取」。 |
| UT-DIFF-COV-14 | Branch/Stmts/Funcs 不参与裁决 | 前置：lcov 含 `BRF:10`/`BRH:0`、`FNF:10`/`FNH:0`，但新增行 `DA` 全命中；另一份 `DA` 命中 7/10 而 `BRH`/`FNH` 全满。 | 1. 前者 `ok === true`；<br>2. 后者 `ok === false`；<br>3. 脚本不读取 `BRDA`/`BRF`/`FNF` 做阈值比较。 |
| UT-DIFF-COV-15 | CLI 端到端：临时仓库 base→head 的真实 diff | 前置：`os.tmpdir()` 下临时 git 仓库，base 提交含 `backend/src/a.js`（5 行）；head 提交追加 10 行；构造 lcov 文件，命中 7/10；设 `PR_BASE_SHA` / `PR_HEAD_SHA` 并传 lcov 路径；对照同仓库命中 8/10 的 lcov。 | 1. 7/10 → 退出码 `=== 1`，输出 `70%`；<br>2. 8/10 → 退出码 `=== 0`；<br>3. 只统计 `base...head` 范围内的新增行（base 里已存在的 5 行不计）。 |
| UT-DIFF-COV-16 | `qa.yml` 仅在 PR 上执行，且不可忽略失败 | 前置：只读 `.github/workflows/qa.yml`。 | 1. 存在调用 `check-diff-coverage.js` 的步骤，`if` 为 `github.event_name == 'pull_request'`；<br>2. 该步骤 `env` 含 `PR_BASE_SHA`（`github.event.pull_request.base.sha`）与 `PR_HEAD_SHA`（`…head.sha`），**无** `continue-on-error: true`；<br>3. 检出 `fetch-depth: 0`；该步骤位于「运行全栈质量门禁」之后（lcov 已产出），且 `push` 到 `main` 时不执行。 |
| UT-DIFF-COV-17 | 本地不跑 diff 覆盖率，且与 E15 历史门槛互不侵入 | 前置：静态读 `.githooks/pre-commit`、`scripts/qa-report.sh`、`scripts/format-qa-report.js`、`scripts/check-diff-coverage.js`。 | 1. `pre-commit` 与 `qa-report.sh` 均**不**调用 `check-diff-coverage.js`；<br>2. `format-qa-report.js` 仍只有 `COVERAGE_LINES_MIN = 60`，**不**含 `80` 阈值比较（与 UT-QA-COV-11 合取）；<br>3. `check-diff-coverage.js` **不**读写 `results.json` / `docs/qa_report.md`，**不**含 `60` 历史阈值比较。 |
| UT-DIFF-COV-18 | lcov 产物来自既有覆盖率口径，不缩范围、不含 E2E | 前置：静态读 `backend/package.json` `test:coverage`、前端 Vitest coverage 配置及 `qa.yml`。 | 1. 后端仍 include `src/**`、exclude `src/tests/**`，前端 include 仍为 `src/**`；后端（命令或封装脚本，含 `--test-reporter=lcov` 或等价）与前端（`coverage.reporter` 含 `lcov`）均能产出 lcov 文件，路径与 `qa.yml` 传给 `check-diff-coverage.js` 的参数一致；<br>2. 未给 `e2e/**` 或 Playwright 输出做 lcov 采集；<br>3. 未为过门槛新增 `src` 下业务文件的 exclude。 |


### 2.64 真实全栈冒烟的结论判定与默认流程隔离（E18）（`tests/ops/smoke-judge.test.js` → `scripts/smoke/judge-smoke.mjs` + `.github/workflows/smoke.yml`；冒烟本体 `frontend/smoke/real-stack.spec.ts`）

对应 **E18**（`docs/backlog.md` §E18）。冒烟本体不 mock 业务接口，由 `node scripts/smoke/run-real-smoke.mjs` 或 `smoke.yml` 手动运行，**不在**默认 `qa-report.sh` / pre-commit / `qa.yml` 中执行。本节单测只锁结论判定纯函数与「默认流程不接入」的静态契约，不在单测内起浏览器。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-SMOKE-01 | 退出 0 且全部通过判 PASS | 前置：`judgeSmokeRun({ exitCode: 0, output: '5 passed (4.4s)' })`。 | 1. `status === 'PASS'`；2. `pass === 5`，`fail === 0`。 |
| UT-SMOKE-02 | 存在失败用例判 FAIL | 前置：输出含 `1 failed` 与 `4 passed`，分别取退出码 1 与 0。 | 1. 两种情况 `status === 'FAIL'`；2. 原因分别为 `nonzero_exit` / `failed_tests`。 |
| UT-SMOKE-03 | 退出 0 但零通过判 FAIL（防静默空跑） | 前置：输出 `No tests found`，退出码 0。 | 1. `status === 'FAIL'`；2. 原因 `no_tests_passed`。 |
| UT-SMOKE-04 | 浏览器缺失不静默 SKIP | 前置：输出含 `Executable doesn't exist`，退出码 1。 | 1. `status === 'FAIL'`（手动 / 部署前必须真跑）。 |
| UT-SMOKE-05 | 默认质量门禁不接入冒烟 | 前置：静态读 `scripts/qa-report.sh`、`scripts/format-qa-report.js`、`.githooks/pre-commit`、`.github/workflows/qa.yml`。 | 1. 四个文件均不含 `run-real-smoke` / `playwright.smoke.config` / `smoke.yml`；2. 默认流程行为与未接入前一致。 |
| UT-SMOKE-06 | 冒烟工作流仅手动或被复用触发 | 前置：静态读 `.github/workflows/smoke.yml` 的 `on:` 块。 | 1. 含 `workflow_dispatch` 与 `workflow_call`；2. 不含 `push` / `pull_request` / `schedule`。 |
| UT-SMOKE-07 | 发布前阻断：deploy 依赖冒烟 | 前置：静态读 `.github/workflows/deploy.yml`。 | 1. 存在 `smoke` job 且 `uses: ./.github/workflows/smoke.yml`；2. `build-and-deploy` 含 `needs: smoke`。 |
| UT-SMOKE-08 | 发布后只读探活接线 | 前置：静态读 `deploy.yml`。 | 1. 探活步骤位于 ECS 原子部署之后、部署摘要之前；2. 请求 `${PROBE_BASE}/api/health` 并校验 `"ok": true`；3. 探活不依赖 `jq`。 |


### 2.67 S332 RUM：`VITE_RUM_ENDPOINT` 纳入 `frontend/.env.example` 与部署文档 §3（E17 三方一致；默认空=禁用）（`tests/ops/deployment-env-doc.test.js` 扩展或 `rum-env-doc.test.js` → 只读 `frontend/.env.example` + `docs/deployment-and-operations.md` §3 + `frontend/src/**` `import.meta.env`；对照 §2.41 / §4.13）

对应 **S332**（`docs/backlog.md` §S332）。回归点：S331 引入 `%VITE_RUM_ENDPOINT%` 后，若未进 `frontend/.env.example` 与部署 §3 前端表，E17 在键补齐后会红，或运维按文档配置时漏项；默认非空会与「空则禁用」门控冲突。本项锁该键名三方出现、example 默认空、§3 说明默认空=禁用且生产由宿主/CI 填写；**不**锁 RUM HTML 门控变换（属 **S331** §4.13），**不**要求把真实 endpoint 写入仓库（属 **S333**）。

**契约要点**（断言对象）：

1. `frontend/.env.example` 出现键 **`VITE_RUM_ENDPOINT`**，赋值侧默认**留空**（`VITE_RUM_ENDPOINT=` 或等价值为空/仅空白）；紧邻注释须写明留空则禁用 RUM（与 S331 空 endpoint 不加载一致）。
2. `docs/deployment-and-operations.md` §3 **前端**表第一列含同名 **`VITE_RUM_ENDPOINT`**；说明列须可判定「默认空=禁用」，并写明生产构建由运维在宿主 `frontend/.env.production` 或 CI 注入同名键填写（对齐 `cp .env.example → .env.production` 流程）。
3. 前端源码存在只读 `import.meta.env.VITE_RUM_ENDPOINT`（或 `import.meta.env['VITE_RUM_ENDPOINT']` / `["VITE_RUM_ENDPOINT"]`）访问形，以满足 E17「`VITE_` 只查前端」；优先复用 S331 已加封装，**不得**为凑绿删掉 `index.html` 的 `%VITE_RUM_ENDPOINT%`。
4. 既有 `VITE_SENTRY_*`（至少 `VITE_SENTRY_DSN`）等已在 example / §3 / 代码的行**不破**；不得放宽或删改 §2.41 E17 其它断言。
5. example 与 §3 **不得**粘贴完整现网 RUM endpoint 查询串（可用空值/占位说明；负向禁止 `log.aliyuncs.com/rum` 类完整现网 URL）。

**测法**：`node:test`；建议扩展 `tests/ops/deployment-env-doc.test.js`（与 **E17** 同解析工具）或新建 `rum-env-doc.test.js`。① 按 §2.41 算法解析 `frontend/.env.example` 键与值、切部署文档 §3 表第一列得 `T`；② 扫 `frontend/src/**` 的 `import.meta.env` 访问形；③ 只读断言字符串与负向子串，禁止启动 Vite/浏览器/发网、禁止以真实现网 endpoint 作期望值。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-RUM-01 | `frontend/.env.example` 含 `VITE_RUM_ENDPOINT` 且默认空 | 前置：按 §2.41 `UT-DOC-DEPLOY-17` 规则解析 `frontend/.env.example`；定位 `KEY=VALUE` 行中 `KEY === 'VITE_RUM_ENDPOINT'`。 | 1. 存在该键（`F` 含 `VITE_RUM_ENDPOINT`）；<br>2. 该行 `=` 右侧经 trim 后长度为 **0**（默认空；**不得**填非空现网/占位 URL 作为仓库默认）；<br>3. 纯注释行 `# VITE_RUM_ENDPOINT=...` **不**算已纳入键（须为可解析的 `KEY=` 行）。 |
| UT-DOC-RUM-02 | example 注释写明留空则禁用 RUM | 前置：同文件 UTF-8；取 `VITE_RUM_ENDPOINT=` 行及其前连续注释块（`#` 行）与同行尾注。 | 1. 注释文本须能匹配「留空 / 空 / 未设」类语义 **与** 「禁用 / 不加载 / 不开启」RUM（或等价「空则不启用阿里云 RUM」）；<br>2. 与 S331「空 endpoint 不加载 SDK」同向；<br>3. **不得**写「未配置仍默认上报 / 默认启用」。 |
| UT-DOC-RUM-03 | 部署文档 §3 前端表第一列含 `VITE_RUM_ENDPOINT` | 前置：同 `UT-DOC-DEPLOY-01/02` 切出 §3；在前端生产构建配置表（标题含「前端」或同节前端表）解析第一列得 `T`（或全 §3 `T`）。 | 1. `VITE_RUM_ENDPOINT` ∈ `T`；<br>2. 失败信息须能点名缺失键与「§3 表」侧；<br>3. 仅出现在散文/§6 字典、未进 §3 表第一列 → 本行 FAIL。 |
| UT-DOC-RUM-04 | §3 同行说明：默认空=禁用；生产由宿主/CI 填写 | 前置：定位 §3 表中第一列为 `VITE_RUM_ENDPOINT` 的数据行；读说明/默认值列全文。 | 1. 说明须可判定默认**空则禁用**（可写「空则禁用」「留空不启用」等）；<br>2. 须写明生产构建由运维在 `frontend/.env.production` **或** CI/宿主注入同名键填写（点名 `.env.production` 与/或「CI 注入」之一即可）；<br>3. **不得**要求把真实 endpoint 写入仓库 example 或公开文档正文。 |
| UT-DOC-RUM-05 | 前端源码存在 `import.meta.env.VITE_RUM_ENDPOINT` 访问形 | 前置：扫描 `frontend/src/**`（`.ts`/`.tsx`/`.vue`/`.js`）；对照 E17 `UT-DOC-DEPLOY-04`。 | 1. 至少一处出现 `import.meta.env.VITE_RUM_ENDPOINT` 或 `import.meta.env['VITE_RUM_ENDPOINT']` / `import.meta.env["VITE_RUM_ENDPOINT"]`；<br>2. 仅 `index.html` 的 `%VITE_RUM_ENDPOINT%` **不足以**本行 PASS（E17 现行只认 `frontend/src/**`）；允许复用 S331 只读薄封装；<br>3. 仅后端/`docs` 字符串提及同名 → FAIL。 |
| UT-DOC-RUM-06 | 三方合取：example、§3、`import.meta.env` 同时含该键 | 前置：一次性加载 example 键集 `F`、§3 `T`、前端源码扫描；在仓库真实文件上断言（非仅夹具）。 | 1. `VITE_RUM_ENDPOINT` ∈ `F` 且 ∈ `T`；<br>2. 前端源码满足 UT-DOC-RUM-05 访问形；<br>3. 任一侧缺失则本 `it` 失败；与 backlog「E17 风格锁三方均出现该键名」一致。 |
| UT-DOC-RUM-07 | 既有 `VITE_SENTRY_*` 等行不破 | 前置：解析合入后的 `frontend/.env.example`、§3 `T`、前端 `import.meta.env`；至少锁定 `VITE_SENTRY_DSN`，并抽查 `VITE_API_BASE_URL` 或 `VITE_SENTRY_TRACES_SAMPLE_RATE` 之一。 | 1. `VITE_SENTRY_DSN` 仍 ∈ `F`、∈ `T`，且前端源码仍有对应 `import.meta.env` 访问形；<br>2. 抽查的另一既有 `VITE_*` 键同样三方仍在；<br>3. **不得**为纳入 RUM 键而删除/改名既有 Sentry/API 键，或放宽 §2.41 对其它键的断言。 |
| UT-DOC-RUM-08 | example/§3 无完整现网 rum endpoint；`index.html` 仍保留 `%VITE_RUM_ENDPOINT%` | 前置：只读 `frontend/.env.example`、§3 切片、`frontend/index.html`；负向检索 `log.aliyuncs.com/rum`；对照 §4.13 `UT-FE-RUM-02`。 | 1. example 与 §3 正文**不得**出现含 `log.aliyuncs.com/rum` 的完整现网 URL/查询串（空值与「由运维填写」说明允许）；<br>2. `frontend/index.html` 仍精确含子串 `%VITE_RUM_ENDPOINT%`（**不得**为凑 E17 删掉 HTML 占位）；<br>3. 本行**不**断言 RUM SDK 加载/MODE 映射（那些属 §4.13）；**不**要求仓库内存在已填真实值的 `.env.production`。 |

### 2.68 S30 `AI_APPROX_CACHE_ENABLED` 纳入 `.env.example`、部署文档 §3 与白皮书（E17 三方一致；默认 false）（`tests/ops/deployment-env-doc.test.js` 扩展或 `approx-cache-env-doc.test.js` → 只读 `backend/.env.example` + `docs/deployment-and-operations.md` §3 + `docs/security-ai-guard.md` + `backend/src/**` `process.env`；对照 §2.41 / §2.66）

对应 **S30**（`docs/backlog.md` §S30）。回归点：`isApproxCacheEnabled` 已读该开关且代码默认关，但键若只出现在白皮书（**S29** §2.66），运维按 `backend/.env.example` 与部署 §3 配置会漏项；E17 在键尚未进入 example 时按 residual **不**因「代码有读、表无该名」单独红。本项锁该键名在 example、§3 表、白皮书同时出现，注释/说明可判定「未设或非 `true`/`1` 关闭」，且 `isApproxCacheEnabled` 默认返回值保持关闭。表→代码须落在 **generate 实际判定开关的读路径**（`isApproxCacheEnabled` 或其被该函数调用的同文件读开关 helper），不得用无调用方的死函数字面凑绿。**不**锁 S27 命中/个性化/模型版本契约（§2.65 / §3.32），**不**要求生产打开开关（属 **S32**）。

**契约要点**（断言对象）：

1. `backend/.env.example` 出现可解析 `KEY=` 行 **`AI_APPROX_CACHE_ENABLED`**（纯 `#` 注释行不算）；`=` 右侧 trim 后小写**不得**为 `true` 或 `1`；紧邻注释须写明未设或非 `true`/`1` 时关闭（与 `isApproxCacheEnabled` 一致）。
2. `docs/deployment-and-operations.md` §3 **后端**表第一列含同名；说明/默认值列须可判定默认关闭，并写明生产是否打开属运维（**不得**写生产必须打开）。仅散文 / §6 字典出现同名、未进 §3 表第一列 → FAIL。
3. `docs/security-ai-guard.md` 出现精确子串 **`AI_APPROX_CACHE_ENABLED`**，且同一段落或相邻句可判定代码默认关闭（`默认` + `false` / 「未设」关闭 / 「非 `true`/`1` 关闭」之一）。S29 若已写明，本项仍锁该句不得被删掉或改成默认开启。
4. 后端业务源码（`backend/src/**`，**排除** `backend/src/tests/**`）须出现 `process.env.AI_APPROX_CACHE_ENABLED`（或 `process.env['AI_APPROX_CACHE_ENABLED']` / `["AI_APPROX_CACHE_ENABLED"]`）。仅 `env.AI_APPROX_CACHE_ENABLED` 默认参数读、或仅测试文件访问 → 不足以满足 E17「表→代码」。该访问形须落在 `isApproxCacheEnabled` 函数体，或落在被 `isApproxCacheEnabled` **实际调用**的同文件读开关 helper 体内。仅出现在无调用方的导出函数 / 注释口头提及 → FAIL。`answer/generate` 判定开关须继续调用 `isApproxCacheEnabled()`。**不得**改 `isApproxCacheEnabled` 在未设 / 非 `true`/`1` 时返回 `false`。
5. 既有 `AI_REQUIRE_SIGNED_HEADERS`（以及抽查 `AI_METRICS_TOKEN` 或 `AI_GUARD_ENABLED` 之一）在 example / §3 / 代码访问形仍在；不得为纳入本键而删改既有行或放宽 §2.41 对其它键的断言。

**测法**：`node:test`；建议扩展 `tests/ops/deployment-env-doc.test.js`（与 **E17** 同解析工具）或新建 `approx-cache-env-doc.test.js`。① 按 §2.41 算法解析 `backend/.env.example` 键与值、切部署文档 §3 表第一列得 `T`；② 扫 `backend/src/**`（排除 `tests`）的 `process.env` 访问形，并切出 `answer-approx-cache.js` 的 `isApproxCacheEnabled`（及被其调用的读开关 helper）函数体，核对访问形是否落在该读路径；夹具「仅无调用方函数含访问形」须判失败；③ 只读 `server-express.js` generate 路径是否调用 `isApproxCacheEnabled()`；④ 只读 `docs/security-ai-guard.md` 与 `isApproxCacheEnabled`（删除 env 后调用）；禁止启动 Express / 连 Redis / 发 HTTP 作为本表 PASS。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-APPROX-01 | `backend/.env.example` 含 `AI_APPROX_CACHE_ENABLED` 且仓库默认非开启 | 前置：按 §2.41 `UT-DOC-DEPLOY-17` 规则解析 `backend/.env.example`；定位 `KEY=VALUE` 行中 `KEY === 'AI_APPROX_CACHE_ENABLED'`。 | 1. 存在该键（`B` 含 `AI_APPROX_CACHE_ENABLED`）；<br>2. 该行 `=` 右侧经 trim 后再 `toLowerCase()` **不是** `true` 且 **不是** `1`（允许 `false`、空串或其它非开启字面）；**不得**把仓库 example 默认写成开启；<br>3. 纯注释行 `# AI_APPROX_CACHE_ENABLED=...` **不**算已纳入键（须为可解析的 `KEY=` 行）。 |
| UT-DOC-APPROX-02 | example 注释写明未设或非 `true`/`1` 时关闭 | 前置：同文件 UTF-8；取 `AI_APPROX_CACHE_ENABLED=` 行及其前连续注释块（`#` 行）与同行尾注（算法同 §2.67 紧邻注释收集）。 | 1. 注释文本须能匹配「未设 / 未设置 / 缺省」类语义 **与** 「`true`」**与** 「`1`」**与** 「关闭 / 未开启 / 默认 `false`」之一；<br>2. 与 `isApproxCacheEnabled`：`raw == null` → `false`，仅 `true`/`1`（trim 后小写）为开 同向；<br>3. **不得**写「未设即开启 / 默认 `true` / 默认已开启」。 |
| UT-DOC-APPROX-03 | 部署文档 §3 后端表第一列含 `AI_APPROX_CACHE_ENABLED` | 前置：同 `UT-DOC-DEPLOY-01/02` 切出 §3；在后端生产环境变量表（标题含「后端」或同节后端表）解析第一列得 `T`（或全 §3 `T`）。 | 1. `AI_APPROX_CACHE_ENABLED` ∈ `T`；<br>2. 失败信息须能点名缺失键与「§3 表」侧；<br>3. 仅出现在散文 / §6 字典、未进 §3 表第一列 → 本行 FAIL。 |
| UT-DOC-APPROX-04 | §3 同行说明：默认关闭；生产是否打开属运维 | 前置：定位 §3 表中第一列为 `AI_APPROX_CACHE_ENABLED` 的数据行；读说明/默认值列全文。 | 1. 说明须可判定默认**关闭**（可写「默认关闭」「默认 `false`」「未设关闭」「非 `true`/`1` 关闭」等）；<br>2. 须写明生产是否打开属**运维**（点名「运维」与/或 **S32** 之一即可）；<br>3. **不得**写「生产必须打开 / 必须设为 `true`」；**不得**把代码默认写成已开启。 |
| UT-DOC-APPROX-05 | 白皮书含键名与同一默认关闭语义 | 前置：只读 `docs/security-ai-guard.md` 全文；检索 `AI_APPROX_CACHE_ENABLED`；对照 §2.66 `UT-DOC-ALIGN-08`。 | 1. 文档出现精确子串 `AI_APPROX_CACHE_ENABLED`；<br>2. 同一段落或相邻句写明代码默认 **未开启**（须能匹配 `默认` + `false` / 「未设」关闭 / 「非 `true`/`1` 关闭」之一）；<br>3. **不得**写「默认已开启」；本行锁三方中的白皮书一侧，**不**替代 UT-DOC-APPROX-01/03 的 example / §3。 |
| UT-DOC-APPROX-06 | 后端业务源码存在 `process.env.AI_APPROX_CACHE_ENABLED` 访问形，且落在开关真实读路径 | 前置：扫描 `backend/src/**`（排除 `backend/src/tests/**`）；切出 `answer-approx-cache.js` 的 `isApproxCacheEnabled` 函数体；对照 E17 `UT-DOC-DEPLOY-03`。夹具 A：访问形只出现在无调用方导出函数、`isApproxCacheEnabled` 仍只读 `env.AI_APPROX_CACHE_ENABLED`。夹具 B：`isApproxCacheEnabled` 函数体（或被其调用的同文件 helper）含访问形。 | 1. 业务源码至少一处出现 `process.env.AI_APPROX_CACHE_ENABLED` 或 `process.env['AI_APPROX_CACHE_ENABLED']` / `process.env["AI_APPROX_CACHE_ENABLED"]`；<br>2. 该访问形须落在 `isApproxCacheEnabled` 函数体，或落在被 `isApproxCacheEnabled` **实际调用**的同文件读开关 helper 体内（函数体扫描须忽略注释）；夹具 A **不得** PASS；夹具 B 可 PASS；仅 `env.AI_APPROX_CACHE_ENABLED` 默认参数读或仅 tests 内访问 **不足以**本行 PASS；<br>3. **不得**因此把 `isApproxCacheEnabled` 默认返回改成 `true`。 |
| UT-DOC-APPROX-07 | 三方合取：example、§3、白皮书同时含该键；开关读路径访问形齐全 | 前置：一次性加载 example 键集 `B`、§3 `T`、白皮书全文、后端业务源码扫描与 `isApproxCacheEnabled` 读路径判定；在仓库真实文件上断言（非仅夹具）。 | 1. `AI_APPROX_CACHE_ENABLED` ∈ `B` 且 ∈ `T`；白皮书含子串 `AI_APPROX_CACHE_ENABLED`；<br>2. 后端源码满足收紧后的 UT-DOC-APPROX-06（访问形齐全 **且** 落在开关真实读路径，死函数字面不算）；<br>3. 任一侧缺失则本 `it` 失败；与 backlog「E17 风格锁三方均出现该键名」一致。 |
| UT-DOC-APPROX-08 | 既有 `AI_REQUIRE_SIGNED_HEADERS` 等行不破 | 前置：解析合入后的 `backend/.env.example`、§3 `T`、后端 `process.env`；至少锁定 `AI_REQUIRE_SIGNED_HEADERS`，并抽查 `AI_METRICS_TOKEN` 或 `AI_GUARD_ENABLED` 之一。 | 1. `AI_REQUIRE_SIGNED_HEADERS` 仍 ∈ `B`、∈ `T`，且业务源码仍有 `process.env.AI_REQUIRE_SIGNED_HEADERS`（或等价 `process.env['…']`）；<br>2. 抽查的另一既有后端键同样 example / §3 / 代码访问形仍在；<br>3. **不得**为纳入近似缓存键而删除/改名既有验签或 metrics 键，或放宽 §2.41 对其它键的断言。 |
| UT-DOC-APPROX-09 | `isApproxCacheEnabled` 默认返回值保持关闭 | 前置：保存并删除 `process.env.AI_APPROX_CACHE_ENABLED`；`setApproxCacheEnabledOverride(null)`（若导出）；调用 `isApproxCacheEnabled()` 与分别注入 `'true'`/`'1'`/`'TRUE'`/`'false'`/`'0'`/`''`/`'yes'`；测后还原 env 与 override。 | 1. 未设 env 时返回 **`false`**；`'false'`/`'0'`/`''`/`'yes'`（及未列出的非 `true`/`1`）返回 **`false`**；<br>2. `'true'` / `'1'` / `'TRUE'`（trim 后小写 ∈ `{true,1}`）返回 **`true`**；<br>3. 与合入前语义一致：PASS **不**要求把默认改成 `true`，也**不**以「未设即开启」为绿。 |
| UT-DOC-APPROX-10 | 边界：不改 S27 命中契约；不要求生产打开；不改 `qa.yml` | 前置：只读本小节与 backlog S30；对照 §2.65 / §2.66 / §3.32；本表读取文件列表。 | 1. PASS **不**要求改 `approx_cached_answer` / `approx_cache_invalidated`、个性化门禁、归一化键或模型版本失效；那些仍由 §2.65 / §3.32 判定；<br>2. PASS **不**要求进程 `AI_APPROX_CACHE_ENABLED=true`、不要求改 PM2/宿主生产 env、不要求改 `qa.yml`；<br>3. §2.66 `UT-DOC-ALIGN-08` 仍锁白皮书点名；本表额外锁 example + 部署 §3，不得以 S29 白皮书 PASS 替代 example/§3 缺键。 |
| UT-DOC-APPROX-11 | generate 路径经 `isApproxCacheEnabled()` 读开关，禁止死函数凑绿 | 前置：只读 `backend/src/server-express.js` 与 `answer-approx-cache.js`；复用 UT-DOC-APPROX-06 的读路径判定。 | 1. `server-express.js` 的 generate 路径须出现 `isApproxCacheEnabled()` 调用；该调用即 `answer/generate` 判定近似缓存是否启用的入口；<br>2. 仓库真实 `answer-approx-cache.js` 上 UT-DOC-APPROX-06 读路径判定为真；若存在只读 `process.env` 的导出函数，则该函数须被 `isApproxCacheEnabled` 调用；无调用方的导出字面 **不得** 使本行或 06 PASS；<br>3. 本行不启动 Express，不要求生产把开关设为 `true`。 |

