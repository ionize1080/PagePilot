# PagePilot 0.6.2 验证记录

## 从现场记录到回归用例

对照两轮九项任务的日志、任务状态和保存后审计，按故障类型另造合成文档。原始记录和用户文件没有放进发布包，也没有发给实测模型。现场九项任务并未在原设备、原模型和原文件上重跑。以下报告给出复现边界。

- 合并表枚举报错涉及 COM 集合转成 IEnumerable。原有代码已经使用 Range.Cells。新实现按索引读取物理单元格，按边框枚举值取边，不依赖集合枚举器。
- 旧记录中，MCP 返回后仍可能缺少明确的写入确认。旧日志不足以判定那次写入是否落盘。现在先预检，按请求编号查询丢失的回执，验证文档、窗口和写后指纹。证据不足时保留只读检查。应用内修改与另行保存分开报告。
- 一项受阻任务在 22 步里查询工具目录 40 次。创建缺少文件授权的测试，验证路径不会被当成文件编号发给工具。若持续无进展，四步暂停。独立有效工作可以继续。
- 已见连续 8,192 输出上限。空响应改为先做小步骤，再输出可核对的进度。正文有进展时继续，重复尾部和多次空响应会停止。等待阶段每 20 秒记一条不含正文的诊断信息。无法仅凭原记录判定最后一个长请求是服务端截断、网络中断还是用户主动停止。

## 自动化与实机结果

| 路径 | 本次结果 |
| --- | --- |
| Word 16 x64，模式 14，真实 MCP | 从空白文档按顺序插段，前插、后插和末尾追加。非法表格参数在写入前拒绝，随后建表、排版、导出 PDF、保存 DOCX、解包和重开通过。中英文双字体、首行缩进两字符和首页不同均核对 XML。 |
| 复杂表格 | 50 行 5 列，横向、纵向各一组合并，248 个物理单元格。验证 50 个禁止断行标记、2 个重复表头、斜线、三线宽度、AVERAGE 域和末行内容。 |
| 图表和图形 | 折线图内嵌工作簿数据回读。图表导出时间变化不会过期，真实单元格修改会令旧句柄失效。四组兼容模式验证分支汇合、5 条连接、移动节点、三级 SmartArt 改名、渐变色标、曲线、样式回读、画布与正文形状的对齐、分布、组合和取消组合。另用真实 MCP 保存中文样例并由 Word 重开。 |
| 审批和恢复 | 保留页眉其他边框、分节、页码、表格和线形。中途故障的撤销与内容核对通过。模拟 16 种回执情况，写入没有重发。超时、拒绝、撤回和会话切换分开验证。 |
| 真实 Qwen3.8‑Flash | 通过空白起草、编辑冲突后改正 4 个数值、移除指定页眉线、结算、关键路径、多来源对账。空白起草一次请求参数有误后自行纠正，9 步完成，测试宿主另行保存并重开。6 个通过的运行中，模型选择弹窗合计 0 次。Word 写入审批和文件授权独立计数。 |
| 运行时 | Node 离线 21 组。2,401 步合成压力测试、20 次自动接续，验证历史配对及上下文边界。真实长任务的时间和费用仍受模型、服务商和材料影响。Rust 3 项，.NET 核心 17 项、搜索快照 87 项，部署回归 x86 与 x64 各 144 项。 |
| 客户端 | Electron 检查配置沿用、工作区切换、键鼠对话、窄面板和缓存统计。管理器静默状态、诊断和错误退出码通过。 |

离线入口包括 `tests/agent-field-regression.cjs`、`tests/agent-word-recovery.cjs`、`tests/compose_receipt.py`、`tests/capabilities.py`。真实 Word 使用 `WordCorrections.exe --compose`，追加 `--merged` 或 `--draw` 分别测合并表及绘图。用 `ObjectRegression.exe dist\PagePilot.dll --graphics` 运行兼容模式图形测试。真实模型的 `--qwen-live` 入口需要可用的测试配置并消耗用量。发行包不含测试配置。

## 版本与接口查证

本机运行 Word 16 x64 和 Excel 16。Word 请求兼容模式 12、14、15、65535，65535 表示当前最新版。另做 9 组版本与状态模拟，包含 Word 14、15、16。没有在 Word 2010、2013 单独安装环境或 32 位 Office 上完成实机认证。旧式二进制文档可能拒绝创建，不会自动转换格式。图表使用新版 AddChart2 和旧版 AddChart 分支。SmartArt 根据本机内置布局 ID 匹配，布局缺失时拒绝。旧版特效、非相邻层级和复杂交叉连线需要个别核查。

