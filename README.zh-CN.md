# tree-tui-agent

> 终端里的 AI agent。对话历史是一棵**可分支的树**，每个节点绑定当时的**文件状态**——切回旧节点，上下文和磁盘一起退回去。

仅在 Windows 上验证过 · 尚未发布到包管理器 · [English](README.md) · 简体中文

## 为什么

线性 agent 逼你二选一：覆盖掉刚才那几轮，或者重开一个会话把做过的活全丢掉。有些工具加了分支对话，但**切回旧分支时代码并不会退回去**——模型以为文件还是几天前的样子。没有文件状态的分支，只是个摆设。

| | 现有工具 | tree-tui-agent |
| --- | --- | --- |
| 对话 | 线性，只能回滚文字 | 任意节点分叉，兄弟分支并存 |
| 文件 | 不随对话回退 | 随节点回退 |
| 分叉成本 | 重开或手工 stash | 一次按键 |

## 安装

需要 [Bun](https://bun.sh) ≥ 1.2。

```bash
bun install && bun run dev               # 从源码运行
bun run build && ./dist/tree-tui-agent   # 或编译成单文件二进制
```

二进制约 128 MB（Bun 运行时 + OpenTUI 原生库都打进去了），拷到没装 Node、没装依赖的机器上也能直接跑。

## 快速开始

```ini
# .env —— 任意 OpenAI 兼容端点
OPENAI_BASE_URL=https://api.deepseek.com
OPENAI_API_KEY=sk-你的密钥
OPENAI_MODEL=deepseek-flash
OPENAI_THINKING=disabled
```

```bash
tree-tui-agent     # 在你要修改的项目目录里启动
```

然后直接说话即可。读文件、跑命令、写文件都是工具调用——命令与写入会先弹确认框。

## 键位

| 键 | 作用 |
| --- | --- |
| `Enter` | 发送 |
| `Ctrl+B` | 聚焦会话树（在全屏里则返回） |
| `Enter`（树内） | 展开全屏会话树 |
| `↑` `↓`（`k` `j`） | 移动选中 |
| `←` `→`（`h` `l`） | 折叠 / 展开 |
| `Enter`（全屏内） | 切到选中消息，文件一起回退 |
| `e`（树内） | 编辑重发：原文回输入框，发送即产生同级分支 |
| `Ctrl+L` | 会话列表（`↑↓` 选、`Enter` 切换、`Ctrl+N` 新建） |
| `Ctrl+P` | 模型设置（端点、密钥、模型） |
| `y` / `n` | 允许 / 拒绝待执行的命令或写入 |
| `Ctrl+C` | 退出 |

## 会话树

树里**只有你自己的消息**，助手回复不单独占行。`●` 是当前所在，`│` 是主干，`├─ └─` 是分支；只有选中的那一行才展开正文。

```
● 你
│
├─ ○ 你
│  │
│  ├─ ○ 你
│  └─ ○ 你
└─ ○ 你
```

`Ctrl+B` 后按 `Enter` 展开**全屏会话树**：进入时居中在当前节点，之后跟着选中项走——一旦选中项离开屏幕中间 50% 就滚动。

切分支时**文件也跟着回退**：磁盘对齐到那个节点的快照，多删少补，来回切不累积残留。

## 配置

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `OPENAI_BASE_URL` | OpenAI 兼容端点，写到 `/v1` 这一级 | `https://api.openai.com/v1` |
| `OPENAI_API_KEY` | 密钥，**只从环境变量或 `.env` 读** | 必填 |
| `OPENAI_MODEL` | 模型名 | 必填 |
| `OPENAI_TIMEOUT_MS` | 单次请求超时 | `120000` |
| `OPENAI_THINKING` | `enabled` / `disabled`；留空则不发送该字段 | 空 |
| `OPENAI_CONTEXT_LIMIT` | 上下文上限（估算 token），到 80% 触发压缩 | `32000` |

`Ctrl+P` 可在运行时改端点 / 密钥 / 模型，打开时会请求 `/models` 列出候选，保存写进 `settings.json`，优先级高于 `.env`。

**风险规则**——危险命令会在确认框里标红。规则在 `%LOCALAPPDATA%\tree-tui-agent\config.json`（其他平台为 `~/.config/tree-tui-agent/config.json`）；只支持正则，同 `id` 覆盖内置规则，`enabled: false` 只关标注、**确认框仍然出现**。格式（含 JSON 示例）与理由见 [`AGENTS.md`](AGENTS.md) §6.1。

会话与快照也存在这里（`sessions.db`、`repos/`）。一个项目可以有多条会话，按最近使用分组。快照跳过 `.gitignore` 的文件，另加 `.git/`、`node_modules/`、`.venv/`、`dist/`——**依赖不会被回退**。

## 限制

- 依赖与构建产物**不会**回退。
- **编辑器里未保存的缓冲区不受保护**——切分支前先存盘。
- token 用量是**估算**（字符数 ÷ 2），压缩触发点是近似值。
- **只在 Windows 上验证过**；POSIX 的沙箱 / 进程组 / 软链分支还没在真机跑过。

## 文档

实现约束见 [`AGENTS.md`](AGENTS.md)，决策理由见 [`docs/decisions.md`](docs/decisions.md)。开发命令：`bun run test`、`typecheck`、`lint`（测试必须用 `bun test`——界面依赖 OpenTUI 的原生 FFI）。

## 许可

MIT，见 [LICENSE](LICENSE)。
