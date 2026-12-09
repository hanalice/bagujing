# DevAsk (职问AI)

[![QA](https://github.com/hanalice/bagujing/actions/workflows/qa.yml/badge.svg)](https://github.com/hanalice/bagujing/actions/workflows/qa.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Demo Mode](https://img.shields.io/badge/Demo-Offline%20Ready-f59e0b)](examples/run-demo.sh)

面试题库驱动的 AI 问答与练习。检索高频真题，用大模型做流式解析和模拟面试；请求先过一层签名、防重放和配额网关。

## 界面预览

| 题目详情：筛选与离线 Demo 解析 | AI 助教流式问答（Demo 模式） |
| --- | --- |
| ![题目详情：左侧多维筛选与题单，右侧展示离线 Demo 结构化参考答案](docs/images/demo-problem-detail.png) | ![AI 助教流式问答](docs/images/demo-ai-assistant.png) |

<details>
<summary>更多界面截图（离线 Demo 登录页、题库分类列表）</summary>

| 离线 Demo 登录页 | 题库分类列表 |
| --- | --- |
| ![离线 Demo 登录页](docs/images/demo-login.png) | ![题库分类列表](docs/images/demo-problems.png) |

</details>

## 能做什么

- **题库检索**：SQLite 本地存储，按技术栈、分类、标签、公司找题。
- **AI 助教**：兼容 OpenAI / DeepSeek，SSE 流式解析与答题评估。
- **AI 网关**：HMAC-SHA256 签名、时钟与 Nonce 防重放、按客户端 / IP 限流、日配额、审计日志。
- **可观测**：Sentry 报错、慢 API 告警、Trace 贯穿前后端。

## 快速体验（离线 Demo）

需要 Node.js `^20.19.0 || >=22.12.0`，npm `>=9`。仓库 `examples/` 内置脱敏样例题与 `DEMO_MODE=true` Mock 流式响应，无需 API Key 即可本地跑通：

```bash
./scripts/setup-dev.sh
bash examples/run-demo.sh
```

启动后访问 `https://localhost:5173`，点击「一键填入体验账号」（账号与一次性访问码由启动脚本自动注入）即可体验题库检索与 AI 问答。

> 如需接入真实大模型与自定义题库，请参考 [CONTRIBUTING.md](CONTRIBUTING.md) 完成 `.env` 配置与完整开发启动。

## 技术栈

| 前端 | 后端 | 运行 |
| --- | --- | --- |
| Vue 3 · Vite 7 · TypeScript · Pinia · UnoCSS | Node.js · Express 5 · SQLite · LangChain | PM2 Cluster · Nginx 或 `scripts/static-server.js` · Sentry |

Redis 6+ 可选，用于分布式限流和会话缓存。

## 文档与部署

| 主题 | 文档入口 |
| --- | --- |
| 开发、测试门禁与提交规范 | [CONTRIBUTING.md](CONTRIBUTING.md) · [QA workflow](https://github.com/hanalice/bagujing/actions/workflows/qa.yml) |
| 安全防线与漏洞披露 | [SECURITY.md](SECURITY.md) · [AI 网关安全白皮书](docs/security-ai-guard.md) |
| 生产部署与运维 | [阿里云 ECS 发布](docs/deploy-aliyun-ecs.md) · [部署与运维白皮书](docs/deployment-and-operations.md) |
| 全部公开文档索引 | [docs/README.md](docs/README.md) |

## 协议

源码 [MIT](LICENSE)。题库与题目详情不随仓库发布。