- 合并表依据 [Borders.Item](https://learn.microsoft.com/en-us/office/vba/api/word.borders.item)、[Rows.HeadingFormat](https://learn.microsoft.com/en-us/office/vba/api/word.rows.headingformat) 和 [Cell.Formula](https://learn.microsoft.com/en-us/office/vba/api/word.cell.formula)。公式域存在不等于业务数字正确。
- 图表依据 [InlineShapes.AddChart2](https://learn.microsoft.com/en-us/office/vba/api/word.inlineshapes.addchart2) 与 [ChartData.Workbook](https://learn.microsoft.com/en-us/office/vba/api/word.chartdata.workbook)。仅操作新建图表的内部工作簿。导出参考 [ExportAsFixedFormat](https://learn.microsoft.com/en-us/office/vba/api/word.document.exportasfixedformat)。
- 对照 [CanvasShapes.AddConnector](https://learn.microsoft.com/en-us/office/vba/api/word.canvasshapes.addconnector)、[DrawingML 起点引用](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.office2010.word.drawingshape.nonvisualconnectorproperties.startconnection?view=openxml-3.0.1) 与 [Range.InsertXML](https://learn.microsoft.com/en-us/office/vba/api/word.range.insertxml)。在本机，仅画箭头不能可靠建立连接。程序在内存中构建限定的图形结构并绑定端点，仅插入在折叠范围。没有接收外部 XML 的参数。
- SmartArt 参考 [Word 布局集合](https://learn.microsoft.com/en-us/office/vba/api/word.application.smartartlayouts)、[节点位置](https://learn.microsoft.com/en-us/office/vba/api/office.msosmartartnodeposition)、[AllNodes](https://learn.microsoft.com/en-us/office/vba/api/office.smartart.allnodes)。社区的[多文本框案例](https://stackoverflow.com/questions/33982457/smartart-hierarchy-nodes-can-only-fill-in-one-textframe-of-each-node)和[层次读取问题](https://stackoverflow.com/questions/77883791/get-texts-of-organogram-smartart-in-vba)用于构造测试。跨应用经验需要在 Word 验证，本版仅开放已列出的常用布局和主节点文字。
- 样式及排列参考 [渐变色标](https://learn.microsoft.com/en-us/office/vba/api/word.fillformat.gradientstops)、[线条属性](https://learn.microsoft.com/en-us/office/vba/api/word.lineformat)、[分布](https://learn.microsoft.com/en-us/office/vba/api/word.shaperange.distribute)和[组合](https://learn.microsoft.com/en-us/office/vba/api/word.shaperange.group)。本机部分画布无法直接执行 Distribute，按实际坐标和宽高计算间隙并回读。正文浮动形状组合要求交互式窗口。不同对象可能拒绝部分样式。本版没有开放任意 COM 调用。


## 本地 OCR、长 PDF 和 Word 段落排版

- 实机扫描测试使用本地年鉴，原件及转写稿不进仓库。308 页无文字层，约 388 秒。302 页有文字，6 页为空白或微量噪点。抽查 4 页中的 163 个数字和 3 个中间空位，均与放大原图一致。发现中文页眉错字、装饰符误读。另用测试脚本制成图文对照稿，Word 16.0 保存重开和导出均为 308 页。逐页归一化空白后，Word、TXT 和导出 PDF 与识别文字一致。对照稿排版是本次测试用的专门流程，不能推断任意复杂表格可自动还原。
- `tests/pdf_ocr_regression.py <便携包根目录> --soak` 由便携 Python 运行。600 页中 12 页扫描，能从第 597 页开始检查。合成 240 页走常驻 MCP 工作进程，30 次分段，54.27 秒，240 个编号及页序核对通过，未触发复核。覆盖纯文字层、缓存、PNG、多帧 TIFF、DOCX、XLSX、PPTX、PPSX、两种 OOXML 扩展名别名和三个 ODF 媒体包。AES-256 PDF 测试依赖 qpdf，验证取消、错误密码、正确打开、工作区和版本隔离、重新锁定。样本口令随机生成，未写入工作区。
- `tests/agent-ocr-regression.cjs` 覆盖局部复核、扩大范围、失效版本、无视觉、失败回退及离线。Qwen 3.8 Flash 只使用合成样本，首轮文本判断后取细节图和更宽图，最终识别出单词中误读的零，保留编号和金额。
- 便携 OCR 组件（含 CPU 推理库、模型和许可文件）共 40,215,527 字节。独立按发行压缩级别测得 26,140,741 字节，约 24.93 MiB。此为新增组件体积。Rust 单元测试和 Clippy 通过。
- `WordCorrections.exe --compose` 实测 Word 16.0 兼容模式 14。检查首行、悬挂、左右缩进、段前后行数/磅值/自动、最小/固定/倍数行距、字距、网格和分页。覆盖相对单位改物理长度、反向改回、错误单位和未知字段写入前拒绝。解包核实 XML，并重开读回继承的对齐和有效缩进。兼容模式不能替代 Word 2010 真机。实测中个别图表创建后的 Word/Excel 调用等待约 60 秒，后续成功，耗时仍有波动。
- 使用当前工具 schema 和合成段落指令单独测试 Qwen 3.8 Flash 的参数生成。8 题中 7 题首轮符合要求，1 题返回了未知的悬挂缩进字段。实机用例确认写前拒绝，单独回放该轮及错误提示后生成了正确的左缩进、悬挂、正常字距和双倍行距。此结果与真实 Word 保存回读是两项独立测试。
