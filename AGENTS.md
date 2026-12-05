# AGENTS.md

> 给 AI 编码代理和新加入者的项目说明书。每次动手前先读这一份。
> 决策的来龙去脉在 `docs/decisions.md`，本文只写「现在是什么、必须遵守什么」。
> 标 `待实现期补` 的部分，等项目跑起来再填。

---

## 0. 文档地图

| 文件 | 给谁看 | 说明 |
| --- | --- | --- |
| `README.md` | 用户（英文） | GitHub 默认入口 |
| `README.zh-CN.md` | 用户（中文） | **与英文版必须同步**：改功能、改键位、改限制时两处一起改 |
| `AGENTS.md` | AI 代理 / 新加入者 | 现在是什么、必须遵守什么；不写历史 |
| `docs/decisions.md` | 想追原因的人 | 每条决定的理由与影响 |

两份 README 结构必须一致（章节顺序、表格列数、代码块）。只改一边等于制造两种事实。

---

## 1. 项目是什么

**tree-tui-agent** —— 跑在终端里的 AI agent，对话历史是**可分支的树**，每个节点绑定当时的**文件状态**；切换分支时上下文与磁盘一起回退。

- **目标用户**：需要在一个问题上反复试错、又要能随时退回某个「岔路口」重来的开发者
- **当前阶段**：可用（v0.0.1）。13 步计划已完成，另加了多会话；仅在 Windows 实机验证过，尚未发布到包管理器
- **核心目标**（按重要性）：
  1. 会话树：任意节点分叉、切换，同一提问的多条回答作为兄弟节点并存
  2. 文件状态随节点回退：切回旧节点后，模型看到的上下文和磁盘上的文件必须一致
  3. 一条命令安装，用户不需要预装运行时

**非目标**：

- 不做 Web / GUI 界面
- 不做多用户、云端同步、账号体系
- 不做模型训练或微调

---

## 2. 用了哪些技术

| 项 | 选择 | 备注 |
| --- | --- | --- |
| 语言 | **TypeScript**（strict） | 不允许 `any`，除非在注释里写明理由 |
| 运行时 / 包管理 / 打包 | **Bun** | `bun install` / `bun run` / `bun build --compile` |
| 界面库 | **OpenTUI** + React 渲染器 | 版本必须锁死，见本节末尾风险 |
| 布局 | OpenTUI 的 flexbox style | 不引入 CSS 框架 |
| Lint / 格式化 | **Biome** | 一个工具顶掉 eslint + prettier |
| 测试 | **Bun test**（`bun:test`） | 与界面共用运行时，见 D20；不用 Vitest |
| 存储 | **`bun:sqlite`**（会话树）+ 独立 git 仓库（文件快照） | 不引第三方 ORM |
| Agent 消息格式 | **OpenAI Chat Completions** | 见 §5 |

**选型理由（只写非显然的）**：

- **TypeScript 而非 Python**：本项目 60% 的复杂度在「父子关系、leaf 指针、快照清单对账」这类状态不变量上，类型系统能在编译期抓住一整类错误；公开分发靠 npm/Bun 一条命令，不要求用户装运行时。Python + textual 方案曾被评估并废弃，原因见 D11。
- **OpenTUI 而非 Ink**：Ink 只有约 18 个组件、没有多栏容器与焦点管理，Claude Code 是 fork 了 Ink 自己重写渲染层才做出界面的。OpenTUI 提供 `ScrollBox`（含视口裁剪）、`Diff`、`Markdown`、`Code`、`Input`/`Textarea` 和嵌入式终端，正好覆盖本项目需要的三栏。
- **Bun 而非 Node**：内建 `bun:sqlite` 与 `Bun.spawn`，省掉两个依赖；`bun build --compile` 能直接产单文件二进制，这是 D17 的分发前提。
- **单文件二进制验证过可用**：`bun build --compile` 会把 OpenTUI 的原生库一起打包，产物约 128 MB，空目录里能直接渲染界面。体积换的是「不需要 Node、不需要装依赖」。
- **测试用 Bun test 而非 Vitest**：OpenTUI 的原生 FFI 只在 Bun 运行时可用，Vitest 的 worker 跑在 Node 里，界面测试会直接抛 `native FFI is not available for this runtime yet`。

**已知风险**：OpenTUI 仍在 v0.x，API 会变。因此 UI 层必须是薄适配层——`core/` 与 `snapshot/` 不得感知渲染库的存在，换渲染方案时只改 `ui/`。

---

## 3. 目录结构

