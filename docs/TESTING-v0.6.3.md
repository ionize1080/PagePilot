# PagePilot 0.6.3 测试记录

## 范围

根据 0.6.2 的 A–E 现场报告和附件日志定位问题，用独立临时目录中的合成文档和受控的模型流复现。附件没有完整的 35 份原件。本机实际运行 Word 和 Excel 16.0、便携 Python、Rust、OCR 及 Electron。没有调用现场 Qwen 服务，也没有在原 Windows 10、旧 VC++、Word 2019 虚拟机或 Office 2010 上复跑。未将用户的文件或日志加入发布包。

## 回归结果

| 测试 | 通过的检查 |
|---|---|
| A · OCR | 8 次独立冷启动逐个检查进程加载的 ONNX 和 4 个包内 VC++ DLL 路径。240 张合成扫描页分 30 批处理，240 个编号和顺序全部正确。两轮耗时 54.63 秒、61.37 秒。另测 600 页混合 PDF、内嵌图片、3 帧 TIFF、空白和低质量页、复核标记、缓存、错误密码、授权隔离及重新上锁。 |
| B · 有序合并 | 自动批准下合并 12 份 DOCX，按序检查 12 个小节并在 Word 重开。3 轮均无额外弹窗。另测实际启用与取消批准、切换文档、过期授权、拒绝、源文件变化、禁止覆盖、保留图片与页眉。 |
| C · 连续写入 | 每轮 36 次插段，17 章、53 段，连续 3 轮重开核对。拒绝错误路径、冲突锚点、错误样式及段内换行。另测合并单元格、段落间距、图形、页眉线和人工批准。 |
| D · 原生图表 | 10 种图表分别创建、枚举、插入题注，保存 10 个内嵌 XLSX，检查图表 XML、PDF 和 Word 重开结果。连续两次 series_set 后复查数据、系列名和颜色，核对 Excel 原始单元格。额外验证轴上下限、标题、格线、图例、数据标签、堆积、饼图百分比、双轴、单点颜色、柱间距和标题字号。过期句柄及未开放属性按预期拒绝。 |
| E · 任务中途交互 | 7 个进度探针、目标替换、取消旧推理和工具调用保护通过模拟流测试。Electron 验证任务仍在运行时可见进度回复。2,401 步压力测试通过。未测线上服务端中断时间。 |
| Excel | 11 项实机回归。确认 PivotLayout 对应原生 ProfitPivot。源数据由 40 更新到 125，刷新、编辑再保存后，重开核对系列从 (40, 30) 变为 (125, 30)，纵轴上限从 150 变为 220，源文件 SHA-256 不变。 |
| 安全与恢复 | 24 种预检异常、16 种回执情形全部通过。未知写入状态仍走核对流程。文档更改检测、失败撤销、过期工作区版本、外链和非法属性均有负例。 |
| UI | 320、360、400、480、540、600 像素宽度，99+ 徽标、更多、Escape 和模型选择器均通过布局断言。旧配置升级与重开测试通过。 |
| 工作区 | 26 项回归通过，另测 2,505 个文件的分批枚举、DOCX/PPTX/XLSX/PDF 检索及索引复用、授权和版本检查、UTF-16、中文与英文整词、超长行、邻接上下文及随机范围对照。 |

合并现场进程记录中未找到与其他会话相同的自动批准开启事件，无法单凭附件确认当时的宿主状态。新版可通过 pagepilot_capabilities 的 environment.automaticApproval 核对，日志记录每次批准的模式。手动模式不会被跨文档继承。部分本机 Word 图表操作需要等待 Excel 组件，个别调用约一分钟。10 张图表连续完成，尚未消除所有 Office 等待时间。

## 检索测量

使用 tests/search_indexes.py，单机计时包含本地管道通信。下表为最终索引的一次运行。实际耗时会随查询词分布、机器、文件类型与后台任务变化，不能外推到任意规模。

- 内置 39 条操作指南和 153 个工具签名。合并文本 41,713 字节，独立二进制索引 95,050 字节。新进程至返回第一页 22.61 毫秒。
- 压测额外生成 50,000 条示例，未打入发布包。原文 11,518,233 字节，索引 17,925,039 字节。构建耗时 791 毫秒。新进程查高频词并返回首屏 77.89 毫秒。
- 6,549,054 字节的混合中英文工作区文本，首次建索引并检索 37.91 毫秒。

| 操作 | 样本数 | P50 毫秒 | P95 毫秒 | 最大毫秒 |
|---|---:|---:|---:|---:|
| 独立低频词 | 150 | 0.204 | 0.252 | 0.288 |
| 重复查询 | 150 | 0.171 | 0.219 | 0.282 |
| 高频词翻页 | 120 | 0.180 | 0.266 | 6.377 |
| 工作区重复 grep | 80 | 0.245 | 0.352 | 0.408 |

同义的短插段提示由客户端估算，英文为 22 个 token，中文为 35 个。仅是单样本估算。指南采用中英关键词与简洁英文正文，按需返回少量条目。不同模型和文本的实际用量会有差异。

## 复测入口

在仓库根目录准备完整 dist 后，使用本地测试配置运行。Word 和 Excel 用例需要桌面 Office，WordCorrections、ApprovalRegression 和 ObjectRegression 需要先编译对应测试项目。不要将测试输出与日常 Office 文档混用。

```powershell
cargo test --locked --offline --manifest-path native/pagepilot-core/Cargo.toml
python scripts/Build-Guide.py
python tests/search_indexes.py
node tests/agent-guide.cjs
node tests/agent-dialogue.cjs
node tests/agent-harness.cjs --endurance
dist/Python/python.exe tests/compose_receipt.py
dist/Python/python.exe tests/docx_merge_regression.py
dist/Python/python.exe tests/pdf_ocr_regression.py dist --cold --soak
dist/Python/python.exe tests/workspace_regression.py
dist/Python/python.exe tests/workspace_excel_regression.py
WordCorrections.exe --compose --batch
WordCorrections.exe --compose --charts
ApprovalRegression.exe
ObjectRegression.exe dist/PagePilot.dll
dist/Browser/electron.exe tests/desktop-upgrade.cjs
```

发布验证使用 tests/verify_release.py 比对两份 ZIP、源码、运行清单、索引重建结果、OCR 依赖以及渲染器补丁和语法。
