# 杯具店售后助手

一个本地运行的电商售后教学项目。店铺老板可查看售后申请，让多个 Agent 核查订单、库存和替代商品，随后人工确认方案、登记发货及处理结果。

项目使用 Next.js、React、TypeScript 和 PostgreSQL。编排 Agent 负责选择执行路径；订单管理、库存履约、商品发现三个专业 Agent 分别提供业务核查。演示数据和配送信息均为模拟内容，项目未接入真实电商平台、支付或物流接口。

## 功能

- 整理售后申请，跟踪工单、方案审核、发货登记和解决状态。
- 按需调用专家，或执行固定的补发核查流程。
- 原商品缺货时，由库存专家和商品专家依次进行只读替代方案会商。
- 保存同款补发或换款补发的待审方案；只有人工审核接口可以批准方案。
- 记录 Agent 步骤和工具调用，便于查看每轮处理依据。

## 本地运行

需要 Node.js 22.19 或更新版本，以及 pnpm 11。先在本目录安装依赖并生成本地配置：

```bash
pnpm install --frozen-lockfile
pnpm run setup
```

编辑 `.env.local`，按照 [`.env.example`](.env.example) 填写模型提供商、模型名称及对应密钥。`setup` 会生成本地数据库连接和审核口令，已有 `.env.local` 不会被覆盖。

**Windows：**双击 [`启动工作台.cmd`](启动工作台.cmd)。脚本会启动本地 PostgreSQL、执行数据库迁移并启动网页。保持命令窗口打开。

**其他系统：**使用 Docker Compose 启动本地 PostgreSQL，然后运行迁移和网页：

```bash
pnpm db:up
pnpm db:migrate
pnpm dev
```

打开 [http://127.0.0.1:3001/](http://127.0.0.1:3001/)。可从“售后申请”打开工单，再在“售后会话”选择处理方式。老板审核时使用 `.env.local` 中的 `MANAGER_TOKEN`；不要将口令发送给聊天 Agent。

正常会商会调用所配置的模型并产生 API 用量。自动化测试使用受控模型，不会调用付费模型。

## 项目结构

| 路径 | 内容 |
| --- | --- |
| `src/components/` | 页面和交互组件 |
| `src/app/api/` | 服务端接口 |
| `src/lib/agents/` | 编排、专家和工具调用 |
| `src/lib/shop.ts`、`src/lib/store.ts` | 售后状态与业务约束 |
| `db/` | PostgreSQL 数据库迁移 |
| `tests/`、`e2e/` | 自动化测试 |
| `docs/` | 架构、业务流程和评测说明 |

进一步阅读：[代码阅读指南](docs/代码阅读指南.md)、[项目功能架构与评测](docs/项目功能架构与评测.md)、[店铺售后闭环](docs/店铺售后闭环.md)。

## 验证

数据库启动并完成迁移后运行：

```bash
pnpm check
pnpm test
```

端到端测试另需安装浏览器：

```bash
pnpm exec playwright install chromium
pnpm test:e2e
```

工程测试通过不代表真实模型在所有对话中都能给出正确建议。项目的模拟边界和评测方法见[项目功能架构与评测](docs/项目功能架构与评测.md)。

## 上传 GitHub 前

从**本目录**创建仓库，提交源码、测试、`db/`、`docs/`、`pnpm-lock.yaml`、`.env.example`、[LICENSE](LICENSE) 和[来源说明](docs/sources.md)。`.gitignore` 已排除 `.env.local`、依赖、构建产物、本地数据库及运行日志。上传前仍应检查待提交文件，确认没有密钥、用户数据或原始模型响应。

本项目采用 [MIT 许可证](LICENSE)。