```
tree-tui-agent/
├── src/
│   ├── index.tsx         # 入口：读配置、建 renderer、挂载 App
│   ├── app.tsx           # 根组件：装配三栏 + 会话交互
│   ├── ui/               # 只负责呈现，不含业务规则
│   │   ├── tree-pane.tsx # 会话树视图（折叠、高亮 leaf、切分支）
│   │   ├── chat-pane.tsx # 消息渲染（Markdown / Code / 流式）
│   │   ├── diff-pane.tsx # 当前节点改了哪些文件（用 Diff 组件）
│   │   ├── composer.tsx  # 输入框
│   │   ├── tree-rows.ts  # 树拍平 + 行文本（只列用户消息，rowLine/spineLine/previewLine）
│   │   ├── tree-view.tsx # 树视图 + 视口跟随（滚动居中）
│   │   ├── scroll.ts     # 视口跟随即纯函数（可单测）
│   │   └── keymap.ts     # 键位与提示文案集中定义
│   ├── core/             # 纯逻辑，不 import ui、不 import 渲染库
│   │   ├── session.ts    # 节点树、leaf 指针、上下文重建
│   │   ├── types.ts      # Message / Node / Snapshot 类型
│   │   ├── diff.ts       # 生成 unified diff，供确认框与界面渲染
│   │   ├── tokens.ts     # token 估算（按字符保守估计，不引分词器）
│   │   └── invariants.ts # 不变量断言（单父、无环、幂等）
│   ├── agent/
│   │   ├── llm.ts        # OpenAI 兼容客户端 + 流式解析
│   │   ├── loop.ts       # tool_calls 循环与轮数上限
│   │   ├── sandbox.ts    # 路径沙箱：语法层 / 字面层 / realpath 层三重校验
│   │   ├── client.ts     # 聊天客户端：send / summarize / listModels
│   │   ├── danger.ts     # 危险操作分级：规则数据 + 评估器（只提示，不拦截）
│   │   ├── risk-config.ts # 读取用户自定义风险规则并合并内置规则
│   │   └── tools/        # types(注册表) / read / write / shell
│   ├── snapshot/
│   │   ├── git.ts        # plumbing 薄封装（add/write-tree/read-tree/update-ref）
│   │   ├── store.ts      # 快照建立与对齐恢复（多删少补）
│   │   ├── binder.ts     # 节点 ↔ 文件树绑定、切换时先存当前再回退目标
│   └── storage/
│       ├── db.ts         # bun:sqlite：会话树与快照绑定的存取
│       ├── settings.ts   # 界面改过的模型设置（优先于 .env）
│       ├── session-groups.ts # 会话列表按日历日分组（纯函数）
│       └── paths.ts      # 用户数据目录：配置、会话、快照
├── tests/
├── docs/decisions.md
└── AGENTS.md
```

**去哪改什么**：

| 要改的东西 | 位置 |
| --- | --- |
| 布局、配色、栏位划分 | `src/ui/` + `src/app.tsx` |
| 键位（新增键位必须同步更新帮助面板） | `src/ui/keymap.ts` |
| 分支/切换/上下文重建的规则 | `src/core/session.ts` |
| 树的不变量与断言 | `src/core/invariants.ts` |
| 新增一个工具 | `src/agent/tools/`，并在 `tools/index.ts` 注册 |
| 文件的路径校验（沙箱） | `src/agent/sandbox.ts`——不得在工具里自己拼路径 |
| 模型接入、流式、重试 | `src/agent/llm.ts` |
| 快照建立/恢复/忽略规则 | `src/snapshot/` |
| 数据库表结构 | `src/storage/db.ts` |

---

## 4. 怎样运行、怎样测试

> 环境尚未初始化（`package.json` 未创建），下列命令待首次 `bun init` 后生效。

| 目的 | 命令 |
| --- | --- |
| 安装依赖 | `bun install` |
| 开发运行 | `bun run dev` |
| 直接跑入口 | `bun run src/index.ts` |
| 类型检查 | `bun x tsc --noEmit` |
| Lint + 格式化 | `bun x biome check --write` |
| 编译单文件二进制 | `bun run build` → `dist/tree-tui-agent`（Windows 自动加 `.exe`） |
| 跑全部测试 | `bun run test`（即 `bun test`） |
| 跑单个测试 | `bun test tests/session.test.ts` |
| 打包单文件 | `bun build --compile src/index.ts --outfile dist/tree-tui-agent` |

**提交前的最低要求**：`tsc --noEmit` 通过 + Biome 无报错 + 测试全绿。代理不得跳过，也不得在测试失败时代替用户宣称「已完成」。

