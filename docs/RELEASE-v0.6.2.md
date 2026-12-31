# PagePilot 0.6.2

**从空白文档起草，插入表格，再核对结果。** 段落按给定顺序写入。建表、排版和插段会先校验参数，写入后回读。丢失回执时只查询原操作，无法证实结果时保持只读，防止重复写入。

- **复杂表格**　按物理单元格检查合并网格。新增三线表、斜线、重复标题行、禁止跨页断行和有限的公式域支持。
- **图表与版式**　可创建带内嵌 Excel 数据的图表、SmartArt、分支流程图与原生矢量画布。支持渐变、曲线、文字样式、对齐、等距分布和组合，支持设置中文字符缩进、中西文字体、首页不同及 PDF 导出。流程图支持短标签或部分 Mermaid 语法。
- **参考文件**　发消息时写出本机完整路径，确认后只添加列出的文件。跳过或 30 秒未答均不授权。保留 Word 盾牌的独立授权。
- **长任务**　减少未授权重试、重复查找工具和无效长输出。将输入、缓存命中和输出分开显示。诊断日志新增模型等待阶段与耗时。
- **部署**　管理器命令支持 `--silent`，可搭配 `--output` 和退出码。系统提权和 Word 操作审批仍然有效。

## 升级

下载 `PagePilot-0.6.2-portable-win-x64.zip`，核对同版本 SHA‑256 后完整解压到新目录。保存文档并关闭 Word，运行 `PagePilot.Manager.exe`，按原注册范围启用，沿用原配置目录。保留旧目录便于回退。无需重新导入供应商或密钥。

在 Word 16 x64 上验证。图表创建需要 Excel。兼容模式与旧版 Office 实机的覆盖范围见[测试记录](https://github.com/ionize1080/PagePilot/blob/v0.6.2/docs/TESTING-v0.6.2.md)。另见[Word 参数](https://github.com/ionize1080/PagePilot/blob/v0.6.2/docs/OBJECT-EDITING.md)和[工作区授权](https://github.com/ionize1080/PagePilot/blob/v0.6.2/docs/WORKSPACES.md)。
