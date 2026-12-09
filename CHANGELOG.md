# 变更记录 (Changelog)

本项目所有对用户可见的重要变更均记录于此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本 (SemVer)](https://semver.org/lang/zh-CN/)。

## [Unreleased]

- 持续维护依赖安全升级与日常缺陷修复。

## [0.2.0] - 2026-12-09

首个正式开源里程碑版本。

### 新增 (Added)
- **离线 Demo 模式**：新增 `examples/` 脱敏面试样例题库（2 分类 / 7 道题）与 `bash examples/run-demo.sh` 一键启动脚本，支持 `DEMO_MODE=true` 零 API Key 体验 Mock SSE 流式问答与结构化解析，体验访问码由启动脚本动态注入环境变量。
- **核心全栈能力**：Vue 3 + Vite 7 + TypeScript 前端题库检索与多维筛选、Express 5 + SQLite 后端、OpenAI / DeepSeek 兼容流式 AI 助教、RAG 检索与近似缓存。
- **AI 网关与可观测**：HMAC-SHA256 签名校验、时间戳 / Nonce 防重放、按路由/客户端/IP 多维限流与日配额、全链路审计日志与 Sentry 报错追踪。
- **开源治理与工程门禁**：新增 `.github/ISSUE_TEMPLATE/`、`CONTRIBUTING.md`、`SECURITY.md`，完善 `README.md` 徽章与核心路径界面截图，配套全栈自动化测试与 QA 质量门禁（`./scripts/qa-report.sh`）。

### 修复 (Fixed)
- 修复重复运行 `examples/run-demo.sh` 时 `demo` 账号密码哈希未同步最新 `DEMO_ACCESS_CODE` 导致登录返回 `401` 的问题。

[Unreleased]: https://github.com/hanalice/bagujing/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/hanalice/bagujing/releases/tag/v0.2.0
