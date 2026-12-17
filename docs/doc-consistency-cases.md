# 文档一致性用例

只核对公开文档与代码是否说的是同一件事，不跑页面，也不测发版脚本。
运行：`./scripts/docs-test.sh`。

### 2.33 S8 对齐 `security-ai-guard.md` 与签名默认 / 会话验签 / 前端 env 名（`tests/docs/security-ai-guard-doc.test.js` → 只读 `docs/security-ai-guard.md`）

对应 **S8**（`docs/backlog.md` §S8；由 S5 split）。回归点：公开白皮书仍写「仅无登录会话的机调才验签」、原则层无条件「默认拒绝」、§5.3「对受保护路径自动注入签名头」+「身份 + 签名双重验证」、运维节错误前端变量 `VITE_AI_CLIENT_TOKEN`、清单把 Redis 限流/并发与配额捆成未完成「完全态」。这些与代码不一致：`requireSignedHeaders = String(process.env.AI_REQUIRE_SIGNED_HEADERS ?? 'false').toLowerCase() === 'true'`（`backend/src/security/ai-guard.js`）；`forceSignatureCheck = config.requireSignedHeaders`（**与 `req.user` 无关**，**B31**）；前端密钥读 `import.meta.env.VITE_AI_CLIENT_SECRET`（`frontend/src/utils/ai-auth.ts`）；有 Redis 时限流/并发已走 INCR（**B51/B52**）。**有 Redis 时日配额计数**由 **S13** 落地（§2.43）；S8 合入时配额仍进程内/SQL——`UT-DOC-GUARD-08` 在 **S13** 合入后改为锁「日配额 Redis 已完成 / 用户·角色·月配额仍未完成」。

**做**（只改文档，下一阶段 `it()` 对 Markdown **全文**做子串/小节断言；禁止改 `ai-guard.js` / 前端 / 默认 env）：

1. 写明验签由 **`AI_REQUIRE_SIGNED_HEADERS`** 控制；**代码默认 `false`**（未设置或非 `'true'` 不强制 HMAC）；为 **`true`** 时**有登录会话也验签**（对齐 **B31** / §2.19 `UT-GUARD-SIG-02`：缺头 HTTP **401**，JSON `{ code: 401, message: 'Missing AI auth headers' }`，审计 `reason === 'missing_headers'`）。
2. 「默认拒绝 / fail closed」「双重验证」等表述必须**限定为开关打开后**的行为，不得暗示仓库默认已强制签名。
3. 前端环境变量名与代码一致：**`VITE_AI_CLIENT_SECRET`**（可并列 `VITE_AI_CLIENT_ID`）；**去掉**错误名 **`VITE_AI_CLIENT_TOKEN`**。
4. 清单：限流/并发在**有 Redis** 时已落地（点名 **B51/B52** 或写「已完成 / 有 Redis 时 INCR」）；**配额**仍进程内 / SQL 的部分**保留未完成**（不得把配额标成 Redis 已完成）。
5. **§5.3**：如实写现状——匿名/无用户 Bearer 路径仍以 **`/api/auth/token` 换票 JWT**（`fetchAiSessionToken` / `ensureAiSessionToken`）为主；**`buildAiAuthHeaders` 产出 HMAC 六头**仅用于 **B33** 受保护路径（`POST /api/chat`、`POST /api/problems/:id/answer/generate`，由 `isAiProtectedPath` 判定）；**不得**写成「前端所有请求 / 全部 AI 路径已全面注入 HMAC」。

**不做**：改任何代码或 `?? 'false'` 默认值；打开生产签名开关（**B32**）；改 **B33 / S1 / S2** 的实现范围或本文件对应运行时表。

**residual**：清单中 WAF、自动封禁、成本告警、审计报表等未勾选项仍属未来项，本项不拆 auto。公开文档**不写**可复现的伪造签名 / 重放构造步骤（命令 + payload）。浏览器包仍可见 `VITE_AI_CLIENT_SECRET` 属 **B33 residual**，本表不要求密钥下沉。

