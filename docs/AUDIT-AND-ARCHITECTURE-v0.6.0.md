# PagePilot 全面代码审阅、架构与 UI/UX 演进方案（v0.6.0）

本文基于 SOTA Agent Harness 工程实践，对标 **DeepSeek Harness (`dsh`)** 与 **OpenAI Codex** 的运行时架构、交互体验与性能工程标准，对 PagePilot 0.5.5 现有代码库（C# Word COM 加载项 + Python MCP Bridge + Electron/Chatbox Agent Harness）进行全面代码审阅，并记录已在 `feat/sota-harness-rust-ui` 分支落地的架构升级、格式扩展、UI/UX 改进与 Rust 高性能加速实现。

---

## 一、全面代码审阅发现（Code Review Findings）

通过对 `chatbox/`、`bridge/`、`src/` 核心模块逐行审阅，识别出以下 **10 项高价值缺陷与性能瓶颈**（均已在本分支修复或显著优化）：

| 编号 | 严重度 | 位置 | 问题描述与根因 | 处置状态 |
| --- | --- | --- | --- | --- |
| **F-01** | **P0 性能** | `bridge/workspace_server.py:19-43` | **每次只读调用冷启动 Python 子进程**：`workspace_list/find/read/search/outline/batch` 每次均重新 `create_subprocess_exec(python.exe workspace_files.py)`，Windows 端单次冷启动与库导入耗时 150–400 ms，且 `Semaphore(2)` 将并发限制为 2。 | **已重构**：引入 4 槽位常驻只读 `--serve` Worker 池（每 200 次自动轮换保内存边界），实测 RPC 延迟下降 **36.3×**（Linux 68.45 ms → 1.89 ms）。 |
| **F-02** | **P0 性能/算法** | `bridge/workspace_files.py:508-625` | **纯 Python 线性扫描与重解析**：大文本/代码文件按行 `readline(4096)` 顺序迭代跳过前置行、逐行 Unicode `.lower().find()`，无多文件 `grep`，无代码符号级大纲。 | **已加速**：新增零外部依赖 Rust 引擎 `native/pagepilot-core`（469 KB LTO 二进制 + `--serve` 常驻管道），深度读取提速 **6.66×**、深度搜索 **9.82×**、5 万行符号大纲 **6.99×**。 |
| **F-03** | **P1 正确性** | `bridge/workspace_files.py:313-321` | **超过 4 KiB 的非 UTF-8 编码文件崩溃**：旧代码仅探测前 4,096 字节判定编码，若 GB18030/Big5/Shift-JIS 文件在前 4 KB 均为 ASCII、后文才出现中文，流式读取中途触发 `UnicodeDecodeError` 导致整文件报错不可读。 | **已修复**：扩大探测窗口至 64 KiB，并在流式解码异常时自动回退完整多编码识别（UTF-16/UTF-8-SIG/GB18030/Big5/Shift-JIS/CP1252），且已加入回归测试。 |
| **F-04** | **P1 性能** | `bridge/workspace_files.py:359-366` | **XLSX/XLSM 双重全量打开**：`units()` 对每个工作簿无条件同时打开 `data_only=False` 和 `data_only=True` 两份 `openpyxl` 实例，导致无公式表格也承担双倍 ZIP 解压与 XML 解析开销。 | **已优化**：改为懒加载 `cached` 工作簿，仅在遇到实际公式单元格 (`data_type == 'f'`) 时按需打开。 |
| **F-05** | **P1 正确性** | `bridge/workspace_files.py:167-189` | **物理目录分页跨页乱序**：旧代码先按操作系统原始 `scandir` 顺序截断 `limit` 条，再对当页排序，导致多页浏览时跨页文件名无全局序。 | **已修复**：Rust `scan_dir` 在安全预算内收集条目后执行全局确定性排序（目录优先 + 大小写不敏感字典序）再切片分页。 |
| **F-06** | **P1 并发/I/O** | `bridge/workspace_artifacts.py:256` | **SQLite 缺少 WAL 与同步优化**：未启用 `journal_mode=WAL` 与 `synchronous=NORMAL`，在 6 并发子 Agent 高频 `append` 与 `store_result` 时锁竞争严重、fsync 延迟高。 | **已修复**：连接建立即配置 `busy_timeout=10000`、`journal_mode=WAL`、`synchronous=NORMAL`。 |
| **F-07** | **P1 性能** | `chatbox/agent-context.js:268-271` | **检查点构建 O(K²) 序列化**：`Budget.pack()` 的 `frame()` 每添加一个状态字段都对 `{...record, [key]: value}` 做全量 `JSON.stringify` + `estimateTokens`。 | **已修复**：改为 O(K) 增量字段估算累加。 |
| **F-08** | **P1 架构/成本** | `chatbox/agent-context.js:64, 291-335` | **上下文规划上限锁死 131K 且缺少压缩前微裁剪**：对 200K–1M 长窗口模型过早触发摘要；到达阈值时直接整组驱逐并调用 LLM 摘要，未先对旧的只读工具大文本做局部存根化裁剪。 | **已升级**：上限提升至 262,144；参照 DSH `compaction-basic` 新增压缩前 `pruneStaleReads` 微裁剪（优先将旧读取转为 `R#` 存根），在 8K 窗口压测中将 LLM 摘要调用减少 **80%**（5 次 → 1 次）。 |
| **F-09** | **P1 健壮性** | `chatbox/agent-harness.js:18-23, 495`、`agent-tools.js:324`、`agent-jobs.js:41` | **多处隐式非空假设**：`fresh()` 未初始化 `jobs`/`outputs`/`batches`；`agent_insert` 后 `state.notes.find(...).inserted = true` 未判空；`agent-jobs.js` 中 `find(k).status` 在损坏/迁移检查点下可能抛出 `TypeError`。 | **已修复**：补齐 `fresh()` 完整初始字段并在所有相关路径增加防御性空值保护。 |
| **F-10** | **P2 能力/UX** | `chatbox/agent-harness.js`、`agent-panel.js`、`workspace_files.py` | **长程自主规划非结构化 + 过程视图扁平 + 缺少代码/通用格式支持**：计划仅是一段 1,800 字自由文本，缺少里程碑 DAG 状态机与结束前自检；`过程` 页仅为扁平 64 条工具日志；工作区拒绝 `.py/.ts/.rs/.c/.cs/.go/.sql/.toml/.eml/.ics/.srt/.sqlite` 等常见工程与办公格式。 | **已全面重构**：详见下文二、三、四节。 |

