# tree-tui-agent

> 终端里的 AI agent。对话历史是一棵**可分支的树**，每个节点绑定当时的**文件状态**——切回旧节点，上下文和磁盘一起退回去。

**状态：可用，但只在 Windows 上验证过。** 尚未发布到任何包管理器。

---

## 为什么做这个

现在终端里的 AI 编码 agent 基本都是**线性上下文**：想换一条思路试试，要么覆盖掉刚才那几轮，要么重开一个会话，之前踩过的坑全部丢失。

有些工具后来加了分支对话，但只解决了对话那一半——**切回旧分支时，代码并没有跟着退回去**。于是模型以为文件还是三天前那样子，实际早被改过。上下文和磁盘对不上，分支就只是个摆设。

这个项目把两件事绑在一起：

| 维度 | 现有工具 | tree-tui-agent |
| --- | --- | --- |
| 对话 | 线性，只能回滚文字 | 任意节点分叉，兄弟分支并存 |
| 文件状态 | 不随对话回退 | 随节点回退，切换后与上下文一致 |
| 分叉成本 | 重开或手工 stash | 一次按键 |

更细的对比与取舍写在 [`docs/decisions.md`](docs/decisions.md)。

---

## 安装

需要 [Bun](https://bun.sh) ≥ 1.2。两种方式：

**方式一：从源码运行**

```bash
git clone <仓库地址> && cd tree-tui-agent
bun install
bun run dev
```

**方式二：编译成单文件二进制**

```bash
bun run build          # 产出 dist/tree-tui-agent（Windows 为 .exe）
./dist/tree-tui-agent
```

产物约 **128 MB**——Bun 运行时与 OpenTUI 的原生库都被打进去了，换来的是「拷到任何机器上直接跑，不需要 Node 也不需要装依赖」。实测在空目录中可直接渲染界面。

---

## 快速开始

```bash
# 1. 准备模型接入（任意 OpenAI 兼容端点），推荐直接写 .env
cp .env.example .env
```

```ini
# .env
OPENAI_BASE_URL=https://api.deepseek.com
OPENAI_API_KEY=sk-你的密钥
OPENAI_MODEL=deepseek-flash
OPENAI_THINKING=disabled
```

```bash
# 2. 在要修改的项目目录下启动
tree-tui-agent
```

进去以后直接说话即可，例如「看一下 package.json 的 scripts，然后加一个 lint 脚本」。模型需要读文件、跑命令、改文件时会发起工具调用，命令与写入都会先弹确认框。

---

## 配置

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `OPENAI_BASE_URL` | OpenAI 兼容端点地址，只写到 `/v1` 这一级 | `https://api.openai.com/v1` |
| `OPENAI_API_KEY` | 密钥，**只从环境变量或 `.env` 读取** | 无（必填） |
| `OPENAI_MODEL` | 模型名 | 无（必填） |
| `OPENAI_TIMEOUT_MS` | 单次请求超时（毫秒） | `120000` |
| `OPENAI_THINKING` | 思考模式 `enabled` / `disabled`，留空则不发送该字段 | 空 |
| `OPENAI_CONTEXT_LIMIT` | 上下文上限（估算 token），超过 80% 触发压缩 | `32000` |

`OPENAI_THINKING` 是 DeepSeek 的扩展参数，留空时不会发送——换成严格校验的兼容端点也不会因未知字段被拒。DeepSeek 默认开思考，agent 每轮都调模型，建议显式写 `disabled`。

### 在程序里改模型

按 `Ctrl+P` 打开设置面板，可以改**端点、密钥、模型**；打开时会自动向端点请求 `/models` 列出可用模型名，直接照着填。`Tab` 切字段、`Enter` 保存、`Esc` 或再按一次 `Ctrl+P` 关闭。

保存后**立即生效**，不用重启。改动写进 `settings.json`，优先级高于 `.env`——`.env` 当默认值，界面里改过的以界面为准。

### 风险提示规则（可选）

执行命令或写文件前会弹确认框；危险操作会额外标红并给出原因。规则可以在用户数据目录里改，不必改代码：

- Windows：`%LOCALAPPDATA%\tree-tui-agent\config.json`
- 其他平台：`~/.config/tree-tui-agent/config.json`

```json
{
  "enabled": true,
  "rules": [
    {
      "id": "no-touch-dist",
      "level": "danger",
      "reason": "不要改构建产物",
      "target": "command",
      "pattern": "(^|[;&|]|\\n)\\s*(rm|mv)\\s+[^\\n]*\\bdist\\b"
    },
    {
      "id": "sudo",
      "level": "danger",
      "reason": "这条我自己来",
      "target": "command",
      "pattern": "(^|[;&|]|\\n)\\s*sudo\\s+"
    }
  ]
}
```

同 `id` 覆盖内置规则，新 `id` 追加；`enabled: false` 只关掉风险标注，**确认框仍然会出现**。规则只支持正则，不支持脚本或自然语言——判定必须是确定的。

### 数据存放

会话与文件快照存放在用户数据目录，不在项目内：

- Windows：`%LOCALAPPDATA%\tree-tui-agent\`
- 其他平台：`~/.config/tree-tui-agent/`

其中 `sessions.db` 是会话树（重启后继续），`settings.json` 是界面里改过的模型设置，`repos/` 是每个项目的快照仓库。快照只收录项目 `.gitignore` 之外的文件，另会跳过 `.git/`、`node_modules/`、`.venv/`、`dist/` 等目录——**依赖不会被回退**，切换分支后 `node_modules` 保持原样。

---

## 使用

| 键位 | 作用 |
| --- | --- |
| `Enter` | 发送输入 |
| `Ctrl+B` | 在输入框与会话树之间切换焦点 |
| `Enter`（树聚焦时） | 展开全屏会话树 |
| `Ctrl+P` | 打开/关闭模型设置面板（可改端点、密钥、模型） |
| `↑` / `↓`（或 `k` / `j`） | 会话树内移动选中 |
| `←` / `→`（或 `h` / `l`） | 折叠 / 展开选中节点 |
| `Enter`（全屏树内） | 切到选中节点；切完自动退回主界面 |
| `e`（树内） | 编辑重发：原文放回输入框，发送即产生同级新分支 |
| `y` / `n` | 确认或拒绝待执行的命令、文件写入 |
| `Ctrl+C` | 退出 |

界面三块：左**会话树**、中**对话**、下**输入框**。

会话树只画结构，不塞正文——每行只有角色（`你` / `助手` / `摘要`）和连接符：

```
▾ ○ 你
   └─ ▾ ○ 助手
      ├─ ▾ ○ 你
      │  ├─   ● 助手        ← ● 是当前节点
      │  └─   ○ 助手
      └─   ○ 助手
```

`Ctrl+B` 进树后按 `Enter` 展开**全屏会话树**，长会话也能看清——进入时直接定位到当前节点，移动选中时视口会跟着走：选中项越出可视区中间 50% 就把画面滚过去，远在前面的节点随之滑出、原本看不见的节点滑进来。

**被选中的那一行下方才展开它的正文**（一行，超出宽度截断），换选即收回。这样分支多的时候也不会被文字淹没。

三种分叉方式：

1. **换思路**：树里选中旧的用户消息，按 `Enter`，原文回到输入框，改完再发——产生同级新分支
2. **继续某节点**：选中任意回答按 `Enter`，从那里往下长
3. **多答案并存**：同一问题下可以有多个回答，树里都留着，随时切

切分支时**文件也会跟着回退**：磁盘对齐到那个节点的快照，多删少补，来回切不累积残留。

---

## 限制（先说清楚，免得误用）

- **依赖与构建产物不回退**。`node_modules`、`dist` 这类被忽略的文件不参与快照。
- **编辑器里未保存的缓冲区不受保护**。缓冲区不在磁盘上，切分支后你在编辑器里一保存就会覆盖回滚结果。切之前先存盘。
- **每个项目一条会话**，暂不支持多会话并存。
- **token 用量是估算的**（按字符数 ÷ 2 保守高估），不接分词器，因此压缩触发点是近似值。
- **只在 Windows 上验证过**。POSIX 路径下沙箱、进程组杀灭、软链恢复这些分支写了代码但没有实机跑过。

---

## 工作原理

两句话说清：

1. **会话树**：每个节点只存自己那一条消息，不存「当时的完整历史」。发给模型的上下文，是沿 `parent_id` 从当前节点回溯到根重建出来的——所以兄弟分支天然互相不可见。
2. **文件快照**：每个节点的文件树用 git 的 plumbing 存成 `tree` 对象，`refs/nodes/<节点id>` 直接指着它（连 commit 都不建）。恢复是按清单对齐：算出现状 → 删掉目标里没有的 → 写回内容。

实现约束见 [`AGENTS.md`](AGENTS.md) 第 5、6 节；每个决定的理由见 [`docs/decisions.md`](docs/decisions.md)。

---

## 路线图

- [x] 项目骨架与文档
- [x] API 配置与示例配置文件
- [x] 调用一次模型并显示回复
- [x] TUI 三栏骨架与多轮对话（消息从一开始就按树存储）
- [x] Agent Loop 与读取文件工具
- [x] 沙箱：限制工作目录
- [x] 运行命令工具与执行前确认
- [x] 修改文件工具与 diff 展示
- [x] 危险操作识别（可插拔规则）
- [x] 上下文压缩
- [x] 会话树视图与分叉交互
- [x] 文件状态快照与切换回退
- [x] 会话持久化
- [x] 打包与发布准备

已知待办：演示 GIF、POSIX 实机验证、多会话支持、编辑器缓冲区保护。

---

## 开发

```bash
bun install
bun run dev         # 开发运行
bun run build       # 编译单文件二进制
bun run test        # 全部测试（bun test）
bun run typecheck   # tsc --noEmit
bun run lint        # biome check
```

测试全是 `bun test`：界面测试需要 OpenTUI 的原生 FFI，而它只在 Bun 运行时里可用，Vitest 跑在 Node 里会直接失败。

---

## 许可

MIT，见 [LICENSE](LICENSE)。
