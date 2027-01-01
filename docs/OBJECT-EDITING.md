# 实时对象编辑协议

Word MCP 现有 141 个工具，含 120 个上游工具。先调用 `pagepilot_capabilities`，再调用 `pagepilot_objects(document, kind="schema")` 读取本机属性白名单和能力边界。

## 起草和排版

- `word_live_insert_paragraphs` 支持一次插入 1 至 256 个段落，定位给出 `target_text` 或从 0 开始的 `target_paragraph_index`。空白文档使用索引 0。段落数组按原顺序插入。表格内部请改用单元格工具。
- `word_live_add_table` 支持二维数据。用 `word_live_format_table` 设定粗体、底纹、对齐或列宽。表序号从 1 开始，-1 表示最后一个表。非规则网格可能禁止按整列指定宽度。按物理单元格的起始行列定位合并单元格。
- `pagepilot_table_layout` 的参数包括 `table_index`、`three_line`、`header_rows`、`repeat_header`、`keep_rows` 和 `diagonal=[1,1]`。三线表会替换原网格边框。`formulas=[{"row":5,"col":2,"formula":"=AVERAGE(ABOVE)"}]` 在空单元格中插入 Word 公式域。支持 SUM、AVERAGE、MIN、MAX、COUNT，范围可用 ABOVE、LEFT 或 A1:B3 一类的区域。应单独校验运算结果。
- `pagepilot_text_layout` 使用从 1 开始的正文段落序号 `start`、`end`。一次处理连续 1–500 段，不跨表格。位置来自 `pagepilot_context`。只指定需要改动的参数，保留其他格式。分节首页选项 `different_first_page` 限一个节。
- `pagepilot_export_pdf` 在数据目录的 `exports` 下生成新 PDF，返回路径，保留源文档的未保存状态。需要单独保存 Word 时请明确要求。
- 以上三个 PagePilot 工具需要 `document`。这六项操作在请求丢失回执时仅查询原请求编号、文档、窗口和写后版本相符的结果。无法证实时保留写入锁和只读检查。

## 原生图表与流程图

在 `pagepilot_object_create` 中传入当前文档、插入点和 `kind`。图表使用 `chart`，例如下列 `parameters`。可用 column、line、bar、pie、stacked_column、stacked_bar、doughnut、scatter、area 和 combo。散点图的 categories 必须为数字，饼图用单系列，组合图的最后一组是次轴折线。最多 256 个分类和 8 个系列。每个系列的数值数量要与分类数量一致。符合条件时使用 Rust 生成图表和内嵌工作簿，兼容路径需要本机 Excel。图表现有数据、其他工作簿及外链不会被该创建操作写入。

```json
{"type":"line","title":"数量","categories":["一月","二月"],"series":[{"name":"样本","values":[13,17]}]}
```

多个系列同改可用 [批量 series_set](RELEASE-v0.6.4.md)，把共享分类和所有变更放进一个请求。详细属性和示例见[图表接口](RELEASE-v0.6.3.md)。完整扩展属性用 `pagepilot_objects(kind="chart_schema")` 单独查询。

## Word 绘图

先查 `pagepilot_objects(kind="schema")` 的 `drawing`。用 `pagepilot_object_create` 传入 `document`、`scope`、`kind` 和 `parameters`。插图限定在正文，`scope.start` 和 `scope.end` 给出同一位置。流程图和矢量图需要段落起点，生成独立画布段落。不要把页面像素当成 Word 字符位置。

| kind | parameters | 范围 |
| --- | --- | --- |
| smartart | `layout` 和 `nodes` | process、vertical、cycle、list、pyramid 用 2 至 12 个短标签。hierarchy、organization 用前序数组，单根、最多 24 个节点、5 层。当前安装中必须有该布局。 |
| flowchart | `nodes` 短标签数组，或 `mermaid` 字符串 | 使用 TD、TB 或 LR，相邻层级间可分支或汇合。最多 24 节点，每层最多 4 个，须能排入本页。可传 `node_style`、`edge_style`。不执行脚本，不支持环、跨层跳线或完整 Mermaid。 |
| vector | `width`、`height` 和 `items` | 画布左上角为原点，以磅为单位。最多 80 个对象，尺寸受当前页边距和栏宽限制。支持矩形、椭圆、箭头、星形、标注、文本、流程符号和自定义路径。预设名称见 schema。 |

### 参数示例

SmartArt 的层级与显示语言无关。用 `pagepilot_objects(kind="smartart")` 获取节点编号、层级和文本。修改用 `operation="smartart_text"`，参数含 `index`、`old` 和 `text`。

```json
{"layout":"hierarchy","nodes":["项目负责人",{"text":"设计","level":2},{"text":"图形","level":3},{"text":"审核","level":2}]}
```