**测试范围**：

- **必须写测试**：`core/diff` 的 hunk 边界（空文件、新建、多 hunk、超大文件退化）、`core/` 的树操作与上下文重建、`snapshot/manifest` 的对齐算法、切换幂等性（属性测试）、沙箱的越界与软链场景、确认被拒绝时命令确实没跑
- **`Ctrl+M` 在终端里等同回车**（0x0D），不能用作快捷键。本项目用 `Ctrl+P` 开设置面板。
- **单独按 ESC 在测试环境里不产生按键事件**，所以开关类操作必须再提供一个可靠键（设置面板同时支持 `Ctrl+P` 关闭）。
- **全局按键处理器要读 ref，不要读闭包**：`useKeyboard` 的订阅与重渲染不同步，读闭包会拿到上一帧的 state（症状：全屏后第二次 Enter 仍被当成「进入全屏」）。本项目用 `live` ref 存最新 state。
- **底部状态行只有一行**：键位提示 + 临时提示 + 用量挤在一起，任何一段变长都会折行（折行会把「文件已回退」拆成两行，还会挤掉错误提示）。文案必须控制长度，`^B` 这类缩写就是为此。
- **滚动位置不能靠查布局**：组件刚挂载时 `viewport.height`、`scrollHeight` 都是 0，赋值会被钳到 0。改成由终端尺寸 + 行高算出目标值，并对「赋值没生效」做几次重试。
- **树只画结构，正文按需展开**：`rowLine` 只管连接符与角色标签，`previewLine` 只在选中时渲染正文。正文塞进每一行会让深树无法阅读（截图中一行文本换行成两行，把结构挤没了）。
- **危险识别的误报比漏报更伤**：误报会把用户训练成无脑按 y，警告随之失效。规则只匹配「命令位置」上的危险动词，`grep -r "rm -rf" docs` 必须判为安全。
- **碰子进程的测试必须自带时间上限**：超时用例要断言「实际耗时小于阈值」，否则进程杀不干净时测试会挂住而不是失败
- **架构约束也要写成测试**：`tests/architecture.test.ts` 会检查「core 不引渲染库」「工具必须走 sandbox」「ui 不直接读文件」。规则只写在文档里会被忘掉，写成断言才能在提交前拦住。
- **可以只人工验证**：UI 的视觉排布、颜色、键位手感
- **不要做**：终端像素级快照测试——主题/字体/尺寸一变就红，维护成本高于收益

---

## 5. Agent 消息格式

内部统一使用 OpenAI Chat Completions 的 `messages` 结构，不自定义平行体系。

- 角色：`system` / `user` / `assistant` / `tool`
- 工具调用：assistant 发起 `tool_calls`，结果以 `role: "tool"` + `tool_call_id` 回填，不另造字段名
- 接入参数：必填 `base_url`、`api_key`、`model`；可选 `timeout`、`thinking`，指向任意 OpenAI 兼容端点
- `thinking` 是 DeepSeek 的扩展字段，**未配置时不发送**——严格校验的兼容端点收到未知字段会直接 400
- **节点只存自己那一条消息**，上下文按 `parent_id` 从 leaf 回溯到根重建；不存「当时的完整历史」
- **压缩节点也是树上的节点**：回溯途中遇到 `kind: "compaction"` 就停止，其上方历史由一段摘要代表（见 §5.1）
- 额外信息（UI 状态、标签、渲染标记）不得塞进 `messages`，另放旁挂字段

**原因**：消息结构一旦偏离规范，换供应商或换本地模型就得改数据结构与解析逻辑；而节点存全量历史会让分支互相污染，切换分支时无法保证「读不到兄弟分支」。

### 5.1 上下文压缩

- 估算 token 超过 `OPENAI_CONTEXT_LIMIT` 的 80% 时，先把当前上下文交给模型生成摘要，再追加一个**压缩节点**
- 摘要喂的是「当前上下文」而不是原始全量历史——这样对已压缩的历史再次压缩时，摘要会自然叠加
- 回溯遇到压缩节点即停止：`buildContext` 与界面用的 `pathItems` 必须遵循**同一条**停止规则，否则界面会展示模型看不到的消息
- 摘要以 `role: "user"` + `〔前文摘要〕` 前缀注入：OpenAI 没有「摘要」角色，而部分兼容端点不接受中途出现的 system
- token 是**估算值**（字符数 / 2，保守高估），不引分词器：单个分词器只对特定模型准确，反而制造错觉

