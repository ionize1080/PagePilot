# PagePilot 0.6.3

## 这次改动

- OCR 目录包含 x64 VC++ 14.50.35719.0 的四个依赖库。构建和打包检查固定散列，测试还会核对正在运行的 OCR 进程实际加载的模块路径。
- Word 在生成快照时会临时改变分页标记和图表数据点标识。指纹保留正文、格式、手动分页、数据和工作簿，忽略自动分页标记及重新生成的数据点标识后缀。写入前读不到可靠状态时返回 `[PP_NO_COMMIT] WORD_PREFLIGHT`。写入已经发出但结果不明时，先核对回执，不自动重放。
- 追加段落可用 `position="end"`，同时省略两个定位参数。英文内置样式名会映射到本机 Word 样式。传入目标段落时仍用从 0 开始的索引。
- 自动批准绑定当前 Word 文档和会话。开启时有序合并 2–500 份已关闭的 DOCX，写入新文件。切换文档或撤回授权后，已按自动模式准备的合并会停止。手动模式仍会逐次询问。
- 窄侧栏保留第一行常用按钮，点击更多只展开附加行。工作区计数最多显示 99+。运行中问进度使用独立通道。明确改目标时，如果当前请求尚未产生可见输出、调用工具或留下待核对写入，可取消旧请求并按新目标继续。模型服务端是否立刻停止计算取决于供应商。

## 本地查找

模型调用 `agent_tools`。例如先传 `{"query":"双轴","guide_limit":3}`，需要更多提示时用相同查询和返回的 `guides.next` 作为 `guide_offset`。每页默认 3 条，最多 5 条。工具匹配的 `next` 和 `offset` 独立计算。只有当前可用的主工具才会给出相应指南，授权仍由宿主检查。

维护者编辑 UTF-8 文件 `docs/tool-guide.txt`，每行包含以逗号分隔的检索词、以空格分隔的工具名和简短操作说明，字段之间用竖线隔开。首个词为主题，首个工具为必需工具。其余签名来自两份工具清单。构建 Rust 核心后运行 `python scripts/Build-Guide.py`，再生成运行清单。无需向模型发送整个索引或用户文档。

预构建索引 `native/guide.ppi` 将词典、文档位置、差分编码的倒排表和 UTF-8 正文分区存放。中文按相邻双字切分，英文支持完整工具名、下划线拆词和错误码。字段加权、长度归一化和 BM25 得分在构建时计算。独立进程在第一次查找时才加载词典和位置，按命中读取倒排表，同分按原始序号排序。按查询及可用工具集缓存最近 32 个排序结果，合计最多 100 万个文档编号。翻页只读当前页正文。空闲 90 秒后退出。索引不可用时仍可通过名称和工具描述查找。

工作区不并入内置指南。文件授权、版本、大小限制和结果核对继续生效。文本和代码的 UTF-8 三字节组映射到文本块位图，按交集过滤候选，再以原文核对字面量、大小写及整词。文档按请求的页、段、行或幻灯片窗口临时建立位图。每个读取进程的文本缓存预算 32 MiB，文档窗口缓存 12 MiB，进程切换检索工作区时隔离缓存。旧编码、超出块预算的单元、文档整词等走原解析路径。加密 PDF 每次重新核权，明文不进入检索缓存。文档内容始终作为资料处理。

跨文件搜索使用 `workspace_grep`。设置 `include_documents=true` 可覆盖 DOCX、DOCM、XLSX、XLSM、PPTX、PPTM、PPSX、PDF 文本、OFD、ODT、ODS、ODP。每份文档查前 500 个单元，最多 400 份文件，软时限 2.5 秒。查看 `skipped_documents`、`truncated` 和 `budget_reached`。完整查找用 `workspace_search` 按文件和 `next_start` 继续。图像和扫描页使用本地 OCR。

## Word 图表

先读取 `pagepilot_objects(kind="schema")` 的 chart，再按正文插入点调用 `pagepilot_object_create(kind="chart")`。可选 column、line、bar、pie、stacked_column、stacked_bar、doughnut、scatter、area、combo。散点图要求数字 X 值，饼图只接受一个系列，combo 最后一组为次轴折线。新建图表最多 8 个系列、256 个分类。需要本机 Excel。