**测法**：`node:test`；建议文件 `tests/docs/security-ai-guard-doc.test.js`。`fs.readFileSync` 仓库根 `docs/security-ai-guard.md`（UTF-8）；按 ATX 标题切出 `## 5.` / `### 5.1` / `### 5.3` / `## 7.` / `## 8.` / 文末清单。对照只读：`ai-guard.js` 中 `AI_REQUIRE_SIGNED_HEADERS ?? 'false'`；`ai-auth.ts` 中 `VITE_AI_CLIENT_SECRET` 且**无** `VITE_AI_CLIENT_TOKEN` 赋值。禁止连 Redis / 发 HTTP / 调用 `createAiGuard().middleware` 作为本表 PASS（运行时验签已由 §2.19 / §3.1 覆盖）。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-GUARD-01 | 白皮书存在且含验签开关名与默认 false | 前置：读取 `docs/security-ai-guard.md` 全文；同时只读 `backend/src/security/ai-guard.js` 中 `requireSignedHeaders` 赋值行。 | 1. 文档出现精确子串 `AI_REQUIRE_SIGNED_HEADERS`；<br>2. 同一段落或相邻句写明代码默认 **`false`** / 未设置不强制验签（须能匹配 `默认` + `false`，或 `?? 'false'` 字面）；<br>3. 代码行仍为 `String(process.env.AI_REQUIRE_SIGNED_HEADERS ?? 'false').toLowerCase() === 'true'`（本行只对照，**不得**要求改代码）。 |
| UT-DOC-GUARD-02 | 开关 true 时写明有登录会话也验签（B31） | 前置：同 UT-DOC-GUARD-01；检索含 `AI_REQUIRE_SIGNED_HEADERS` 与「会话 / 登录 / JWT / `req.user`」的句子。 | 1. 文档明确：开关为 `true` 时**有登录会话也必须验签**（不得只写「机调验签」而漏会话）；<br>2. 须点名 **B31** 或写等价「`forceSignatureCheck` 与是否有 `req.user` 无关」；<br>3. 可交叉引用缺头 → HTTP **401** + `Missing AI auth headers`（与 UT-GUARD-SIG-02 一致），但本表不发真实请求。 |
| UT-DOC-GUARD-03 | 禁止「仅无会话才验签」过时措辞 | 前置：全文大小写不敏感扫描；重点 §5.1「解析与校验签名头」句。 | 1. **零次**出现「仅无会话」「仅无登录会话」「无登录会话的机调」才验签 / 才校验签名头；<br>2. §5.1 **不得**再把验签职责写成只服务「无登录会话的机调」（旧句「解析与校验签名头（无登录会话的机调）」必须改掉或加上开关限定）；<br>3. 允许保留「机调换票 / `exchangeToken`」作为**另一条**路径说明，但不得用它否定 B31。 |
| UT-DOC-GUARD-04 | 「默认拒绝 / fail closed」限定为开关打开后 | 前置：定位设计原则中「默认拒绝」/`fail closed` 句，以及 §8 验收第 1 条「未携带签名头…会被拒绝（401）」。 | 1. 上述句子必须出现限定语：`AI_REQUIRE_SIGNED_HEADERS=true` / 「开关打开后」/「强制验签开启时」之一；<br>2. **FAIL**：原则或 §8 在无开关限定时写「签名缺失均直接拒绝」并暗示仓库默认已强制 HMAC；<br>3. 与 §2.19 UT-GUARD-SIG-01 / SEC-GUARD-08 一致：未设开关时有会话无签名头仍可 `next()`，文档不得与之相反。 |
| UT-DOC-GUARD-05 | 「双重验证」限定为开关打开后 | 前置：定位 §5.3 及全文「双重验证」「身份 + 签名」句。 | 1. 若保留「身份 + 签名」表述，必须写明仅当 `AI_REQUIRE_SIGNED_HEADERS=true`（或「验签开关打开」）时 Guard 才对已登录请求强制 HMAC；<br>2. **不得**写「AI 路由优先校验 Bearer，并结合 ai-guard 实现双重验证」且无开关限定（旧 §5.3 blockquote）；<br>3. 默认关闭时文档应承认：有会话可无 HMAC 头进入后续限流/业务（具体 200/SSE 仍依赖 Key/权限）。 |
| UT-DOC-GUARD-06 | 前端 env 名为 `VITE_AI_CLIENT_SECRET` | 前置：读取文档运维/配置节；只读 `frontend/src/utils/ai-auth.ts` 源码字符串。 | 1. 文档出现精确子串 `VITE_AI_CLIENT_SECRET`（作为前端客户端密钥变量）；<br>2. 全文**零次**出现 `VITE_AI_CLIENT_TOKEN`（旧错误名）；<br>3. `ai-auth.ts` 仍从 `import.meta.env.VITE_AI_CLIENT_SECRET` 取值，且源码**无** `VITE_AI_CLIENT_TOKEN` 标识符（对照代码，不改代码）。 |
| UT-DOC-GUARD-07 | 清单：有 Redis 时限流/并发已完成（B51/B52） | 前置：切出文末 checklist（`- [x]` / `- [ ]` 行）；对照 §2.20 / §2.21。 | 1. 限流与并发在「有 Redis / 注入 redis 客户端」条件下标为**已完成**或注明已落地（可拆成两条，或改写原「从内存计数迁移到 Redis 限流与配额（完全态）」）；<br>2. 须能看到 **B51**/**B52** 或「INCR + TTL / `rl:` / `cc:`」类已实现说明；<br>3. **不得**仍用一条未勾选「完全态」把已落地的 Redis 限流+并发整段标成未做。 |
| UT-DOC-GUARD-08 | 清单：有 Redis 时日配额计数已完成（S13）；用户/角色/月配额未完成 | 前置：同 UT-DOC-GUARD-07；检索「配额 / quota / Token 上限 / Redis」；对照 **S13** §2.43 与 backlog S13「可同步清单」。**S13 合入前**允许仍写「日配额未迁 Redis」；**S13 合入后**本行以下列为准。月配额字面、「日/月」并列表述收口细则见 **S14** §2.45 `UT-DOC-MONTH-*`。 | 1. **S13 合入后**：文末清单须将「有 Redis 时日配额计数」（或从原「配额迁移到 Redis」拆出的日计数条）标为**已完成**（`- [x]` 或正文点名已走 Redis / `q:` 日键）；可与 B51/B52 并列说明；条目正文须写**日**配额／日键，**不得**写成无限定的「日/月配额已迁 Redis」；<br>2. **不得**把**用户/角色配额**或**月配额**写成已落地；「配额完全态」若仍保留，须为 `- [ ]` 且标明未完成或仅覆盖日计数（若正文仍列月配额，须明示未落地）；<br>3. 与 B51/B52 **分界**：限流 `rl:*`、并发 `cc:`、日配额 `q:`（或实现选用的日配额前缀）三者语义分离；用户/角色假表述纠偏仍属 **S11**（§2.36）；禁止「日/月」暗示月计数已落地属 **S14**（§2.45）。 |
| UT-DOC-GUARD-09 | §5.3：换票 JWT 与 HMAC 六头（B33）分写，禁止「全面注入」 | 前置：切出 `### 5.3` 至下一同级/上级标题；对照 `frontend/src/utils/ai-auth.ts` 的 `buildAiAuthHeaders` / `ensureAiSessionToken` 与 `request.ts` 的 `isAiProtectedPath`。 | 1. §5.3 **点名** `buildAiAuthHeaders`（HMAC 六头：`X-Client-Id` / `X-Client-Token` / `X-Ts` / `X-Nonce` / `X-Body-Sha256` / `X-Signature`）且限定受保护路径 `POST /api/chat` 与 `POST /api/problems/:id/answer/generate`，并指向 **B33**；<br>2. 另写无用户 Bearer 时以 `POST /api/auth/token` 换票 JWT（`fetchAiSessionToken` / `ensureAiSessionToken`）为主，**不得**把换票说成 `buildAiAuthHeaders` 的唯一职责，也不得把 HMAC 说成所有前端请求的默认行为；<br>3. **零次**出现无范围限定的「对受保护路径自动注入签名头」且暗示已全面覆盖所有路由（旧实现方式第 4 点必须加上路径/开关/B33 范围）。 |
| UT-DOC-GUARD-10 | residual：WAF / 封禁 / 告警 / 报表仍未完成 | 前置：只读文末清单与 backlog S8 residual。 | 1. 下列能力仍为未勾选或正文标明未来项：**WAF**、**自动封禁**、**成本告警**、**审计**可视化/报表（子串匹配即可）；<br>2. 本表 PASS **不**要求拆出新的 auto 队列项或实现这些能力；<br>3. 不得因本项把上述四项改成 `[x]`。 |
| UT-DOC-GUARD-11 | residual：公开文档不写利用步骤 | 前置：扫描 `docs/security-ai-guard.md` 代码块与有序列表；**禁止**在测码或文档中补充可复现攻击配方。 | 1. 文档**不得**给出可直接复制的伪造 HMAC / 重放构造步骤（例如完整 `openssl`/`node -e` 命令 + 六头 payload + 目标 URL 的可打通组合）；<br>2. 允许保留算法名 `HMAC-SHA256`、基串模板 `` `${ts}.${nonce}.${METHOD}.${PATH}.${bodyHash}` ``、头名列表（与白皮书设计说明一致）；<br>3. 本行 FAIL 条件不包括「未教如何绕过验签」——缺利用步骤是 PASS。 |
| UT-DOC-GUARD-12 | 不做：本表不要求改代码默认或打开 B32 | 前置：只读本小节断言与 backlog S8 **不做**；对照 `ai-guard.js` 默认解析式。 | 1. PASS **不**要求把 `?? 'false'` 改成 `true`，也不要求改 `backend/.env` / Nginx / 部署开关；<br>2. **不**要求改 B33 六头注入、S1 换票 claims、S2 日志通道；<br>3. 与 SEC-GUARD-09 / UT-GUARD-SIG-01 分界：运行时默认已由那些 ID 锁，本表只锁文档与之同向。 |
| UT-DOC-GUARD-13 | 配置基线节列出验签开关 | 前置：切出 `## 7.`（当前配置基线）至下一 `##`。 | 1. §7 列表出现 `AI_REQUIRE_SIGNED_HEADERS`（与 `AI_GUARD_ENABLED` 并列或紧邻鉴权项）；<br>2. 该条注明默认 `false` 或「未设则不强制验签」；<br>3. **不得**只列 `AI_GUARD_ENABLED` 却让读者以为 HMAC 默认开启。 |


### 2.36 S11 对齐 `security-ai-guard.md`：去掉未实现的用户/角色配额表述（`tests/docs/security-ai-guard-doc.test.js` → 只读 `docs/security-ai-guard.md`）

对应 **S11**（`docs/backlog.md` §S11）。回归点：公开白皮书 §4.5 仍把「角色级配额 / 用户级覆盖」写成现行策略，§7 写「动态配额：通过 `users` 与 `roles` 表实时下发（优先级：User > Role > Global Env）」，文末清单把「多租户/多角色隔离策略（用户级配额、角色继承）」标为 `[x]`。这些与代码不符：`checkAndConsumeQuota`（`backend/src/security/ai-guard.js`）只读全局 env（`AI_GLOBAL_DAILY_TOKEN_LIMIT` / `AI_GLOBAL_DAILY_REQUEST_LIMIT` / `AI_DAILY_TOKEN_LIMIT_PER_CLIENT` 等）与可选 `ai_clients.daily_token_limit` / `daily_request_limit`（有 `dbPool` 时按 `ai_audit_logs` 按 `client_id` 汇总），**不**读 `users`/`roles` 行、**不**按登录用户或角色名覆盖 Token 上限。计数：无 Redis 时进程内 Map；有 Redis 时日计数属 **S13**（与修订后的 **S8** `UT-DOC-GUARD-08` / §2.43 合取）；有 `dbPool` 时 SQL 汇总校验保留。

**做**（只改文档，下一阶段 `it()` 对 Markdown **全文**/指定小节做子串与 checklist 断言；禁止改 `ai-guard.js` / 前端 / 默认 env / 打开签名开关）：

