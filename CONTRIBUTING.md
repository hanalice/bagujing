# 贡献指南 (Contributing Guide)

感谢关注与参与 **DevAsk (职问AI)** 开源项目。提交代码或文档前，请先阅读以下工程规范，确保本地环境与 CI 质量门禁保持一致。

---

## 1. 开发环境搭建

### 环境要求
- **Node.js**：推荐 `v22.x`（`frontend/package.json` 要求 `^20.19.0 || >=22.12.0`）
- **包管理器**：`npm`
- **Git**：用于分支管理与本地 Hooks 校验

### 一键初始化
在仓库根目录运行初始化脚本：

```bash
./scripts/setup-dev.sh
```

该脚本会自动完成以下操作：
1. 配置本地 Git Hooks 路径为 `.githooks`（`git config core.hooksPath .githooks`）并赋予执行权限；
2. 安装 `backend/` 依赖；
3. 安装 `frontend/` 依赖及 Playwright Chromium 测试浏览器；
4. 校验 `scripts/qa-report.sh` 可执行权限。

### 环境变量配置（完整开发模式）
密钥与本地配置仅放在从 `.example` 复制出来的文件中（不入库）：

```bash
cp ecosystem.config.example.cjs ecosystem.config.cjs
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
```

> 若仅需无 API Key 快速体验，可直接运行 `bash examples/run-demo.sh`。

---

## 2. 本地前后端启动

### 启动后端服务
```bash
cd backend
npm start
```
- 入口文件为 `src/server-express.js`。开发调试时可使用 `npx nodemon src/server-express.js`。

### 启动前端服务
```bash
cd frontend
npm run dev
```
- 使用 Vite 启动开发服务器（`vite --host 0.0.0.0`）。
- 生产构建与类型检查：`npm run build`（串联执行 `vue-tsc --build` 与 `vite build`）。

---

## 3. 测试与质量门禁

### 全栈一键门禁
提交代码前，建议在仓库根目录运行全栈质量门禁脚本（`.githooks/pre-commit` 与 GitHub Actions `.github/workflows/qa.yml` 均复用此入口）：

```bash
./scripts/qa-report.sh
```

脚本会依次执行以下检查，并在本地生成 `docs/qa_report.md`（已加入 `.gitignore`，不会入库）：
1. **后端单元测试**：`cd backend && npm test`
2. **后端静态检查**：`cd backend && npm run lint`
3. **前端单测与 E2E 测试**：`cd frontend && npm test`（`vitest run && playwright test`）
4. **SQLite 数据库完整性校验**：`cd backend && node scripts/verify-db.js`（当 `CI=true` 时自动跳过）
5. **后端行覆盖率采集**：`cd backend && npm run test:coverage`
6. **前端行覆盖率采集**：`cd frontend && npm run test:coverage`

### 单项常用命令
- **前端仅跑单元测试**：`cd frontend && npm run test:unit`
- **前端仅跑 E2E 测试**：`cd frontend && npm run test:e2e`
- **前端代码规范与类型检查**：`cd frontend && npm run lint` / `npm run type-check` / `npm run format`

---

## 4. 分支与 Commit 提交规范

### 分支管理
项目基于 `main` 分支采用轻量化特性分支模型，遵循**一事一分支**原则：
- `feat/<feature-name>`：新功能或架构改动
- `fix/<scope-or-issue>`：缺陷修复
- `docs/<topic>`：文档新增或更新
- `chore/<task>`：工程配置、构建或依赖维护

### Commit 提交格式
仓库启用了 `.githooks/commit-msg` 自动校验，提交信息须全程使用**中文**（英文术语/代码标识除外），遵循 Conventional Commits 与结构化正文格式：

- **Header**：`<type>(<scope>): <subject>`（不超过 50 字）
  - 常用 `type`：`feat`、`fix`、`refactor`、`docs`、`chore`、`test`、`perf`、`ci`
- **Body**：小节标题统一使用 `【小节名】`（避免使用 `#` 导致被 Git 注释机制剥离），只写代码或 diff 看不出的背景、取舍与验证结论：
  - `fix` 三段式：`【问题现象】`、`【根因分析】`、`【解决方案】`
  - `feat` 四段式：`【背景】`、`【设计概述】`、`【变更内容】`、`【测试与兼容性】`

完整规范与示例请参阅：[`docs/git-commit-convention.md`](docs/git-commit-convention.md)。

---

## 5. PR 检查要点

发起 Pull Request 后，`.github/workflows/qa.yml` 会自动执行以下门禁，合入前须全部通过：

1. **PR 提交说明校验**（`./scripts/check-pr-commit-msgs.sh`）：确保 `base...HEAD` 范围内所有 Commit 符合提交规范。
2. **PR Test plan 校验**（`node scripts/check-pr-test-plan.js`）：PR 描述中必须包含 `## Test plan` 小节，且至少有一个已勾选并附带说明的条目（`- [x] ...`），不能遗留未执行的空勾（`- [ ]`）。日修、周扫、拆条与月报在 `gh pr create` 之前跑同一脚本；直接开 PR 时也要先对正文文件跑它。`push` 到 `main` 没有 PR 正文，不在该事件上查。
3. **全栈质量门禁**（`./scripts/qa-report.sh`）：后端单测/Lint、前端 Vitest/Playwright 与覆盖率基线全部通过。
4. **PR 新增行覆盖率**（`node scripts/check-diff-coverage.js`）：前后端本次新增可执行行合并行覆盖率须达到 **80%** 以上。
5. **文档存放合规**：面向外部开发者的公开文档放于 `docs/` 根目录，内部过程记录放于 `docs/internal/`（已忽略）。详见 [`docs/README.md`](docs/README.md)。
