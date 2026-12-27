# 变更记录 (Changelog)

本项目所有对用户可见的重要变更均记录于此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本 (SemVer)](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.3.0] - 2026-12-27

安全加固与移动端体验里程碑。

### 新增 (Added)
- **RUM 真实用户监控接入**：`index.html` 按构建 MODE 注入前端 RUM 探针，`VITE_RUM_ENDPOINT` 为空时自动禁用，发布构建已打通该变量注入。

### 修复 (Fixed)
- **移动端底栏**：壳高度改用动态视口 `100dvh`（vh 后备）、安全区留白加在底栏之外，修复 iPhone/iPad Safari 底部工具栏遮挡底栏的问题。
- **AI 助教近似缓存**：缓存开关三方对齐并锁定真实读路径，命中缓存降低响应延迟与上游 token 消耗。
- **chat 断连止损**：客户端中途断开连接即中止上游 LLM 流（断开判定改挂响应 `close` 事件），审计记 `client_abort`，避免为已离开的请求继续消耗 token。

### 安全 (Security)
- **无效 token 按 IP 冷却**：无效 client token 达到阈值后按 IP 进入冷却，防爆破与滥用。
- **XSS 注入面收敛**：题目解析页非答案字段的 `v-html` 渲染消毒与答案区白名单（ALLOWED_TAGS/ATTR）对齐。
- **依赖漏洞修复**：前端 axios 升级至 1.20.0（OSV 扫描）。

## [0.2.0] - 2026-12-09

首个正式开源里程碑版本。

### 新增 (Added)
- **离线 Demo 模式**：新增 `examples/` 脱敏面试样例题库（2 分类 / 7 道题）与 `bash examples/run-demo.sh` 一键启动脚本，支持 `DEMO_MODE=true` 零 API Key 体验 Mock SSE 流式问答与结构化解析，体验访问码由启动脚本动态注入环境变量。
- **核心全栈能力**：Vue 3 + Vite 7 + TypeScript 前端题库检索与多维筛选、Express 5 + SQLite 后端、OpenAI / DeepSeek 兼容流式 AI 助教、RAG 检索与近似缓存。
- **AI 网关与可观测**：HMAC-SHA256 签名校验、时间戳 / Nonce 防重放、按路由/客户端/IP 多维限流与日配额、全链路审计日志与 Sentry 报错追踪。
- **开源治理与工程门禁**：新增 `.github/ISSUE_TEMPLATE/`、`CONTRIBUTING.md`、`SECURITY.md`，完善 `README.md` 徽章与核心路径界面截图，配套全栈自动化测试与 QA 质量门禁（`./scripts/qa-report.sh`）。

### 修复 (Fixed)
- 修复重复运行 `examples/run-demo.sh` 时 `demo` 账号密码哈希未同步最新 `DEMO_ACCESS_CODE` 导致登录返回 `401` 的问题。

[Unreleased]: https://github.com/hanalice/bagujing/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/hanalice/bagujing/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/hanalice/bagujing/releases/tag/v0.2.0