```json
{
  "type": "combo",
  "title": "季度收入与增长",
  "categories": ["Q1", "Q2", "Q3"],
  "series": [
    {"name":"收入","values":[120,145,170],"fill_color":"#207C64"},
    {"name":"增长","values":[0.12,0.21,0.17],"line_color":"#B46310","data_labels":true,"label_format":"0%"}
  ],
  "legend_position": "bottom",
  "y_axis": {"title":"万元","min":0,"max":200,"major_unit":50},
  "secondary_y_axis": {"title":"增长率","min":0,"max":0.3,"number_format":"0%"}
}
```

编辑前取得新句柄。使用 `chart_format`、`series_style`、`series_set` 或 `series_delete`。已有句柄在修改后过期，重新枚举并核对。对本次打开时由 PagePilot 创建、数据维度和分类兼容的图表，系列更新同步到内嵌表。其他适用场景写入系列值，不承诺同步原数据表。禁止修改外链序列或激活任意嵌入工作簿。

用 `pagepilot_objects(kind="chart_schema")` 单独查询扩展属性。举例，给 `chart_format` 传以下 parameters。

```json
{"properties":{"group:1":{"GapWidth":76},"title":{"Font.Size":16},"point:1:2":{"Format.Fill.ForeColor.RGB":"#B46310"}}}
```

核对时给 `pagepilot_objects(kind="chart")` 传入 `scope`。

```json
{"chart_properties":{"group:1":["GapWidth"],"title":["Font.Size"],"point:1:2":["Format.Fill.ForeColor.RGB"]}}
```

## Excel 透视表和透视图

`workspace_excel_info` 传 `properties="pivot"` 或 `properties="chart"` 查询属性表。省略参数可探测本机 Excel 版本。操作由 `workspace_excel_edit` 在隐藏的独立 Excel 中完成，每次保存新底稿。以下 actions 可从空白工作簿运行。

```json
[
  {"op":"write_range","sheet":"Sheet1","values":[["Region","Year","Sales"],["East",2025,40],["East",2026,50],["West",2025,30],["West",2026,45]]},
  {"op":"pivot","source_sheet":"Sheet1","source_range":"A1:C5","target_sheet":"Summary","name":"ProfitPivot","rows":["Region"],"columns":["Year"],"values":[{"field":"Sales","aggregate":"sum","name":"Total Sales"}],"layout":"tabular","style":"PivotStyleMedium9","properties":{"pivot":{"ShowTableStyleRowStripes":true}}},
  {"op":"pivot_chart","sheet":"Summary","pivot_name":"ProfitPivot","target_sheet":"Dashboard","name":"SalesChart","type":"stacked_column","title":"各地销售额","field_buttons":false,"legend_position":"bottom","properties":{"group:1":{"GapWidth":70},"y_axis":{"MinimumScale":0,"MaximumScale":150}}}
]
```

后续使用返回的 file_id 和 revision。用 pivot_edit 修改字段或透视表，用 chart_edit 在图表所在的工作表按名称修改。更改源数据后调用 refresh_pivot。增加行时同时指定 source_sheet 和新的 source_range。workspace_excel_read 的 sheets 返回透视表范围、缓存来源和透视图关联。Excel 实际关联通过 [Chart.PivotLayout](https://learn.microsoft.com/en-us/office/vba/api/excel.chart.pivotlayout) 核对。

属性以 `properties` 的目标名分组，集合索引从 1 开始。可设置表格、缓存、字段、值字段、筛选项以及图表、图表组、坐标轴、标题、图例、系列、数据点和标签等。颜色可用 #RRGGBB，读回值使用 Office 颜色整数。原生枚举用数字。属性受宿主版本、图种、已有对象和数据约束。对于缺少的子对象先启用或创建，再设置对应属性。清单不包括任意代码、宏、连接、公式属性或所有 COM 接口。经典透视表不支持数据模型非重复计数。透视图不接受散点、气泡和双轴组合。具体可用范围以当前接口和回读为准。

## OCR 并发

沿用自适应策略。6 个及以上逻辑处理器时每路推理用 2 线程，其余用 1 线程。预留 2 个逻辑处理器、1536 MiB 可用内存，每路估算 450 MiB。取 CPU 预算、内存预算和 4 路上限中的最小值，最低保留 1 路。进程间按登录会话共享并发名额。ONNX 跨算子线程数为 1，关闭空转，空闲 90 秒释放。该策略不会固定占满所有内核。

[测试记录与复现范围](TESTING-v0.6.3.md)