流程图的连接点和端点写在原生画布里。分支标签是独立文本框，移动节点后可手动调整位置。

```json
{"mermaid":"flowchart TD; A(开始) --> B{合格}; B -->|是| C[签发]; B -->|否| D[退回]; C --> E(记录); D --> E"}
```

矢量路径的首项是起点，后续两项坐标表示直线端点，六项坐标表示三次贝塞尔曲线的两个控制点和终点。可用 `closed` 闭合路径。直线或箭头传 `x,y,x2,y2`。形状传 `x,y,width,height`。

```json
{"width":340,"height":98,"items":[
 {"type":"roundRect","x":6,"y":5,"width":126,"height":38,"text":"校对","style":{"fill":{"kind":"linear","angle":25,"stops":[{"at":0,"color":"F5FCFF"},{"at":0.6,"color":"C9E6FF"},{"at":1,"color":"9CCDED"}]},"stroke":"305E83","bold":true,"east_asia":"微软雅黑"}},
 {"type":"arrow","x":146,"y":24,"x2":194,"y2":24,"style":{"stroke":"375877","weight":1.5}},
 {"type":"ellipse","x":208,"y":5,"width":126,"height":38,"text":"签发","style":{"fill":"D4F5EB","stroke":"188478"}},
 {"type":"path","points":[[8,78],[85,49,242,96,328,64]],"style":{"stroke":"156C63","weight":2,"dash":"dash"}}
]}
```

### 检查、样式与组合

- `pagepilot_objects(kind="shape")` 返回画布子项、索引和连线端点。设 `scope.style_index=0` 读取形状样式，设为 1 以上的子项编号获取画布内的细节。读取包含不可用字段。文本框段落布局、填充和线条受对象类型影响。
- `pagepilot_object_edit` 使用当前句柄。每次写入后重新枚举。用 `vector_style` 修改现有形状，传 `{"index":1,"style":{"fill":"EAF2FC","opacity":0.85,"weight":1.5,"dash":"dash","bold":true}}`。只改指定字段，作用于外层形状时省略 index。支持线性与中心渐变、2 至 10 个色标、不透明度、线宽、虚线、复线、双端箭头、字体字号、字距、水平与垂直对齐、内边距、旋转、阴影、发光与柔化边缘。颜色以 RRGGBB 输入，透明填充或隐藏线条用 none。
- `align` 的 mode 为 left、center、right、top、middle、bottom。`distribute` 为 horizontal 或 vertical，按外缘间距均分，至少三个对象且空间充足。画布内传 `indices` 数组，例如 `{"indices":[1,2,3],"mode":"middle"}`。正文浮动形状用当前句柄和其他句柄的 `handles` 数组，需使用相同的定位基准。
- `group` 按相同方式选取至少两个对象。`ungroup` 用组句柄，或在画布上指定组的 index。正文浮动组合依赖可交互的 Word 窗口。不要混选不同容器、行内图或已有链接端点。
- 所有图形入口共享审批、备份和撤销。以 Word 当前安装及文档格式为准，无法保证全部 Office 特效可用。不会将旧文档自动升版或用位图替代失败的图形。参考[测试范围与接口依据](TESTING-v0.6.2.md)。

## 范围与对象

`document` 必须精确对应当前活动文档的完整路径。未保存文档使用上下文返回的名称，不猜测同名文件。`scope` 支持：

- `area=main`：正文。
- `area=header/footer, section=1, type=1`：节及页眉页脚；type 为 1 主要、2 首页、3 偶数页。
- `area=story, type, chain`：`kind=stories` 返回的文本区域和链索引，覆盖脚注、尾注、批注等 Word story。
- `area=shape, index`：正文浮动形状的文本范围。
- `area=page, index`：当前排版的页面范围；分页随编辑变化，页面设置属于节。
- `start/end`：所选 story 内的 Word 字符偏移；需要插入时 start=end。索引从 1 开始，字符位置从 Word 返回值读取。

对象种类包括 range、section、header、footer、table、cell、row、column、border、paragraph、style、field、bookmark、control、footnote、endnote、toc、inline、shape、chart、ole、equation。分页 count 为 1–200，使用 nextStart 继续。cell/row/column/border 使用 `scope.table`，单元格边框再指定物理 `scope.cell` 索引；复杂合并表的行列集合可能被 Word 拒绝，此时使用物理 Cells 枚举。

返回每个对象的句柄、可读属性及 unavailableProperties。范围文本超过 16,000 字符会明确截断，其他对象摘要最多 4,000 字符；精确读取需缩小范围。句柄不是永久 ID：任何正文、格式或其他 story 的变化均要求重新枚举，最多保存 256 个句柄。

