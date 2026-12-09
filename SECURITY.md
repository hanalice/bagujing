# 安全政策 (Security Policy)

## 1. 支持的安全维护范围

当前项目处于持续演进阶段（`0.2.0`），安全维护策略如下：

- **受支持版本**：仅对 `main` 分支最新代码及最新发布的版本提供安全修复与补丁支持；历史旧版本不单独做安全回溯。
- **维护范围**：涵盖本仓库内的后端服务（`backend/`）、前端应用（`frontend/`）及配套工程脚本；第三方上游依赖的漏洞通过月度依赖扫描与升级策略跟进（参见 [`docs/dependency-vulnerability-scanning.md`](docs/dependency-vulnerability-scanning.md)）。

---

## 2. 漏洞私密上报方式

**请勿在公开的 GitHub Issue、Pull Request 或 Discussions 中披露未修复的安全漏洞细节、攻击载荷或利用方式（PoC）。**

若发现潜在安全漏洞，请通过以下私密渠道上报：

1. **首选方式 — GitHub Security Advisories**：
   前往本仓库的安全公告页面私密提交报告：
   https://github.com/hanalice/bagujing/security/advisories/new
2. **备选方式 — 联系维护者**：
   如无法使用 Advisories，可通过 GitHub 联系仓库维护者（`@hanalice`）获取私密沟通方式。

提交报告时建议包含以下信息，以便快速定位与验证：
- 漏洞类型及可能的影响范围；
- 受影响的文件路径、接口或配置项；
- 最小可复现步骤（以及修复建议，如有）。

维护者收到报告后将尽快确认并评估风险等级，在完成修复并发布补丁后再协调公开披露。

---

## 3. 项目已有安全防线

针对大模型接口调用成本失控、重放攻击与高频滥用等风险，项目在服务端与前端已落地多层防护机制（`backend/src/security/ai-guard.js`、`backend/src/server-express.js` 等）：

- **身份鉴权与请求验签**：受保护 AI 接口（`POST /api/chat`、`POST /api/problems/:id/answer/generate`）执行路由级 JWT 鉴权（`authenticateToken` / `requirePermission`）；开启 `AI_REQUIRE_SIGNED_HEADERS=true` 后强制校验 `X-Client-Id` / `X-Client-Token` / `X-Signature` 等 HMAC-SHA256 签名头，并结合 `X-Ts` 与 `X-Nonce` 防重放及暴力尝试计数封控（`403`）。
- **多维限流与并发控制**：按 `route + client + ip` 实施分钟/小时级限流，按 `client` 控制并发上限（支持 Redis 分布式计数与进程内回退）。
- **成本与资源硬边界**：限制单次输入字符数（`AI_MAX_INPUT_CHARS`）、输出 token 上限（`AI_MAX_COMPLETION_TOKENS`）、上游与 SSE 空闲超时，并实施全局及客户端日配额限制。
- **全链路审计追踪**：所有放行与拒绝决策均写入审计日志（如 `backend/data/ai-audit.ndjson`），支持按 `requestId`、`clientId`、`reason` 追溯复盘。

完整的威胁模型、设计决策与配置基线请参阅：[`docs/security-ai-guard.md`](docs/security-ai-guard.md)。