---

## 二、SOTA Agent Harness 架构升级（对标 DSH & Codex）

### 1. 可组合插件中间件管线（`chatbox/agent-pipeline.js`）
对标 **DeepSeek Harness (`dsh`)** 的 *Everything is a Plugin* 与 `tool-execution-pipeline` 设计，将遥测、追踪、计划同步与压缩观测从核心循环解耦：
- 提供确定性生命周期钩子：`beforeStep`、`afterStep`、`beforeTool`、`afterTool`、`onCompact`、`onPlanUpdate`。
- 内置 **`tracePlugin`** 自动构建分层 **Execution Trace Tree（`state.trace`）**，记录每步调用类型（`tool` / `subagent` / `write` / `plan` / `compact`）、目标摘要、毫秒级耗时、执行引擎（`rust` / `python` / `excel` / `word` / `vision` / `cache`）及结构化参数/结果预览。
- 严格遵循安全边界：中间件仅观测与记录，**永不绕过** Word 写入审批、文件版本校验与权限隔离。

### 2. 自主长程任务推理闭环（`agent_plan` + Verification Gate）
对标 **Codex** 的结构化计划与自主完成闭环：
- 新增本地工具 **`agent_plan`**（`action: set | update | verify`）：支持最多 40 个里程碑节点（`id`, `title`, `status: pending|in_progress|completed|verified|blocked`, `depends_on`, `acceptance`, `evidence`），内置 DAG 环检测（拒绝循环依赖），自动同步回写摘要至 `state.plan` 并在检查点中以高优先级注入 `planChecklist`（压缩或自动接续后不丢失规划）。
- 新增 **`agent-recovery.js` 自主校验门（Autonomous Verification Gate）**：当模型尝试结束多步任务、但结构化 `planItems` 中仍有 `pending` / `in_progress` 项时，在有界重试配额内自动拦截并提示主模型补齐或给出显式验证证据/受阻说明，防止长程任务“半途而废”。
- 扩展 **`agent_memory`**：支持 `key="plan"`（回查结构化里程碑及进度指标）与 `key="trace"`（回查近期调用耗时、失败类型与引擎统计）。

### 3. 上下文窗口工程升级（`chatbox/agent-context.js`）
- **保持 Prefix Cache 友好**：常规步骤严格维持历史与工具清单字节级不变，仅在达到预算阈值/高水位压力时触发裁剪与压缩。
- **两级压缩策略（Micro-Prune → Summarization）**：优先扫描旧的 `workspace_read/read_batch/search/grep/outline` 与 `pagepilot_context` 大载荷并替换为可回查 `R#` 存根（保留最近 1 轮完整工具交换与全部写入回执），仅当微裁剪后仍超预算才触发 LLM 摘要。
- **Token 构成分解**：实时输出 `meter.breakdown`（`system` / `tools` / `history` / `reserve`）供 UI 透明展示。

