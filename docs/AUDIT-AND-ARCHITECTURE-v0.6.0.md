# PagePilot 0.6.0 架构评估

基线为 `main` 的 `cbb7df3`，集成 `feat/sota-harness-rust-ui` 的 `296f7b0` 和 `3905bd9`。现有版本已具备任务续做、工具结果回查、子任务和向服务商报告缓存命中率的能力。本次改动将调度与桌面组件拆开，保留可直接升级的旧配置。

## 评审与取舍

| 范围 | 分支带来的能力 | 集成时发现的问题与处理 |
| --- | --- | --- |
| 计划、过程 | 结构化计划、调用追踪、进度 | 先校验整个计划的编号、环、依赖和证据，再整体替换。修改目标后要求核对计划。受阻与未完事项保留进度，避免误报完成。追踪参数使用白名单摘要。 |
| 上下文 | 长窗口和旧读取裁剪 | 以实际窗口和输出预留为准。完整保存最近工具交换，优先裁剪可回查的旧读取，足够时跳过摘要。只对同一请求前缀的估计偏差调整提前压缩时机。 |
| 工作区 | Rust 文本路径、批量检索和常驻进程 | 统一用 Python 获取文件版本，避免 Windows 文件标识不同。修复目录分页上限、跨编码探测区间重复读取、取消后串读旧响应和归档缓存跨请求问题。拒绝写操作进入常驻读取协议。 |
| 桌面 | 长任务视图和过程分组 | 修复分页、重复加载会话模块和窄窗工具挤出。独立追问直接显示，不改原输入框草稿。系统提示词可展开。保留盾牌开关、供应商设置、历史与工作区绑定。 |
| 隔离 | 扩展解析器与加速程序 | 只使用发布目录中的原生程序。SQLite 只接受独立快照，视图仅展示结构。原生程序进入发布清单，同时保留 Python 回退。 |

## 调度边界

- `harness/` 在模型流和 UI 之外实现调度、对话队列、选择、上下文、研究和恢复。`chatbox/` 持有模型实例、MCP、聊天存储和桌面交互。`agent-source.cjs` 让构建和模拟测试加载相同的模块。
- 每个聊天一个主任务，主请求一次只走一个 SDK 步骤。实时追问按提交顺序用同一个模型、单独的取消信号和有限上下文处理，没有可执行工具。正常询问只记入对话。混合意图只接受用户原话里的连续片段。无效分类交回协调器逐条判断，未经确认不覆盖目标。
- 主循环在写入前、步间和结束前处理已接收的消息。写入调用前保存意图，已发出但结果未知的操作禁止盲目重放。已提交的修改不会自动回滚。模型的计划证据仍要与操作回执和实际文稿核对。
- 需要用户提供关键信息时，`agent_ask` 提供单次选择。一次任务仅有一个名额，计数区分模型请求次数和实际显示次数。超时、跳过、取消、已回答分别处理。明确的目标修订可以使旧问题失效。只有真实输入能形成答复。该工具不改变 Word 审批状态。
- 常规只读调度最多 4 个并发槽，工作区 MCP 另有 4 个只读进程槽。重复读取仅在请求尚未结束、文件版本和参数相同且中间没有写入时共享。按提交顺序分配引用，避免完成顺序改变 F 编号。Word 和发布保留独立的串行与回执保护。子任务并发设置独立。
- 新建且无资料的任务先提供轻量工具列表。调用实际资料或 Word 工具、请求发现工具后加载完整候选列表。不会根据关键词硬编码用户意图。Word 窗口绑定留在本机，空工作区的普通消息不再附加当前文件名和路径供模型解读。

## 参考源码

逐项参考 [DeepSeek Harness 固定提交](https://github.com/deepseek-ai/deepseek-harness/tree/c66d0951286d8351e85186dc50d660ae2703ba4c)。下列实现采用 PagePilot 自有的任务状态、回执与桌面生命周期。

| 源码 | 对 PagePilot 的影响 |
| --- | --- |
| [inbox.ts](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/core/agent-loop/src/inbox.ts) 和 [agent.ts](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/core/agent-loop/src/agent.ts) | 区分输入的到达和主循环接收。将即时回答与修改目标分开。 |
| [batch.ts](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/core/tools/src/batch.ts) 和 [manager.ts](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/subagent/subagent/src/manager.ts) | 有界并发、顺序提交、取消后不越过父任务生命周期。 |
| [region.ts](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/compaction/compaction-basic/src/region.ts)、[summarizer.ts](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/compaction/compaction-basic/src/summarizer.ts) 与 [工具结果裁剪](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/compaction/compaction-tool-result-pruner/src/index.ts) | 普通轮次维持前缀稳定，按调用与结果成组处理，摘要时才替换旧区域。 |
| [QueueDock](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/client/ui-conversation/src/client/queue/QueueDock.tsx)、[ToolCallTree](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/client/ui-tool/src/client/tool/ToolCallTree.tsx) 和 [主题](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/client/ui-theme/src/styles/design-platform.css) | 将活动放在输入框附近。主界面保留通用输入，以中性色与蓝色状态组织信息，在详情页按步查看记录。 |

交互设计也参考了 [Codex 的循环机制](https://openai.com/index/unrolling-the-codex-agent-loop/)、[Codex 桌面交互](https://openai.com/index/introducing-the-codex-app/) 和 [Apple 设计原则](https://developer.apple.com/design/human-interface-guidelines/design-principles/)。本次保留了固定版本的 Chatbox 适配层。替换供应商、存储和审批需要单独的迁移与回退测试。

见[验证结果和适用范围](TESTING-v0.6.0.md)。