---

## 6. 文件状态快照（本项目最核心、最不许简化的部分）

**机制**：每个节点绑一份「路径 → 内容 hash」的清单；内容按 hash 存在独立 git 仓库里，同内容全局只存一份。

四条硬性实现要求：

1. **独立仓库**：`--git-dir` 指向 `%LOCALAPPDATA%\tree-tui-agent\repos\<project-id>`，`--work-tree` 指向项目根。绝不操作项目自己的 `.git`。
2. **每个持久化快照必须写 ref**（`refs/nodes/<node-id>`）。`git stash create` 之类返回的是悬空 commit，没有 ref 会被 `git gc` 回收，数据静默丢失。本项目连 commit 都不建——ref 直接指向 `write-tree` 产出的 tree 对象，被 ref 引住就不会被回收。
3. **恢复是对齐清单，不是打补丁**：让磁盘文件集合等于目标清单，多删少补。`git stash apply` 只恢复已知改动、不删除之后新建的文件，用它会导致切回旧分支后残留新文件。实现顺序：`add -A` 算出现状 → 删掉目标里没有的 → `read-tree -u --reset` 写回内容。
4. **切换幂等**：A→B→A 之后磁盘与首次在 A 时逐字节一致。用随机切换序列的属性测试验证。

切换前的三道防线：

| 防线 | 做法 | 防的是 |
| --- | --- | --- |
| 自动快照 | 切走前把当前工作区拍快照绑到**当前**节点（不弹窗） | 未保存改动因切换而丢失 |
| 无快照则不动盘 | 目标节点没有可沿用的快照时不碰磁盘，并提示 | 凭空改写用户文件 |
| 界面明示 | 底部提示「文件已回退到该节点 / 该节点没有文件快照」 | 用户不知道磁盘到底动没动 |

**尚未覆盖**：编辑器里未保存的缓冲区不受快照保护（缓冲区不在磁盘上），切分支后一旦保存就会覆盖回滚结果。这一条目前只在文档里约定「切前先存盘」。

**快照触发时机**：只在工具或命令**确实修改了文件**时才落快照；无变更的节点标记「沿用最近祖先清单」，不新建对象。

---

## 5.2 会话持久化

- 存 `%LOCALAPPDATA%\tree-tui-agent\sessions.db`（`bun:sqlite`）；**一个工作区可有多条会话**，`sessions.root` 关联项目，节点与快照绑定按 `session_id` 隔离
- 老库迁移：早期 `sessions` 表没有 `title` / `created_at`，用 `PRAGMA table_info` 判断后 `ALTER TABLE` 补列，旧会话保留不丢
- 标题取第一条用户消息（截断 24 字）；已写入的标题不会被后续保存覆盖
- 节点**只增不改**，保存用 upsert 而非「先删后插」：每轮对话会触发多次保存，全量重写等于反复清空重建
- 快照绑定（nodeId → tree）也入库——否则重启后「节点↔文件树」的关系断了，切分支不会回退文件
- `Session.restore` 要求 rows **按创建顺序**排列：子节点序遍历依赖插入先后，顺序错了「多回答并存」的次序会颠倒

---

## 6.1 用户配置：风险规则

配置文件位于用户数据目录（Windows 为 `%LOCALAPPDATA%\tree-tui-agent\config.json`），不在项目内——风险偏好属于个人，不该因为 clone 别人的仓库就被改掉。