### 4. 核心运行时数据流

```mermaid
flowchart LR
  User["用户输入 / 边执行边补充"] --> Harness["agent-harness.js\n主循环 + 120步/96段自动接续"]
  Harness --> Context["agent-context.js\nO(K) 检查点 + 微裁剪 + 262K预算"]
  Harness --> Pipeline["agent-pipeline.js\n插件钩子 + DSH 执行树"]
  Harness --> Tools["agent-tools.js\nagent_plan / agent_tasks / agent_batch"]
  Tools --> WS["workspace_server.py\n4槽位常驻 --serve Worker 池"]
  WS --> Rust["pagepilot-core (Rust)\nNDJSON 常驻引擎 · 469KB"]
  WS --> Py["format_parsers.py / Office / PDFium\nEML / ICS / SQLite / DOCX / XLSX"]
  Tools --> Word["Named Pipe -> Word COM 主线程\n人工审批 + Flat OPC 备份"]
```

---

## 三、UI / UX 改进方案（对标 DSH Web UI & Codex）

继续坚持 PagePilot **零前端框架依赖（原生 Web Component + Shadow DOM + Popover API）**、纯 `textContent` 防 XSS、浅色/深色/高对比度/减少动效全适配以及 Word 窄侧栏（≤375px）与独立宽窗（≥740px）双布局原则：

1. **Codex 风格输入框实时活动条（`pagepilot-activity`）**
   - 在输入框顶部展示动态脉冲指示、当前动作与操作目标（如 `全文检索 · "invoice_id"` 或 `并行处理 · 3`）、实时 Token 与缓存命中率胶囊、阶段/子任务进度计数、计时器，以及底部 2px 实时进度细轨。
   - 增加一键 **`详情`**（直达长任务执行树）与 **`暂停`** 快捷按钮，无需在运行中反复点开弹窗。
2. **自主规划可视化里程碑卡片（`#pp-plan-card`）**
   - 在长任务概况区直观呈现 `agent_plan` 维护的阶段清单，区分 `✓` 已验证/完成、`◉` 进行中、`⚠` 受阻、`○` 待执行，并直接显示每个阶段附带的验证证据。
3. **DSH `ToolCallTree` 风格分层执行追踪树（`过程` 页）**
   - 按步骤（`第 N 步 · M 次操作`）竖线分组呈现每次工具调用、子任务委派、写入与上下文微裁剪。
   - 每行附带**毫秒/秒级耗时徽章**、**引擎标识胶囊**（`⚡ Rust`、`子任务`、`Word`、`Excel`、`视觉`、`缓存`）和状态标签；支持 **`全部` / `异常` / `写入` / `子任务`** 一键筛选芯片与关键词过滤；展开即可查看参数与结果摘要。
4. **多格式工作区视觉识别与引擎指示（`workspace-ui.js`）**
   - 为 **代码源码（靛紫 `</>`）**、**结构化配置（石板 `{}`）**、**SQLite 只读库（翡翠数据库图标）**、**邮件/日历（天蓝信封）**、**字幕文本（琥珀字幕）**、**SVG 矢量（紫色）** 提供专属图标、配色与元数据提示。
   - 页脚动态显示当前解析引擎状态：`⚡ Rust 加速 · 原文保留 · 按需读取`。

### 后续演进建议（v0.7.0 路线图）
- **Word 写入结构化 Diff 预览审批窗**：将 `src/Addin.cs` 中纯文本 `TextBox` 审批弹窗升级为 WPF/WebView 对比视图（高亮段落增删改位置、影响范围及一键回滚点）。
- **子 Agent 并发泳道视图**：在宽窗口模式下展示并行子任务的时间线泳道与单任务 token/延迟分布。
- **C# 侧原生正则与导航加速**：评估将 `SearchSnapshot.cs` 与 `NavigationEngine.cs` 的热路径 regex 集迁移至 Rust C-ABI DLL（`P/Invoke`）以进一步降低超长 Word 文档（>50 万字）分析延迟。

---

## 四、格式解读能力扩展

已在 `bridge/workspace_files.py`、`bridge/format_parsers.py`、`bridge/embedded_files.py`、`native/pagepilot-core/src/outline.rs` 与 `chatbox/workspace-main.cjs` 全链路同步支持：