## 修改

`pagepilot_object_edit(document, handle, operation, properties, parameters)`：

| 操作 | 对象 / 参数 |
|---|---|
| set | 按 schema 返回的精确属性路径稀疏修改，先验证全部属性 |
| text | range、cell、shape、header/footer、note、bookmark、control；parameters.text |
| delete | 表、行列、域、书签、控件、注释、目录、图片、形状、公式、自定义样式 |
| update / unlink | 域更新或取消链接；目录更新 |
| split_cell / merge_cell | rows/columns；或同一份枚举中的 other_handle |
| row_add / column_add | table 句柄，before 插入位置，省略则追加 |
| autofit | table，behavior 0 固定 / 1 内容 / 2 窗口 |
| columns_set | section，count 1–12 |
| tab_add / tab_clear | paragraph/range；position、alignment、leader |
| dropdown_add/delete/select | 组合框或下拉框；text/value 或 index |
| convert_inline / convert_float | Word 支持转换的图片/形状 |
| replace_image | 既有嵌入或浮动图片，path；保留受支持的布局属性 |
| linearize / build_up / equation_text | 既有 OMath 公式；text 为线性公式 |
| chart_format / series_style | chart，支持标题、坐标轴、图例、数据标签、颜色和按目标设置 properties。 |
| series_set / series_delete | chart；index/name/values/categories，或 index |

页眉页脚提供链接上一节、首页/奇偶页、页码起始和格式；section 提供纸张、方向、页边距、分节、分栏。表格提供行高、跨页、重复标题、单元格内边距、垂直对齐、底纹和逐边边框。对象文本局部修改使用明确范围，禁止整体覆盖包含单元格标记的范围。

`pagepilot_object_create` 支持 field、bookmark、control、footnote/endnote、toc、equation、textbox/shape、picture、table（包括明确单元格内的嵌套表）、section_break/page_break、style。所有参数详见工具 docstring / `tool-inventory.json`。

## 版本与恢复

Word 2010 基础类型可用；复选框同时要求文档兼容模式 ≥14。重复节内容控件要求 Word 2013+ 且兼容模式 ≥15。批注线程、控件颜色/外观要求新版 Word。实际 COM 属性可能因对象类型、文档格式或保护状态不可用，接口会报告，而不是把“工具存在”当作“此对象支持”。

修改前检查只读/保护、文档身份和整个 Flat OPC 的规范化哈希，创建包含未保存编辑的备份，并开启 Word 撤销记录。失败后尝试撤销并再次校验，结果为 completed、not_applied 或 recovery_required。必须检查 status；通信成功不代表文档操作成功。Word 自行变化的 proofing/rsid/段落会话标识不参与哈希。

## 明确边界

这是常用对象编辑面的扩展，不是完整 Word 对象模型。没有任意 COM 执行入口。OLE 提供枚举、尺寸、图标和链接属性，不启动嵌入程序或编辑其内部文档；图表提供类型、标题、图例、样式及数据系列，未覆盖所有轴和数据标签选项；OMath 提供整体线性表达式和排版转换，未暴露所有公式内部节点。未新增 Word 原生文档比较、任务级修订归属、复杂公式节点编辑、SmartArt 或数字一致性核对业务。上游工具的所有边界并未逐项重写或认证；复杂嵌套/合并结构仍受 Word 对象模型限制。

## 页眉页脚横线

1. 从 `pagepilot_context` 取得文档路径。调用 `pagepilot_header_lines`，指定 `area` 为 `header` 或 `footer`。从 `start` 节起，每次检查 1 至 32 节。检查 `warnings`、`truncated` 和后续页。每个故事范围最多检查前 256 段及前 128 个浮动形状。形状计数为 -1 表示接口不可用。
2. 在 `groups` 中核对常规、首页或偶数页。`section` 到 `through` 是共享该页眉或页脚的完整节范围。`borders` 报告空段落和带文字段落的上、下边框。表格、浮动线条或内嵌对象需要单独检查。
3. 仅复制 `removable` 为真的目标。传入同一 `area`、这次检查的 `revision` 作为 `expected_revision`，以及 1 至 32 个 `target` 作为 `targets`。调用 `pagepilot_remove_header_lines` 后再次检查。请求只覆盖共享范围的一部分时，先保留原状，不擅自断开链接。
4. 操作保留段落本身、相反边框、页码域和样式。修订、保护、控件、表格内段落和自动更新样式有额外限制。保存须单独发起。

## 正文与对象

