# DevAsk (职问AI)

[![QA](https://github.com/hanalice/bagujing/actions/workflows/qa.yml/badge.svg)](https://github.com/hanalice/bagujing/actions/workflows/qa.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Demo Mode](https://img.shields.io/badge/Demo-Offline%20Ready-f59e0b)](examples/run-demo.sh)

面试题库驱动的 AI 问答与练习。检索高频真题，用大模型做流式解析和模拟面试；请求先过一层签名、防重放和配额网关。

## 界面预览

| 题目详情与多维筛选 | AI 助教流式问答（Demo 模式） |
| --- | --- |
| ![题目详情与筛选](docs/images/demo-problem-detail.png) | ![AI 助教流式问答](docs/images/demo-ai-assistant.png) |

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

## 本地跑起来

需要 Node.js `^18.18.0` 或 `>=20`，npm `>=9`。

### 方式一：离线 Demo 模式（无需 API Key 与外部题库）

仓库 `examples/` 内置脱敏面试样例题与 `DEMO_MODE=true` Mock 流式响应，适合零门槛本地体验：

```bash
./scripts/setup-dev.sh
bash examples/run-demo.sh
```

启动后访问 `https://localhost:5173`，点击「一键填入体验账号」（账号与一次性口令由启动脚本自动注入）即可完整体验题库检索与 AI 问答流程。

### 方式二：完整开发模式

密钥只放在从 `.example` 复制出来的文件里。

```bash
cp ecosystem.config.example.cjs ecosystem.config.cjs
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local

./scripts/setup-dev.sh
```

```bash
# 终端 1
cd backend && npm run start          # :3000

# 终端 2
cd frontend && npm run dev           # 通常 https://localhost:5173，/api 代理到后端
```

## 技术栈

| 前端 | 后端 | 运行 |
| --- | --- | --- |
| Vue 3 · Vite 7 · TypeScript · Pinia · UnoCSS | Node.js · Express 5 · SQLite · LangChain | PM2 Cluster · Nginx 或 `scripts/static-server.js` · Sentry |

Redis 6+ 可选，用于分布式限流和会话缓存。

## 测试与部署

- 质量门禁：[QA workflow](https://github.com/hanalice/bagujing/actions/workflows/qa.yml)。用例矩阵见 [docs/test_cases.md](docs/test_cases.md)。本地报告 `./scripts/qa-report.sh`（生成 `docs/qa_report.md`，不入库）。
- 阿里云 ECS：[docs/deploy-aliyun-ecs.md](docs/deploy-aliyun-ecs.md)。AWS 本机：`./scripts/deploy.sh`，参数与 Nginx / PM2 见 [docs/deployment-and-operations.md](docs/deployment-and-operations.md)。

## 协议与安全

源码 [MIT](LICENSE)。题库与题目详情不随仓库发布。贡献指南见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全漏洞披露见 [SECURITY.md](SECURITY.md)。

<details>
<summary>目录、生产形态模拟、文档索引</summary>

```text
bagujing/
├── backend/          # Express + SQLite
├── frontend/         # Vue 3 + Vite
├── scripts/          # setup-dev、deploy、static-server、证书
├── deploy/nginx.conf
├── docs/
└── ecosystem.config.example.cjs
```

本地验收打包产物与 CSP（需要先 `./scripts/generate-certs.sh` 时再跑）：

```bash
cd frontend && npm run build && cd ..
pm2 start ecosystem.config.cjs
PM2_SERVE_PATH=./frontend/dist PM2_SERVE_PORT=8080 PM2_SERVE_SPA=true \
  STATIC_API_PROXY_ENABLED=true STATIC_API_PROXY_TARGET=http://127.0.0.1:3000 \
  node scripts/static-server.js
# https://localhost:8080
```

| 文档 | 内容 |
| --- | --- |
| [security-ai-guard.md](docs/security-ai-guard.md) | 签名、防重放、限流、配额、审计 |
| [vulnerability-report.md](docs/vulnerability-report.md) | 依赖漏洞月报（不阻断合并） |
| [dependency-vulnerability-scanning.md](docs/dependency-vulnerability-scanning.md) | 月扫到修复 PR 的步骤 |
| [dependency-upgrade-strategy.md](docs/dependency-upgrade-strategy.md) | 月报合入后如何挑包并进入日修 |
| [deployment-and-operations.md](docs/deployment-and-operations.md) | AWS、Nginx、PM2、环境变量 |
| [deploy-aliyun-ecs.md](docs/deploy-aliyun-ecs.md) | 阿里云 ECS 一键发布 |
| [why-custom-static-server.md](docs/why-custom-static-server.md) | 自研静态服务器的 ADR |
| [docs/README.md](docs/README.md) | 公开文档与 `docs/internal/` 的分层 |

</details>