1. **§4.5**：删除或改写「角色级配额」「用户级覆盖」等写成**已落地**的表述；如实写现状——限额来自**全局 env** 与 **`ai_clients`**（及进程内计数 / 有 db 时按审计汇总），**没有**按登录用户主键或 `roles` 行覆盖**日** Token 上限（「日/月」并写与月已落地暗示的收口属 **S14** / §2.45）。
2. **§7**：删除或改写「通过 `users` 与 `roles` 数据表实时下发（优先级：User > Role > Global Env）」；改为点名真实配置源（至少出现全局日限额 env 名与/或 `ai_clients` 列语义之一，且不得再写 User>Role>Global 优先级链为现行行为）。
3. **文末清单**：「多租户/多角色隔离策略（用户级配额、角色继承）」**不得**再以 `[x]` 标成已完成**配额**能力；改为 `[ ]` 未完成，**或**改写成只描述已有的角色**权限**继承并与配额脱钩（若保留 `[x]`，该条正文**不得**含「用户级配额」语义）。
4. **有 Redis 时日配额计数**由 **S13** 标完成（见修订后 `UT-DOC-GUARD-08` / `UT-DOC-QUOTA-08`）；**用户/角色配额**、月配额、WAF、自动封禁、成本告警、审计报表仍保持未完成（与 `UT-DOC-GUARD-10` 同向，本表再锁一遍以免改 §4.5/§7 时误勾；月配额字面细则见 **S14** `UT-DOC-MONTH-*`）。

**不做**：改 `ai-guard.js` 或任何运行时代码；实现用户/角色日限额（另条，含 schema）；打开或改 `AI_REQUIRE_SIGNED_HEADERS` 默认值；改 B31/B33/S1/S8/S9 运行时表。

**residual**：真要做用户/角色日限额需 schema 与产品口径，不塞进本文档对齐项。公开文档**不写**可复现攻击步骤（与 `UT-DOC-GUARD-11` 合取）。