`pagepilot_replace_batch` 使用正文 `revision`，每项给出段落序号、唯一原文和新文本。每批最多 32 项，每项原文和新文本各 1 至 512 个 UTF-16 单位。校验整批后按位置倒序替换并逐段回读。歧义、重叠、表格和域等会在写入前拒绝，可按返回的序号单独处理。避免用此工具替换富文本和特殊对象。

`pagepilot_objects` 的 `paragraph` 包含上下边框、样式和表内标记。合并单元格请枚举 `cell` 并核对 `innerStart` 和 `innerEnd`。对象文字替换必须显式传入 `parameters.text`，禁止用整段替换抹去域或内嵌对象。创建表格、目录、域、图片、控件和公式时明确给出起止位置。只插入时二者相等。

微软文档可参阅 [删除横线](https://support.microsoft.com/en-us/word/remove-a-line-in-word)、[段落边框](https://learn.microsoft.com/en-us/office/vba/api/word.paragraph.borders)、[节间链接](https://learn.microsoft.com/en-us/office/vba/api/word.headerfooter.linktoprevious)、[页眉页脚存在性](https://learn.microsoft.com/en-us/office/vba/api/word.headerfooter.exists)、[范围内单元格](https://learn.microsoft.com/en-us/office/vba/api/word.range.cells)和[自定义撤销记录](https://learn.microsoft.com/en-us/office/vba/api/word.undorecord.startcustomrecord)。

## 选区与离线文件

`pagepilot_selection` 在用户明确提及选中文字时按需调用。返回活动窗口的普通文本选区，默认最多 4000 个 UTF-16 单位。插入点、列块和图形不返回文字。范围偏移属于对应的故事范围，隐藏文字与域代码不参与可见文字计数。

关闭的 DOCX 可使用 `search_and_replace` 或 `track_replace`。工具对正文及表格中的普通段落做精确匹配，允许命中跨越多个格式片段。新文字继承第一个命中片段的格式，其余内容保留原格式。不会在新文字里继续查找。包含域、既有修订、超链接或特殊对象等复杂结构的段落保留，检查回执中的 `skippedParagraphs`。已开启修订的文件只能使用保留修订的写入。上限为 100 MiB 文件、单部件 64 MiB、1 万次命中和 200 万个新字符。

更多设计依据见[接口和社区问题核对](WORD-DEVELOPER-REVIEW-v0.6.1.md)。


## 通用段落版式

`pagepilot_text_layout` 设置 Word 原生格式，按段落范围一次审批并回读，不自动保存。使用字符缩进不会写入前导空格，已有手打空格仍保留。重复修改样式定义请通过 `pagepilot_objects` 检查 style 对象。

| 需求 | 参数示例 |
|---|---|
| 首行、悬挂、左右缩进 | `first_line_chars=2` 或 `first_line="2ch"` 二选一。左缩进 3 字符、悬挂 2 字符用 `left_indent="3ch"` 和 `first_line="-2ch"`。右缩进 `right_indent="5mm"` |
| 段前段后 | `space_before="0.5line"`、`space_after="6pt"`。也支持 `auto` 或 `0pt` |
| 行距 | `line_spacing="single"`、`"1.15x"`、`"1.5x"`、`"double"`、`"exact 22pt"`、`"at_least 18pt"`。需独立于文档网格时指定 `snap_to_grid=false` |
| 字体与间距 | `east_asia="宋体"`、`ascii="Times New Roman"`、`font_size_pt=10.5`。字距 `letter_spacing="-0.2pt"` 紧缩，正值加宽，`"normal"` 恢复正常 |
| 对齐、分页 | `alignment` 支持 left、center、right、justify、distribute。布尔项 `keep_with_next`、`keep_together`、`widow_control`、`page_break_before` 控制分页 |

常用物理单位包括 pt、mm、cm 和 in。字符、行数与物理长度分别写入 Word 的对应属性。Word 可按模板继承两端对齐，保存时不一定生成直接的 `w:jc`。固定行距过小会裁字。不同字体、网格和打印环境影响实际分页。

依据微软文档中关于[首行与悬挂缩进](https://learn.microsoft.com/en-us/office/vba/api/word.paragraphformat.characterunitfirstlineindent)、[行距规则](https://learn.microsoft.com/en-us/office/vba/api/word.paragraphformat.linespacingrule)、[行距换算](https://learn.microsoft.com/en-us/office/vba/api/word.paragraphformat.linespacing)、[段前行数](https://learn.microsoft.com/en-us/office/vba/api/word.paragraphformat.lineunitbefore)、[段后自动间距](https://learn.microsoft.com/en-us/office/vba/api/word.paragraphformat.spaceafterauto)及[字距](https://learn.microsoft.com/en-us/office/vba/api/word.font.spacing)的定义实现。网格开关另用 Word 实机验证过 `w:snapToGrid`。