| 类别 | 新增支持格式 | 解读与大纲能力 |
| --- | --- | --- |
| **编程语言源码** | `.py/.pyi/.pyw`, `.js/.mjs/.cjs/.jsx`, `.ts/.mts/.cts/.tsx`, `.rs`, `.c/.h/.cc/.cpp/.cxx/.hpp/.hh`, `.cs/.csx`, `.go`, `.java/.kt/.kts/.scala`, `.swift`, `.rb`, `.php`, `.lua`, `.r`, `.m/.mm`, `.dart`, `.zig`, `.sh/.bash/.zsh`, `.ps1/.psm1/.psd1`, `.bat/.cmd`, `.sql`, `.proto`, `.graphql/.gql`, `.vue/.svelte/.astro`, `.css/.scss/.sass/.less` | Rust 极速分页读取、全字/大小写检索、跨文件 `workspace_grep`、原生符号级 `workspace_outline`（提取类/结构体/接口/Trait/函数/SQL 表与视图及精确行号）。 |
| **工程配置与标记** | `.toml`, `.cfg`, `.conf`, `.properties`, `.jsonc`, `.json5`, `.xaml`, `.csproj/.fsproj/.vbproj/.sln/.props/.targets`, `.plist`, `.adoc/.asciidoc`, `.org`, `.bib`, `.diff/.patch`, `.dockerfile`, `.makefile/.mk/.cmake`, `.gradle`, `.hcl/.tf`, `.nix`；以及无扩展名文件 `Dockerfile`, `Makefile`, `README`, `LICENSE`, `CHANGELOG`, `CMakeLists.txt`, `Justfile` 等 | 章节/键/Target/Diff Hunk 结构化大纲 + 完整编码自适应读取。 |
| **邮件与网页归档** | `.eml`, `.mht`, `.mhtml` | Python `email` 标准库安全解析邮件头（From/To/Cc/Date/Subject）、纯文本/去脚本 HTML 正文及附件清单（不执行脚本、不自动释放危险附件）。 |
| **日程与联系人** | `.ics` (iCalendar), `.vcf` (vCard) | 解析 RFC 5545/vCard 折叠行，按事件/待办/联系人卡片分段读取。 |
| **字幕与转写** | `.srt`, `.vtt` | 解析带时间戳的字幕/会议转写条目并清理标签。 |
| **矢量图文本** | `.svg` | 禁用外部实体与脚本的安全 XML 解析，提取画布尺寸与 `<title>/<desc>/<text>` 标注文本。 |
| **关系数据库** | `.sqlite`, `.sqlite3`, `.db` | 严格只读不可变模式（`mode=ro&immutable=1` + `PRAGMA query_only=ON`，不产生 WAL/SHM 副作用），支持表/视图大纲、DDL Schema、列类型、行数统计与前 50 行样本抽检。 |

---

## 五、Rust 高性能引擎设计与实测基准

### 架构选型
选用 **零外部依赖纯 Rust `std`** 实现 `native/pagepilot-core`（Release Profile 开启 `opt-level = 3`、`lto = true`、`codegen-units = 1`、`strip = true`）：
- **零供应链风险**：无需联网拉取第三方 crate，离线可 100% 确定性复现构建，与 PagePilot 现有 `provenance.json` 审计理念完全一致。
- **体积小巧**：编译产物仅 **469 KB**。
- **常驻管道 + 透明回退**：`bridge/native_accel.py` 通过 NDJSON `--serve` 常驻管道通信，遇非 UTF-8 传统编码（如 GB18030）或未编译二进制环境自动回退纯 Python，业务零感知。
- **构建与打包集成**：已接入 `build.ps1` 与 `scripts/Package.py`（环境存在 `cargo` 时自动构建并打包进 `dist/native/`）。

### 实测性能对比（`python3 tests/rust_accel_and_formats.py`）

测试环境：Linux x86_64，Python 3.12.16，Rust 1.100.0（release LTO），样本包含 150 个 TypeScript 模块与 1 个 50,000 行 Python 文件：

| 基准场景 | 优化前 / 纯 Python | 优化后 / Rust + 常驻池 | 实测提速 |
| --- | ---: | ---: | ---: |
| 工作区工具 RPC（`list`，冷启动子进程 vs `--serve` 常驻） | 68.45 ms | **1.89 ms** | **36.31×** |
| 50,000 行代码文件深度搜索（`start=49600`） | 21.29 ms | **2.17 ms** | **9.82×** |
| 50,000 行代码文件符号大纲提取（`outline_text`） | 76.73 ms | **10.97 ms** | **6.99×** |
| 50,000 行代码文件深度分页读取（`start=49990`） | 23.71 ms | **3.56 ms** | **6.66×** |
| 150 个代码文件跨文件全文检索（`workspace_grep`） | 80.76 ms | **23.08 ms** | **3.50×** |

> 注：在 Windows 桌面端（Python 子进程冷启动通常为 180–350 ms），常驻只读 Worker 池 + Rust 常驻守护进程的端到端加速比将进一步放大至 **50×–150×**。