**测法**：`node:test`；建议扩展 `tests/docs/security-ai-guard-doc.test.js`（与 **S8** 同文件）。`fs.readFileSync` 仓库根 `docs/security-ai-guard.md`（UTF-8）；按 ATX 标题切出 `### 4.5` / `## 7.` / 文末 `- [x]`/`- [ ]` 清单。对照只读：`ai-guard.js` 中 `checkAndConsumeQuota` 仅引用全局 config 与 `ai_clients`（源码**无**从 `users`/`roles` 表取 Token 上限的 SQL）。禁止连 Redis / 发 HTTP / 调用 `createAiGuard().middleware` 作为本表 PASS（运行时配额 429 已由 §2.10 / 既有 quota 测覆盖）。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-QUOTA-01 | §4.5 不得把「角色级配额」写成已落地策略 | 前置：切出 `### 4.5` 至下一同级 `###`；检索「角色级」「按用户角色」「admin / user」与「配额 / Token 上限」。 | 1. §4.5 **不得**在无「未实现 / 未来 / 不在现状」限定语时，把「角色级配额 / 按角色设日·月 Token 上限」写成现行策略；<br>2. 若保留威胁描述，必须明确**现状未按角色行覆盖**；<br>3. FAIL：仍出现无限定的「**角色级配额**：按用户角色…设置默认日/月 Token 上限」旧 bullet。 |
| UT-DOC-QUOTA-02 | §4.5 不得把「用户级覆盖」写成已落地策略 | 前置：同 UT-DOC-QUOTA-01；检索「用户级」「高价值用户」「覆盖」「优先级高于角色」。 | 1. §4.5 **不得**在无「未实现 / 未来」限定时声称已支持按特定用户调优配额并优先于角色配额；<br>2. FAIL：仍出现无限定的「**用户级覆盖**：支持为特定…单独调优配额」旧 bullet；<br>3. 与代码一致：登录用户主键**不**进入 `checkAndConsumeQuota` 限额键（本行只锁文档，不发请求）。 |
| UT-DOC-QUOTA-03 | §4.5 如实写现状：全局 env + `ai_clients`，无用户/角色行覆盖 | 前置：同 UT-DOC-QUOTA-01；对照 `ai-guard.js` `checkAndConsumeQuota` 注释/SQL；**S13 合入后**计数措辞须含 Redis 分支。 | 1. §4.5（或紧邻改写段）须写明限额来自**全局 env**（可点名 `AI_GLOBAL_DAILY_TOKEN_LIMIT` / `AI_DAILY_TOKEN_LIMIT_PER_CLIENT` 等）与/或 **`ai_clients`**（`daily_token_limit` / `daily_request_limit`）；<br>2. 须写明计数：**无 Redis** 时进程内 Map；**有 Redis** 时按 UTC 日键日配额（点名 Redis / `nowDayKey` / 日计数即可，细节锁 §2.43）；有 `dbPool` 时仍按 `ai_audit_logs` 按 **`client_id`** 汇总校验（子串匹配即可）；<br>3. **明确否定**「按登录用户或角色行覆盖 Token 上限」（须能匹配「没有 / 未 / 不」+「用户」或「角色」+「配额/上限」类语义）。 |
| UT-DOC-QUOTA-04 | §4.5「结果」不得宣称已到「具体用户」精细配额管控 | 前置：定位 §4.5「结果」句；检索「精细化」「具体用户」「从客户端到」。 | 1. **不得**再写无限定的「实现从“客户端”到“具体用户”的精细化管控」且暗示用户级配额已上线；<br>2. 允许写「超限拒绝（429）」与 client/全局粒度；<br>3. 若保留成本威胁，须与「现状仅 client/全局」同向，不得暗示已按人计费限额。 |
| UT-DOC-QUOTA-05 | §7 禁止 `users`/`roles` 表实时下发与 User>Role>Global 优先级链 | 前置：切出 `## 7.` 至下一 `##`；全文检索 `User > Role`、`users` 与 `roles`、`动态配额`。 | 1. §7 **零次**出现作为现行配置的「通过 `users` 与 `roles` …实时下发」；<br>2. **零次**出现无「未实现」限定的优先级字面 `User > Role > Global`（或 `User > Role > Global Env`）；<br>3. FAIL：仍保留旧 bullet「**动态配额**：通过 `users` 与 `roles` 数据表实时下发（优先级：User > Role > Global Env）…」。 |
| UT-DOC-QUOTA-06 | §7 列出真实配额配置源（全局 env / `ai_clients`） | 前置：同 UT-DOC-QUOTA-05；对照 `.env.example` / `ecosystem.config.example.cjs` 可出现的限额名；**S13 合入后**不得再写「日配额计数完全未迁 Redis」。月配额字面与「日/月」并写收口见 **S14** §2.45 `UT-DOC-MONTH-03/04`。 | 1. §7 配额相关条目须出现下列至少两类之一的精确/近义子串：`AI_GLOBAL_DAILY_TOKEN_LIMIT`（或 `AI_GLOBAL_DAILY_REQUEST_LIMIT`）与 `AI_DAILY_TOKEN_LIMIT_PER_CLIENT`（或 `AI_DAILY_REQUEST_LIMIT_PER_CLIENT`）；**或**明确写 `ai_clients` + 日 Token/请求限额列；<br>2. **S13 合入后**：须注明有 Redis 时日计数走 Redis、无 Redis 时进程内 Map；有 `dbPool` 时 SQL 汇总仍在；**不得**再写无限定的「日配额完全未迁 Redis」；<br>3. **不得**用「动态配额 + users/roles」替代上述真实源；**不得**暗示月配额或用户/角色配额已落地；**不得**无限定写「日/月配额」为现行配置（细则 `UT-DOC-MONTH-*`）。 |
| UT-DOC-QUOTA-07 | 清单：用户级配额不得标为已完成 | 前置：切出文末 checklist（`- [x]` / `- [ ]` 行）；定位含「多租户」「用户级配额」「角色继承」的条目。 | 1. 若条目正文仍含「用户级配额」语义，则该行必须为 **`- [ ]`**（未完成），**不得**为 `- [x]`；<br>2. 允许改写为只描述角色**权限**继承（与配额脱钩）并保留 `[x]`，但改写后正文**不得**再含「用户级配额」/「按角色配额」；<br>3. FAIL：仍为 `- [x] 多租户/多角色隔离策略（用户级配额、角色继承）` 原文。 |
| UT-DOC-QUOTA-08 | 清单：有 Redis 日配额（S13）已完成；用户/角色/完全态与 WAF 等仍未完成 | 前置：同 UT-DOC-QUOTA-07；对照 backlog S11 residual、**S13**「可同步清单」与修订后 `UT-DOC-GUARD-08`/`10`；「日/月」并写与月限额 env 暗示的收口见 **S14** §2.45。 | 1. **S13 合入后**：「有 Redis 时日配额计数」为 **`- [x]`**（或从原「配额迁移到 Redis / 完全态」拆出并勾选日计数）；勾选条文须点名**日**计数／`q:` 日键，**不得**无限定写「日/月配额迁移到 Redis」；若保留「完全态」条目，则该条对用户/角色/月配额仍为 **`- [ ]`**；<br>2. **WAF**、**自动封禁**、**成本告警**、**审计**可视化/报表仍为未勾选或未来项；<br>3. **不得**把用户/角色配额或月配额勾成已完成；与 S8 分界：S8 锁签名/限流措辞；本行 + **S13** 锁日配额 Redis 勾选边界；月配额字面与「日/月」措辞收口属 **S14**（`UT-DOC-MONTH-*`）。 |
| UT-DOC-QUOTA-09 | 全文禁止把未实现的用户/角色配额标成验收已通过 | 前置：扫描 `## 8.` 验收标准与全文「验收 / 已实现」；检索「用户级配额」「角色配额」「按用户日限额」。 | 1. §8 **不得**新增或保留「按登录用户/角色日限额已实现」类验收条；<br>2. 允许保留「达到日配额或全局配额后继续请求被拒绝（`429`）」——此处「日配额」指 client/全局，不得改写成 user/role；<br>3. 与运行时 reason `global_daily_token_limit` / `client_daily_token_limit` 同向（本表不发 429 请求）。 |
| UT-DOC-QUOTA-10 | 对照代码：无 `users`/`roles` 配额 SQL | 前置：只读 `backend/src/security/ai-guard.js` 中 `checkAndConsumeQuota` 及其调用的 SQL 字符串；**不**要求改代码。 | 1. 源码配额路径 SQL **零次** `FROM users` / `FROM roles`（或等价取角色 Token 上限）；<br>2. 有 db 时可见 `FROM ai_clients` 与/或 `FROM ai_audit_logs` 且按 `client_id`；<br>3. 本行证明文档应对齐的代码事实；文档断言失败时不得以「先改代码实现用户配额」为修法（那属 **不做**）。 |
| UT-DOC-QUOTA-11 | 不做：不要求改运行时 / 不实现用户角色配额 / 不改签名默认 | 前置：只读本小节与 backlog S11 **不做**；对照 `AI_REQUIRE_SIGNED_HEADERS ?? 'false'`。 | 1. PASS **不**要求改 `ai-guard.js`、实现 `user_daily_*` reason、或按 `req.user.id`/`role` 分桶配额；<br>2. **不**要求把验签默认改为 `true` 或改 B32 部署；<br>3. 与 §2.33 / §2.34 分界：S8 锁签名文档，S9 锁审计身份，本表只锁配额**文档措辞**。 |
| UT-DOC-QUOTA-12 | residual：用户/角色日限额另条；公开文档无利用步骤 | 前置：只读 backlog S11 residual；扫描文档代码块（合取 `UT-DOC-GUARD-11`）。 | 1. 本表 PASS **不**要求在 backlog 外实现用户/角色配额 schema；<br>2. **不得**以「文档未实现用户配额」为由要求本阶段改代码；<br>3. 文档仍**不得**给出可复现伪造 HMAC/重放配方（允许算法名与头名列表）。 |


