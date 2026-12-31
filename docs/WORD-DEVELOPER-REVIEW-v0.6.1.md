# Word 开发文档与社区问题核对

本轮核对 Windows 桌面版 Word 的 COM 对象模型、DOCX 数据结构和 PagePilot 的调用路径。文末列出直接相关的 5 篇开发指南及 70 个对象模型条目。社区评论提供复现场景，产品行为以微软接口说明、本地源码和测试为准。没有把帖子数量当作用户发生率。

## 具体结论

| 场景 | 原因和处理 | 对应测试 |
| --- | --- | --- |
| 删除页眉文字仍有横线 | 段落标记可能保留样式边框。只改目标段落的指定边。用该范围的 ShapeRange 查浮动对象。逐节逐类型追踪 LinkToPrevious，禁止把一次修改静默扩大到另一组。见 [微软中文讨论](https://learn.microsoft.com/zh-cn/answers/questions/5139327/word) 和 [支持说明](https://support.microsoft.com/en-us/word/remove-a-line-in-word)。 | header_lines.py、WordCorrections.cs |
| “帮我检查选中的这段” | 光标处读取 Selection.Text 可能带出相邻字符。普通选区只读副本且排除隐藏内容和域代码。页眉、脚注和文本框的偏移不能当作正文位置。见 [word-mcp-live 30](https://github.com/ykarapazar/word-mcp-live/issues/30)。 | ObjectRegression.cs、word_corrections.py |
| 表格有纵向合并 | 按行遍历可能失败。枚举物理单元格，暴露排除结束标记的起止位置，不强制拆分。见 [Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/4905561/unmerge-all-cells-in-all-tables-in-a-document) 和 [Office-Word-MCP-Server 78](https://github.com/GongRzhe/Office-Word-MCP-Server/issues/78)。 | ObjectRegression.cs |
| 文字明明存在却替换不到 | 字词可能跨多个格式片段。关闭的 DOCX 在普通段落中跨片段定位，新文本继承首个命中片段的格式。周边文本、样式和其他压缩包部件保留。见 [word-mcp-live 17](https://github.com/ykarapazar/word-mcp-live/issues/17)、[原始讨论 23](https://github.com/GongRzhe/Office-Word-MCP-Server/issues/23)、[80](https://github.com/GongRzhe/Office-Word-MCP-Server/issues/80) 和 [Open XML 文档结构](https://learn.microsoft.com/en-us/office/open-xml/word/how-to-accept-all-revisions-in-a-word-processing-document)。 | docx_literals.py、word_corrections.py |
| 修订中重复替换或循环 | 文件工具只搜索原始匹配，每处各写一组删除和插入标记，不再搜索新结果。打开文档的原生全部替换在跟踪修订时提前拒绝，保持用户设置。见 [文件替换 16](https://github.com/ykarapazar/word-mcp-live/issues/16)、[实时替换 7 及回帖](https://github.com/ykarapazar/word-mcp-live/issues/7) 和 [修订工作流讨论](https://www.reddit.com/r/mcp/comments/1rkn1kd)。 | docx_literals.py、WordCorrections.cs |
| 定位段落和多处校对 | 一次校验整批原文，旧版本与重复目标在审批前拒绝。Word 原生查找的长字符串可改用受限的正文段落工具。见 [按序号编辑 83](https://github.com/GongRzhe/Office-Word-MCP-Server/issues/83)、[批处理 85](https://github.com/GongRzhe/Office-Word-MCP-Server/issues/85) 和 [Stack Overflow 的长文本案例](https://stackoverflow.com/questions/78594508/excel-vba-to-find-replace-text-in-word-document-255-character-limit)。 | word_corrections.py、agent-word-recovery.cjs |
| 同名文档、空参数 | 随包分支已对绝对路径精确匹配，仍需检查活动文档身份和窗口。只把可选且默认值为 null 的空参数视作省略。见 [路径匹配及跟帖](https://github.com/ykarapazar/word-mcp-live/issues/27) 和 [可选参数 26](https://github.com/ykarapazar/word-mcp-live/issues/26)。 | capabilities.py、word_corrections.py |
| 普通文件读取受到外部组件影响 | 媒体程序来自便携包，只有视频解析时才启动。旧版 Office 和 WPS 兼容容器单独验证。参考 [MarkItDown 21](https://github.com/microsoft/markitdown/issues/21) 和 [23](https://github.com/microsoft/markitdown/issues/23)。 | video_regression.py、office_formats.py |

## 版本边界

- 以应用主版本、文档 CompatibilityMode 和具体对象支持的属性共同判断。14、15、16 是对象模型版本，无法仅凭 16.0 判断零售年份或订阅渠道。保留旧模式，不主动转换文档。参见 [Office 版本对应](https://learn.microsoft.com/en-us/office/ltsc/2024/overview)。
- 主版本 14 只提供旧式批注。复选框要求应用及文档模式均至少为 14。重复节和本实现的控件颜色、外观要求双方至少为 15。现代批注中单个回复的 Done 标志可能没有可见效果，需核对顶层线程。详见 [内容控件说明](https://learn.microsoft.com/en-us/office/client-developer/word/content-controls-in-word)和 [Comment.Done](https://learn.microsoft.com/en-us/office/vba/api/word.comment.done)。
- Word 2010 缺少部分窗口句柄接口，保留当前进程的窗口匹配路径。无法唯一定位时拒绝操作。部署按 Office 注册表视图区分位数。便携辅助进程要求 Windows x64。
- 实际 Word 16 x64 运行与旧版主机模拟的范围见[测试报告](TESTING-v0.6.1.md)。不能用兼容模式代替旧版实机验收。

## 微软开发指南

- [使用选区](https://learn.microsoft.com/en-us/office/vba/word/concepts/working-with-word/working-with-the-selection-object)
- [使用范围](https://learn.microsoft.com/en-us/office/vba/word/concepts/working-with-word/working-with-range-objects)
- [查找和替换文字及格式](https://learn.microsoft.com/en-us/office/vba/word/concepts/customizing-word/finding-and-replacing-text-or-formatting)
- [使用自定义撤销记录](https://learn.microsoft.com/en-us/office/vba/word/concepts/working-with-word/working-with-the-undorecord-object)
- [使用内容控件](https://learn.microsoft.com/en-us/office/vba/word/concepts/working-with-word/working-with-content-controls)

## 本轮核对的对象模型条目

### 选区与坐标

[Selection.Range](https://learn.microsoft.com/en-us/office/vba/api/word.selection.range) · [Selection.Type](https://learn.microsoft.com/en-us/office/vba/api/word.selection.type) · [WdSelectionType](https://learn.microsoft.com/en-us/office/vba/api/word.wdselectiontype) · [Selection.Text](https://learn.microsoft.com/en-us/office/vba/api/word.selection.text) · [Range.Text](https://learn.microsoft.com/en-us/office/vba/api/word.range.text) · [Range.Start](https://learn.microsoft.com/en-us/office/vba/api/word.range.start) · [Range.End](https://learn.microsoft.com/en-us/office/vba/api/word.range.end) · [Range.Duplicate](https://learn.microsoft.com/en-us/office/vba/api/word.range.duplicate) · [Range.StoryType](https://learn.microsoft.com/en-us/office/vba/api/word.range.storytype) · [Range.NextStoryRange](https://learn.microsoft.com/en-us/office/vba/api/word.range.nextstoryrange) · [Document.StoryRanges](https://learn.microsoft.com/en-us/office/vba/api/word.document.storyranges) · [Range.Information](https://learn.microsoft.com/en-us/office/vba/api/word.range.information) · [Range.Cells](https://learn.microsoft.com/en-us/office/vba/api/word.range.cells) · [Cell.Range](https://learn.microsoft.com/en-us/office/vba/api/word.cell.range)

### 查找与定位

[Range.Find](https://learn.microsoft.com/en-us/office/vba/api/word.range.find) · [Find.Execute](https://learn.microsoft.com/en-us/office/vba/api/word.find.execute) · [Find.ClearFormatting](https://learn.microsoft.com/en-us/office/vba/api/word.find.clearformatting) · [Find.Wrap](https://learn.microsoft.com/en-us/office/vba/api/word.find.wrap) · [Range.Collapse](https://learn.microsoft.com/en-us/office/vba/api/word.range.collapse) · [Range.SetRange](https://learn.microsoft.com/en-us/office/vba/api/word.range.setrange)

### 修订、撤销与文档快照

[Document.TrackRevisions](https://learn.microsoft.com/en-us/office/vba/api/word.document.trackrevisions) · [Range.Revisions](https://learn.microsoft.com/en-us/office/vba/api/word.range.revisions) · [Revision.Type](https://learn.microsoft.com/en-us/office/vba/api/word.revision.type) · [Application.UndoRecord](https://learn.microsoft.com/en-us/office/vba/api/word.application.undorecord) · [UndoRecord.StartCustomRecord](https://learn.microsoft.com/en-us/office/vba/api/word.undorecord.startcustomrecord) · [UndoRecord.EndCustomRecord](https://learn.microsoft.com/en-us/office/vba/api/word.undorecord.endcustomrecord) · [UndoRecord.IsRecordingCustomRecord](https://learn.microsoft.com/en-us/office/vba/api/word.undorecord.isrecordingcustomrecord) · [Document.Undo](https://learn.microsoft.com/en-us/office/vba/api/word.document.undo) · [Document.WordOpenXML](https://learn.microsoft.com/en-us/office/vba/api/word.document.wordopenxml) · [Range.WordOpenXML](https://learn.microsoft.com/en-us/office/vba/api/word.range.wordopenxml)

### 页眉页脚、分节和边框

[HeaderFooter.Exists](https://learn.microsoft.com/en-us/office/vba/api/word.headerfooter.exists) · [HeaderFooter.LinkToPrevious](https://learn.microsoft.com/en-us/office/vba/api/word.headerfooter.linktoprevious) · [HeaderFooter.Range](https://learn.microsoft.com/en-us/office/vba/api/word.headerfooter.range) · [HeaderFooter.Shapes](https://learn.microsoft.com/en-us/office/vba/api/word.headerfooter.shapes) · [WdHeaderFooterIndex](https://learn.microsoft.com/en-us/office/vba/api/word.wdheaderfooterindex) · [PageSetup.DifferentFirstPageHeaderFooter](https://learn.microsoft.com/en-us/office/vba/api/word.pagesetup.differentfirstpageheaderfooter) · [PageSetup.OddAndEvenPagesHeaderFooter](https://learn.microsoft.com/en-us/office/vba/api/word.pagesetup.oddandevenpagesheaderfooter) · [Paragraph.Borders](https://learn.microsoft.com/en-us/office/vba/api/word.paragraph.borders) · [Borders.Item](https://learn.microsoft.com/en-us/office/vba/api/word.borders.item) · [WdBorderType](https://learn.microsoft.com/en-us/office/vba/api/word.wdbordertype) · [Border.LineStyle](https://learn.microsoft.com/en-us/office/vba/api/word.border.linestyle) · [Paragraph.Style](https://learn.microsoft.com/en-us/office/vba/api/word.paragraph.style) · [Style.AutomaticallyUpdate](https://learn.microsoft.com/en-us/office/vba/api/word.style.automaticallyupdate) · [Range.ShapeRange](https://learn.microsoft.com/en-us/office/vba/api/word.range.shaperange)

### 对象与保护

[Document.ProtectionType](https://learn.microsoft.com/en-us/office/vba/api/word.document.protectiontype) · [Range.ParentContentControl](https://learn.microsoft.com/en-us/office/vba/api/word.range.parentcontentcontrol) · [Range.Fields](https://learn.microsoft.com/en-us/office/vba/api/word.range.fields) · [Field.Result](https://learn.microsoft.com/en-us/office/vba/api/word.field.result) · [Field.Code](https://learn.microsoft.com/en-us/office/vba/api/word.field.code)

### 兼容模式、控件和批注

[WdCompatibilityMode](https://learn.microsoft.com/en-us/office/vba/api/word.wdcompatibilitymode) · [Document.CompatibilityMode](https://learn.microsoft.com/en-us/office/vba/api/word.document.compatibilitymode) · [Application.Version](https://learn.microsoft.com/en-us/office/vba/api/word.application.version) · [ContentControl.Type](https://learn.microsoft.com/en-us/office/vba/api/word.contentcontrol.type) · [WdContentControlType](https://learn.microsoft.com/en-us/office/vba/api/word.wdcontentcontroltype) · [ContentControl.Appearance](https://learn.microsoft.com/en-us/office/vba/api/word.contentcontrol.appearance) · [ContentControl.Color](https://learn.microsoft.com/en-us/office/vba/api/word.contentcontrol.color) · [Comment.Replies](https://learn.microsoft.com/en-us/office/vba/api/word.comment.replies) · [Comment.Done](https://learn.microsoft.com/en-us/office/vba/api/word.comment.done)

### 范围归属、选区和文字读取方式

[Range.InStory](https://learn.microsoft.com/en-us/office/vba/api/word.range.instory) · [Range.InRange](https://learn.microsoft.com/en-us/office/vba/api/word.range.inrange) · [WdStoryType](https://learn.microsoft.com/en-us/office/vba/api/word.wdstorytype) · [WdInformation](https://learn.microsoft.com/en-us/office/vba/api/word.wdinformation) · [Application.Selection](https://learn.microsoft.com/en-us/office/vba/api/word.application.selection) · [Window.Selection](https://learn.microsoft.com/en-us/office/vba/api/word.window.selection) · [Selection.Start](https://learn.microsoft.com/en-us/office/vba/api/word.selection.start) · [Selection.End](https://learn.microsoft.com/en-us/office/vba/api/word.selection.end) · [Selection.StoryType](https://learn.microsoft.com/en-us/office/vba/api/word.selection.storytype) · [Range.TextRetrievalMode](https://learn.microsoft.com/en-us/office/vba/api/word.range.textretrievalmode) · [TextRetrievalMode.IncludeFieldCodes](https://learn.microsoft.com/en-us/office/vba/api/word.textretrievalmode.includefieldcodes) · [TextRetrievalMode.IncludeHiddenText](https://learn.microsoft.com/en-us/office/vba/api/word.textretrievalmode.includehiddentext)