- 规则是**声明式的**：`id / level / reason / target / pattern / flags`，只支持正则匹配，**不加载任何可执行内容**
- 同 `id` 覆盖内置规则，新 `id` 追加；`enabled: false` 关闭提示但**保留确认**
- 配置写错（JSON 破损、字段非法、正则编译失败）会直接启动失败并打印原因——静默降级会让人以为规则生效了
- README 不再内嵌示例，格式以这里为准：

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
    }
  ]
}
```

`target` 为 `command` 时 `pattern` 匹配命令文本，为 `write` 时匹配路径；`onlyWhenOverwriting: true` 让写入规则只在覆盖已有文件时生效。

---

## 7. 硬性约束

以下几条没有例外，也不要因为「看起来合理」就放宽。

| 约束 | 原因 |
| --- | --- |
| **API key 不得写进代码** | key 进 git 历史就清不干净；仓库公开或被 fork 即被盗刷额度；写死后换环境要改代码。唯一入口是环境变量或已 gitignore 的 `.env`。日志、堆栈、测试用例、示例配置的默认值同样不许出现。 |
| **只做本次要求的改动** | 顺手重构会把改动埋进无关 diff，无法评审、无法单点回滚；引入未验证的变更，出问题分不清是谁引起的。需要额外改动时先说明并等确认。 |
| **不要自行提交和推送** | 提交与推送是对外动作，只有你知道当前改动是否完整可交付。push 还会影响远端。代理最多给出建议的提交信息。 |
| **不得在用户仓库上执行 git 写操作** | 快照用的是独立 `--git-dir`。对项目自己的 `.git` 执行 commit / stash / checkout / reset 会破坏用户工作流，属于严重越界。只读命令（`status`、`log`、`diff`）可以。 |
| **不得把 `@opentui/*`、`react` 引入 `core/`、`snapshot/`** | 分层一旦破了，核心逻辑就再也无法脱离渲染库单测，也无法换渲染方案。 |

**澄清**：约束三说的「提交」指对用户仓库的交付动作；§6 的自动快照写在私有仓库、只用于节点回退，与它不冲突。

---

## 8. 代理行为边界

- **可自主做**：新增文件、改单个函数、补测试、按 Biome 的提示修格式
- **必须先问**：增删依赖、改目录结构、改公开类型、改数据库 schema、升级被锁版本的 OpenTUI
- **绝对禁止**：改 LICENSE、force push、提交密钥、删除用户数据目录、未跑通测试就宣布完成、跳过类型检查

---

## 9. 已知坑与设计决策（待实现期补）

> 踩坑后**必须**写清「现象 → 根因 → 规避方式」，只写结论的没有价值。

**有意为之、不要「优化」掉的设计**：

- 节点只存单条消息，不存全量上下文 —— 这是分支互不可见的前提
- 恢复走「删多余文件」而不是「叠加改动」 —— 前者幂等，后者会累积残留
- 快照忽略 `node_modules`、`.venv` 等目录 —— 目的是控制体积，代价是回滚不完整，已在界面明示

（实现期发现的新坑追加到这里）

- **模型名以端点返回的报错为准，不要信文档写法**。DeepSeek 的模型 ID 实际是 `deepseek-flash` / `deepseek-v4-pro`；写 `deepseek-v4.1-flash` 会收到 400，且报错里会直接列出它接受的名字。遇到 400 先读服务端的 `error.message`，再猜。
- **`mockInput.pressKey` 的参数是 KeyCodes 名称**，不是键名：写 `"ARROW_UP"` 而不是 `"up"`，后者会被逐字打出来（u、p）。可用的名字见 `@opentui/core/testing` 的 `KeyCodes`。
- **单独按 ESC 在 mock 输入里不产生按键事件**（解析器会等待后续字节）。所以「返回」这类键不要只绑 ESC，必须另给一个能生效的（本项目用 `Ctrl+B` 切换焦点）。
- **界面测试必须把交互包进 `act`**。`testRender` 会开启 `IS_REACT_ACT_ENVIRONMENT`，`act` 之外发生的状态更新会被 React 丢弃——现象是「模型已返回、界面不刷新」，很容易误判成渲染 bug。
- **输入框提交后要手动清空**。`InputRenderable` 不自动清空 value，不清的话下一轮会把上一轮的文字接在前面。
- **杀进程要连子进程一起杀**。Windows 上 `proc.kill()` 只结束外层 `cmd.exe`，子进程仍持有管道，读取会一直挂住——必须 `taskkill /t /f`；POSIX 用独立进程组 `kill(-pid)`。
- **DeepSeek 默认开启思考模式**。实测「1+1=?」的 29 个输出 token 全是 `reasoning_tokens`，响应里还会多一个 `reasoning_content`。agent 每轮都调模型，不关掉就是每轮多付一份推理成本。`.env` 里设 `OPENAI_THINKING=disabled`；该字段不要回传给服务端，也不要塞进下一次请求的 `messages`。

---

## 10. 参考

- 仓库：https://github.com/wpc0323/tree-tui-agent
- 决策记录：`docs/decisions.md`（含同类工具对比、pi-mono 源码考察）
- 许可证：MIT
- 设计参考：[elia](https://github.com/darrenburns/elia)（Apache-2.0，Python，消息树的数据模型可借鉴）、[pi-mono](https://github.com/gab-e-ai/pi-mono)（`/tree` 的交互设计、`git stash create` 技巧）、[OpenTUI 文档](https://opentui.com/docs)
- **许可红线**：[toad](https://batrachian.ai) 是 AGPL-3.0，抄其源码会给本项目带上传染性义务，禁止复制