### 2.45 S14 对齐 `security-ai-guard.md`：去掉「月配额」已落地暗示，只写日配额（`tests/docs/security-ai-guard-doc.test.js` → 只读 `docs/security-ai-guard.md`）

对应 **S14**（`docs/backlog.md` §S14）。回归点：公开白皮书若仍写「日/月配额」、暗示月限额 env 已存在、或文末「配额迁移到 Redis / 配额完全态」把日与月捆成已计数能力，则与代码不符——`checkAndConsumeQuota` / `adjustQuotaTokens`（`backend/src/security/ai-guard.js`）仅按 UTC `nowDayKey` 切分**日**计数（全局 env `AI_GLOBAL_DAILY_*` / `AI_DAILY_*_PER_CLIENT` + 可选 `ai_clients.daily_*`；有 Redis 时 `q:` 日键属 **S13**；无 Redis 时进程内 Map；有 `dbPool` 时按 `ai_audit_logs` 按日汇总）。源码**无** `AI_*MONTH*` / `monthly_*` 限额解析，**无**按自然月窗口的配额键。用户/角色配额假表述纠偏属 **S11**（§2.36）；本表专锁**月 vs 日**措辞。

**做**（只改文档，下一阶段 `it()` 对 Markdown **全文**/指定小节做子串与 checklist 断言；禁止改 `ai-guard.js` / 前端 / 默认 env / 打开签名开关 / 抢做 S13 Redis 实现）：

1. **全文**：凡「日/月配额」「日/月 Token 上限」「月限额」等在无「未实现 / 未落地 / 未来」限定语时暗示**月**配额已计数或已有月限额 env 的措辞，改为与代码一致——仅描述按 `nowDayKey` 的**日**配额（全局 env + `ai_clients` / 审计汇总）。
2. **§4.5 / §7**：现状策略与配置基线只点名日限额（`AI_GLOBAL_DAILY_*` / `AI_DAILY_*_PER_CLIENT` / `ai_clients.daily_*` + 日计数路径）；若提及月配额，必须明确**未落地**，不得写成现行策略或已有 env。
3. **文末清单**：「配额迁移到 Redis / 配额完全态」若仍含「日/月」字样，改为「日配额」；**S13 合入后**日计数条可 `[x]`，含「月配额」的完全态条目须保持 `- [ ]`（或正文明示月配额未完成）。
4. 公开文档**不写**可复现攻击步骤（与 `UT-DOC-GUARD-11` 合取）。

**不做**：改 `ai-guard.js` 或任何运行时代码；实现月配额或用户/角色配额；打开或改 `AI_REQUIRE_SIGNED_HEADERS` 默认值；抢做 **S13** 的 Redis 日配额实现（本表不以「Redis 日键未实现」为 FAIL，Redis 契约见 §2.43）。

**residual**：真要做月限额或用户级配额需另开条目（含产品口径与 schema）。**S13** 负责 Redis 日计数代码切片。公开文档不写利用步骤。

