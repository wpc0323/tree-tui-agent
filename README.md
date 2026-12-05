# tree-tui-agent

> 终端里的 AI agent。对话历史是一棵**可分支的树**，每个节点绑定当时的**文件状态**——切回旧节点，上下文和磁盘一起退回去。

**状态：开发中，尚不可用。** 本文件会随功能推进逐步补齐。

<!-- 待补：徽标（CI / 版本 / 许可）、演示 GIF 或 asciinema -->

---

## 为什么做这个

现在终端里的 AI 编码 agent 基本都是**线性上下文**：想换一条思路试试，要么覆盖掉刚才那几轮，要么重开一个会话，之前踩过的坑全部丢失。

有些工具后来加了分支对话，但只解决了对话那一半——**切回旧分支时，代码并没有跟着退回去**。于是模型以为文件还是三天前的样子，实际早被改过。上下文和磁盘对不上，分支就只是个摆设。

这个项目把两件事绑在一起：

| 维度 | 现有工具 | tree-tui-agent |
| --- | --- | --- |
| 对话 | 线性，只能回滚文字 | 任意节点分叉，兄弟分支并存 |
| 文件状态 | 不随对话回退 | 随节点回退，切换后与上下文一致 |
| 分叉成本 | 重开或手工 stash | 一次按键 |

更细的对比与取舍写在 [`docs/decisions.md`](docs/decisions.md)。

<!-- 待补：截一张三栏界面图，左树 / 中对话 / 右 diff -->

---

## 安装

<!-- 待补：定稿后改为真实命令。预期两条路径：
     1. bun build --compile 产出的单文件二进制，直接下载运行
     2. npm i -g tree-tui-agent -->

```bash
# 尚未发布
```

---

## 快速开始

<!-- 待补：确认最终的配置项名称后改写 -->

```bash
# 1. 准备模型接入（任意 OpenAI 兼容端点）
export OPENAI_BASE_URL=https://api.example.com/v1
export OPENAI_API_KEY=sk-...

# 2. 在要修改的项目目录下启动
tree-tui-agent
```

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

会话与文件快照存放在用户数据目录，不在项目内：

- Windows：`%LOCALAPPDATA%\tree-tui-agent\`
- 其他平台：`~/.config/tree-tui-agent/`

其中 `sessions.db` 是会话树（重启后继续），`repos/` 是每个项目的快照仓库。快照只收录项目 `.gitignore` 之外的文件，另会跳过 `.git/`、`node_modules/`、`.venv/`、`dist/` 等目录——**依赖不会被回退**，切换分支后 `node_modules` 保持原样。

---

## 使用

| 键位 | 作用 |
| --- | --- |
| `Enter` | 发送输入 |
| `Ctrl+B` | 在输入框与会话树之间切换焦点 |
| `↑` / `↓`（或 `k` / `j`） | 会话树内移动选中 |
| `←` / `→`（或 `h` / `l`） | 折叠 / 展开选中节点 |
| `Enter`（树内） | 切到选中节点；若选中用户消息，则把原文放回输入框，发送即产生新分支 |
| `y` / `n` | 确认或拒绝待执行的命令、文件写入 |
| `Ctrl+C` | 退出 |

---

## 工作原理

两句话能说清的部分：

1. **会话树**：每个节点只存自己那一条消息，不存「当时的完整历史」。发给模型的上下文，是沿 `parent_id` 从当前节点回溯到根重建出来的——所以兄弟分支天然互相不可见。
2. **文件快照**：每个节点挂一份「路径 → 内容 hash」的清单，内容按 hash 去重存放。切换分支 = 移动当前指针 + 按目标清单对齐磁盘，多删少补，重复切换不累积漂移。

实现约束（独立 git 仓库、必须写 ref、幂等不变量等）见 [`AGENTS.md`](AGENTS.md) 第 6 节。

---

## 路线图

按功能逐步推进，每一步单独一个提交：

- [ ] 项目骨架与文档
- [ ] API 配置与示例配置文件
- [ ] 调用一次模型并显示回复
- [ ] TUI 界面与多轮对话（消息**从一开始就按树结构存储**，暂不显示树视图、不给分叉入口）
- [ ] Agent Loop 与读取文件工具，界面显示工具调用过程
- [ ] 沙箱：限制工作目录
- [ ] 运行命令工具与执行前确认
- [ ] 修改文件工具与 diff 展示
- [ ] 危险操作识别
- [ ] 上下文压缩
- [ ] 会话树视图与分叉交互（数据模型已就位，这一步只加 UI）
- [ ] 文件状态快照与切换回退
- [ ] 打包与发布

---

## 开发

```bash
bun install
bun run dev        # 开发运行
bun run test       # 测试
bun x tsc --noEmit # 类型检查
bun x biome check --write
```

环境尚未初始化（`package.json` 未创建），以上命令待首次 `bun init` 后生效。

---

## 许可

MIT，见 [LICENSE](LICENSE)。