**测法**：`node:test`；建议扩展 `tests/docs/security-ai-guard-doc.test.js`（与 **S8/S11** 同文件）。`fs.readFileSync` 仓库根 `docs/security-ai-guard.md`（UTF-8）；按 ATX 标题切出 `### 4.5` / `## 7.` / `## 8.` / 文末 `- [x]`/`- [ ]` 清单。对照只读：`ai-guard.js` 中 `nowDayKey`、日限额 env 解析，以及源码**无** `MONTH`/`monthly` 配额键。禁止连 Redis / 发 HTTP / 调用 `createAiGuard().middleware` 作为本表 PASS（运行时日配额 429 已由 §2.10 / §2.43 覆盖）。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-MONTH-01 | 全文禁止无限定「日/月配额」暗示月已计数 | 前置：读取 `docs/security-ai-guard.md` 全文；检索「日/月」「日·月」「monthly」与「配额 / Token 上限 / 限额」。 | 1. **零次**出现无「未实现 / 未落地 / 未来 / 仍未」限定语的「日/月配额」「日/月 Token 上限」作为现行能力描述；<br>2. 允许在 residual / 完全态未完成条中写「月配额…仍未完成 / 未落地」；<br>3. FAIL：仍保留旧式无限定「日/月配额」并暗示两者均已计数。 |
| UT-DOC-MONTH-02 | §4.5 现状只写日配额（`nowDayKey` / 日键） | 前置：切出 `### 4.5` 至下一同级 `###`；对照 `ai-guard.js` `nowDayKey` 与 `checkAndConsumeQuota`。 | 1. §4.5 策略段须写明按**日**计数（可点名 `nowDayKey` / UTC 日键 / `q:` 日键 / 「日配额」）；<br>2. **不得**把「月配额 / 按自然月累计」写成现行策略或已启用计数窗口；<br>3. 若出现「月配额」字样，同一句或紧邻句须含「未落地 / 未实现 / 另开」类否定。 |
| UT-DOC-MONTH-03 | §4.5 / §7 不得把月限额 env 写成已存在配置 | 前置：切出 `### 4.5` 与 `## 7.`；检索 `MONTH` / `monthly` / `月` + `TOKEN`/`REQUEST`/`LIMIT`/`配额`；对照 `.env.example` 与 `ai-guard.js` `parseIntSafe(process.env.AI_*DAILY*`。 | 1. 文档**不得**把 `AI_GLOBAL_MONTHLY_*` / `AI_MONTHLY_*` / `monthly_token_limit` 等写成已落地配置项（代码与 example 均无此类键）；<br>2. 现状配额配置源只应出现日限额名：`AI_GLOBAL_DAILY_TOKEN_LIMIT` / `AI_GLOBAL_DAILY_REQUEST_LIMIT` / `AI_DAILY_TOKEN_LIMIT_PER_CLIENT` / `AI_DAILY_REQUEST_LIMIT_PER_CLIENT` 与/或 `ai_clients.daily_token_limit` / `daily_request_limit`；<br>3. FAIL：宣称「已配置月 Token 上限 env」或把月列与日列并列成现行表字段。 |
| UT-DOC-MONTH-04 | §7 配额基线条目只描述日计数路径 | 前置：同 UT-DOC-MONTH-03 的 `## 7.`；检索「配额限额源」「Redis」「进程内」。 | 1. §7 配额相关 bullet 须描述**日**计数（有 Redis 时日键 / 无 Redis 时进程内 Map / 有 db 时按日汇总——与 **S13** 合入后现状同向）；<br>2. **不得**写无限定的「日/月配额迁移到 Redis」或「月计数走 Redis」；<br>3. 与 UT-DOC-QUOTA-06 合取：真实源为全局日 env + `ai_clients`，本行额外锁「月」不得混入已落地路径。 |
| UT-DOC-MONTH-05 | 文末清单：原「日/月」Redis/完全态改为日配额语义 | 前置：切出文末 checklist；定位含「配额迁移到 Redis」「配额完全态」「日/月」「日配额」的条目；对照 backlog S14 ② 与修订后 `UT-DOC-GUARD-08`。 | 1. **不得**存在无限定将「日/月」捆在一起并标为已迁 Redis / 已完成计数的条目正文；<br>2. 日计数条（S13）正文须写「日配额」或「日键 / `q:`」；若保留「完全态」条，正文若提及月配额须为未完成语境，且该行为 **`- [ ]`**；<br>3. FAIL：仍为「从内存计数迁移到 Redis 限流与配额（完全态）」类且含「日/月」却暗示月已落地。 |
| UT-DOC-MONTH-06 | 文末清单：月配额不得标为已完成 | 前置：同 UT-DOC-MONTH-05；检索 checklist 行内「月配额」「monthly」。 | 1. 任一 checklist 行若正文含「月配额」语义，则必须为 **`- [ ]`**，**不得**为 `- [x]`；<br>2. **S13 合入后**允许 `- [x] …日配额…`，但同一 `[x]` 行**不得**同时把月配额写成已完成；<br>3. 与 UT-DOC-QUOTA-08 分界：本行专锁月配额勾选；用户/角色勾选仍属 S11。 |
| UT-DOC-MONTH-07 | §8 验收只锁日配额 429，不写月配额已验收 | 前置：切出 `## 8.`；检索「日配额」「月配额」「429」「验收」。 | 1. 允许保留「达到日配额或全局配额后继续请求被拒绝（`429`）」——此处指 client/全局**日**限额；<br>2. §8 **不得**出现「月配额已实现 / 达到月限额被拒绝」类验收条；<br>3. 与运行时 reason `global_daily_token_limit` / `client_daily_token_limit`（及 request 对应 `*_daily_*`）同向；**不得**要求文档或测码引入 `monthly_*` reason（本表不发 429 请求）。 |
| UT-DOC-MONTH-08 | 对照代码：无月配额 env / 无 monthly 配额键 | 前置：只读 `backend/src/security/ai-guard.js` 中限额 `parseIntSafe(process.env…)`、`nowDayKey`、`checkAndConsumeQuota` / Redis `q:` 键拼接；**不**要求改代码。 | 1. 配额相关 env 读取仅见 `*DAILY*`（及既有非配额项），**零次** `MONTH`/`monthly` 限额解析；<br>2. 日切键使用 `nowDayKey`（`toISOString().slice(0, 10)` 或等价 UTC 日）；Redis 配额键前缀语义为日键（如 `q:greq:` / `q:gtok:` / `q:creq:` / `q:ctok:`），**无** `q:m*` 月键约定为现行实现；<br>3. 本行证明文档应对齐的代码事实；文档 FAIL 时不得以「先实现月配额」为修法（属 **不做**）。 |
| UT-DOC-MONTH-09 | 不做：不改运行时 / 不实现月或用户角色配额 / 不抢 S13 | 前置：只读本小节与 backlog S14 **不做**；对照 `AI_REQUIRE_SIGNED_HEADERS ?? 'false'`；对照 §2.43 是否已有 Redis 日配额测。 | 1. PASS **不**要求改 `ai-guard.js`、新增 `monthly_*` reason、或按自然月分桶；<br>2. **不**要求实现用户/角色配额或把验签默认改为 `true`；<br>3. **不**以本表强制完成 S13 Redis 实现——S13 未合入时日计数文档可仍标未迁 Redis，但**仍不得**暗示月配额已落地。 |
| UT-DOC-MONTH-10 | residual：月限额另条；公开文档无利用步骤 | 前置：只读 backlog S14 residual；扫描文档代码块（合取 `UT-DOC-GUARD-11`）。 | 1. 本表 PASS **不**要求在 backlog 外实现月限额 schema / 产品口径；<br>2. **不得**以「文档未实现月配额」为由要求本阶段改代码；<br>3. 文档仍**不得**给出可复现伪造 HMAC/重放配方（允许算法名与头名列表）。 |
| UT-DOC-MONTH-11 | 与 S8/S11/S13 分界：本表只锁月 vs 日文档措辞 | 前置：只读 §2.33 / §2.36 / §2.43 与 backlog S14。 | 1. PASS **不**重复以签名默认 / 前端 env / 用户·角色表下发为唯一断言（那些属 S8/S11）；<br>2. PASS **不**要求本表发 mock Redis 预扣请求（属 S13 `UT-QUOTA-REDIS-*`）；<br>3. 本表范围 = 白皮书去掉月已落地暗示 + 只写日配额 + 清单「日/月」收口 + 不做/residual。 |


### 2.66 S29 对齐 `security-ai-guard.md`：latency 分档、页头审计、S15 部分风控、近似缓存默认关（`tests/docs/security-ai-guard-doc.test.js` → 只读 `docs/security-ai-guard.md`）

对应 **S29**（`docs/backlog.md` §S29）。回归点：公开白皮书在 **S21** / **S19** / **S15** / **S27** 代码已合入后仍可能漏写或写错——§7 指标未点名 `ai_guard_latency_bucket` 四档；审计/CORS 未写 `X-Page-Path` / `X-Page-Title` → `pagePath`/`pageTitle` 与缺头回退 API path；风控把「自动封禁与冷却」勾成已完成或漏写无效 token 按 `clientId` 聚合达阈 403 / `client_token_bruteforce`；§5.4/配置把近似缓存写成默认开启或跨用户个性化复用。本项**只改文档**（及本表只读单测），风格对齐 **S8/S11/S14**。

**做**（下一阶段 `it()` 对 Markdown 全文/指定小节做子串与 checklist 断言；禁止改运行时代码或默认值）：

1. **§7 / 指标**：写明 `getMetrics` 已导出 `ai_guard_latency_bucket` 四档（对齐 **S21**；可写 `le="1"`/`"3"`/`"10"`/`"+Inf"` 或 `<1s`/`<3s`/`<10s`/`≥10s`）；既有 `ai_guard_requests_total` 等计数器名不改。
2. **审计 / CORS**：写明客户端可发 `X-Page-Path` / `X-Page-Title`，Guard 写入审计 `pagePath`/`pageTitle`；未发时回退 API path；CORS 已放行这三头（含 `X-User-Id`，对齐 **S19**）。前端是否已发头见 **S28**，本项不要求改前端。
3. **风控**：如实写 **S15**——无效 `x-client-token` 按 `clientId` 聚合达阈后对该失败路径返回 **403** / `client_token_bruteforce`；**不得**把文末「自动封禁与冷却」整项标成已完成（须保持 `- [ ]`）。
4. **近似缓存**：写明 `answer/generate` 存在非个性化近似缓存代码路径，由 `AI_APPROX_CACHE_ENABLED` 控制且代码默认未开启（`false`/未设）；命中/失效审计 reason 点名 `approx_cached_answer` / `approx_cache_invalidated` 即可；**不得**写成默认已开启或跨用户个性化复用。公开文档不写利用步骤。

**不做**：改任何运行时代码或默认值；打开生产近似缓存（**S32**）；实现完整自动封禁/冷却（待决 **S31**）；实现用户/角色配额；抢做 **S30** 的 `.env.example` / 部署 §3 键补齐（本项白皮书可点名变量，三方一致由 S30 收口）。

**residual**：WAF、成本告警、审计报表、用户/角色/月配额仍未完成。完整封禁键策略见 S31。

**测法**：`node:test`；建议扩展 `tests/docs/security-ai-guard-doc.test.js`（与 **S8/S11/S14** 同文件）。`fs.readFileSync` 仓库根 `docs/security-ai-guard.md`（UTF-8）；按 ATX 切出 `## 5.` / `### 5.4` / `## 7.` / 文末 `- [x]`/`- [ ]` 清单。对照只读：`ai-guard.js` 的 `getMetrics` / `latencyBuckets` / `corsOptions.allowedHeaders` / `client_token_bruteforce`；`answer-approx-cache.js` 的 `isApproxCacheEnabled`（未设/`false` → `false`）。禁止连 Redis / 发 HTTP / 调用 `createAiGuard().middleware` 作为本表 PASS（运行时已由 §2.46 / §2.57 / §2.58 / §2.65 覆盖）。`it()` 标题须包含下表 ID。

| ID | 用例标题 | 场景描述 | 预期结果 |
| :--- | :--- | :--- | :--- |
| UT-DOC-ALIGN-01 | §7 / 指标：写明 `ai_guard_latency_bucket` 四档已导出 | 前置：切出 `## 7.` 至下一 `##`（或全文指标相关段）；检索 `ai_guard_latency_bucket` / `latency` / `getMetrics`；对照 **S21** §2.58。 | 1. 文档出现精确子串 `ai_guard_latency_bucket`（或同段写明 `getMetrics` 已导出 latency 四档）；<br>2. 须能判定四档边界：`le="1"`/`"3"`/`"10"`/`"+Inf"` **或** `<1s`/`<3s`/`<10s`/`≥10s`（至少覆盖四档语义）；<br>3. 可点名 **S21**；**不得**仅写「有延迟指标」而无四档可解析表述。 |
| UT-DOC-ALIGN-02 | 既有计数器名不改：仍出现 `ai_guard_requests_total` | 前置：同 UT-DOC-ALIGN-01；检索 `ai_guard_requests_total` / `ai_guard_tokens_total` / `ai_guard_errors_total` / `ai_guard_rejections_total`。 | 1. 文档或 §7 指标段仍承认既有计数器名至少含精确子串 **`ai_guard_requests_total`**；<br>2. **不得**把既有计数器改名为别的系列（如把 `ai_guard_requests_total` 说成已废弃并只留 latency）；<br>3. 与 §2.47 `UT-METRICS-*` / **MON-01** 同向：S29 只补文档，不暗示运行时改名。 |
| UT-DOC-ALIGN-03 | 审计：`X-Page-Path` / `X-Page-Title` → `pagePath` / `pageTitle` | 前置：全文检索 `X-Page-Path`、`X-Page-Title`、`pagePath`、`pageTitle`；对照 **S19** §2.57。 | 1. 文档写明客户端可发 `X-Page-Path` 与 `X-Page-Title`（精确头名，大小写与 CORS 名单风格一致即可）；<br>2. 同语境写明 Guard 写入审计字段 `pagePath` / `pageTitle`（camelCase）；<br>3. 可点名 **S19**；**不得**把页头说成鉴权凭据（缺头单独导致 401/403）。 |
| UT-DOC-ALIGN-04 | 未发页头时 `pagePath` 回退 API path | 前置：同 UT-DOC-ALIGN-03；检索「回退 / 未发 / 缺省 / `req.path` / API path」。 | 1. 文档明确：未发（或空）`X-Page-Path` 时审计 `pagePath` 回退为 API path（可写 `req.path` / `/api/chat` 类示例）；<br>2. 与 UT-AUDIT-PAGE-03 residual 同向；<br>3. **不得**要求文档宣称前端已必发页头（前端发头属 **S28**，本表不锁前端）。 |
| UT-DOC-ALIGN-05 | CORS 已放行页头三件套 | 前置：检索 `CORS` / `allowedHeaders` / `X-Page-Path` / `X-Page-Title` / `X-User-Id`；对照 §2.11 `UT-CORS-01`/`05`。 | 1. 文档写明 CORS 已放行 `X-Page-Path`、`X-Page-Title`、`X-User-Id`（三头均出现）；<br>2. 可与审计段同段或分写；<br>3. **不得**暗示缺这三头会导致浏览器预检失败仍属「未放行」现状（现状已放行）。 |
| UT-DOC-ALIGN-06 | 风控：S15 无效 token 按 `clientId` 聚合达阈 → 403 / `client_token_bruteforce` | 前置：全文检索 `client_token_bruteforce` / `invalid_client_token` / `clientId` / `x-client-token`；对照 **S15** §2.46。 | 1. 文档如实写：强制验签路径上无效 `x-client-token` 失败计数按 **`clientId`** 聚合（不得暗示按每次可变 `signature` 分桶）；<br>2. 达阈后对该失败路径返回 HTTP **403**，审计 `reason === 'client_token_bruteforce'`（可写未达阈仍为 401 / `invalid_client_token`）；<br>3. 可点名 **S15**；本行只锁文档措辞，不发真实 401/403 请求。 |
| UT-DOC-ALIGN-07 | 文末「自动封禁与冷却」不得标为已完成 | 前置：切出文末 checklist；定位含「自动封禁」「冷却」的条目；对照 backlog S29 ③ 与 `UT-DOC-GUARD-10`。 | 1. 含「自动封禁与冷却」语义的条目必须为 **`- [ ]`**，**不得**为 `- [x]`；<br>2. **不得**因已写 S15 部分风控就把该整项勾成完成；<br>3. 允许正文注明「已有 client token 达阈 403，完整封禁/冷却另见 S31」类限定，但勾选仍为未完成。 |
| UT-DOC-ALIGN-08 | 近似缓存：点名 `AI_APPROX_CACHE_ENABLED` 且默认关闭 | 前置：切出 `### 5.4` 与/或 `## 7.` / 全文；检索 `AI_APPROX_CACHE_ENABLED`；对照 `isApproxCacheEnabled`（`answer-approx-cache.js`）。 | 1. 文档出现精确子串 `AI_APPROX_CACHE_ENABLED`；<br>2. 同一段落或相邻句写明代码默认 **未开启**（须能匹配 `默认` + `false` / 「未设」关闭 / 「非 `true`/`1` 关闭」之一）；<br>3. 写明作用于 `answer/generate`（或解析生成）的**非个性化**近似缓存路径；**不得**写「默认已开启」。 |
| UT-DOC-ALIGN-09 | 近似缓存：命中/失效 reason 点名 | 前置：同 UT-DOC-ALIGN-08；检索 `approx_cached_answer` / `approx_cache_invalidated`。 | 1. 文档至少点名命中审计 reason **`approx_cached_answer`** 与失效 reason **`approx_cache_invalidated`**；<br>2. 可与精确 `cached_answer` 对照区分；<br>3. 本行不要求展开 S27 键归一化/门槛算法细节（那些属 §2.65）。 |
| UT-DOC-ALIGN-10 | 禁止写成跨用户个性化复用或默认全开 | 前置：全文扫描「个性化」「跨用户」「默认开启」「默认打开」与近似缓存语境。 | 1. **不得**声称近似缓存默认跨用户 / 个性化请求可共享命中；<br>2. **不得**无「运维打开 / `AI_APPROX_CACHE_ENABLED=true`」限定时写「近似缓存已默认开启」；<br>3. 允许写「仅非个性化 + 开关打开后才可命中」（与 S27 同向）。 |
| UT-DOC-ALIGN-11 | 对照代码：latency / 页头 CORS / S15 reason / `isApproxCacheEnabled` 默认 false | 前置：只读 `ai-guard.js`（`getMetrics`、`latencyBuckets`、`allowedHeaders`、`client_token_bruteforce`）与 `answer-approx-cache.js` `isApproxCacheEnabled`；**不**要求改代码。 | 1. `getMetrics` 输出路径含 `ai_guard_latency_bucket`（或 `latencyBuckets` 四档拼装）；`corsOptions.allowedHeaders` 含 `'X-Page-Path'`/`'X-Page-Title'`/`'X-User-Id'`；源码含 `client_token_bruteforce`；<br>2. `isApproxCacheEnabled`：`raw == null` → `false`，仅 `true`/`1` 为开；<br>3. 本行证明文档应对齐的代码事实；文档 FAIL 时不得以「先改代码默认 / 先开生产开关」为修法。 |
| UT-DOC-ALIGN-12 | 不做：不改运行时 / 不抢 S30 / 不实现完整封禁 | 前置：只读本小节与 backlog S29 **不做**；对照 `AI_REQUIRE_SIGNED_HEADERS ?? 'false'` 与 `isApproxCacheEnabled`。 | 1. PASS **不**要求改 `ai-guard.js` / `answer-approx-cache.js` 默认值，或把 `AI_APPROX_CACHE_ENABLED` 默认改 `true`；<br>2. **不**要求本表补齐 `.env.example` / 部署 §3（属 **S30**）；**不**要求打开生产近似缓存（**S32**）；<br>3. **不**要求实现完整自动封禁/冷却（**S31**）或用户/角色配额。 |
| UT-DOC-ALIGN-13 | residual：WAF/告警/报表/配额未完成；公开文档无利用步骤 | 前置：只读 backlog S29 residual；文末清单；扫描文档代码块（合取 `UT-DOC-GUARD-11`）。 | 1. **WAF**、**成本告警**、**审计**可视化/报表、用户/角色/月配额仍为未勾选或正文标明未完成；<br>2. 完整封禁键策略属 **S31**，本表 PASS **不**要求实现；<br>3. 文档仍**不得**给出可复现伪造 HMAC/重放/撞 token 配方（允许算法名、头名、reason 名列表）。 |
| UT-DOC-ALIGN-14 | 与 S8/S11/S14/S19/S21/S27/S30 分界 | 前置：只读 §2.33 / §2.36 / §2.45 / §2.46 / §2.57 / §2.58 / §2.65 与 backlog S29/S30。 | 1. PASS **不**以签名默认 / 用户·角色配额 / 月配额措辞为唯一断言（那些属 S8/S11/S14）；<br>2. PASS **不**发 mock 请求锁 S15/S19/S21/S27 运行时（那些已有专表）；本表 = 白皮书补齐四块现状措辞；<br>3. `AI_APPROX_CACHE_ENABLED` 三方一致（example + 部署 §3）属 **S30**；本表只要求白皮书点名变量与默认关语义。 |

