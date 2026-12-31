# PagePilot 0.6.1

- **Word 编辑**。可以直接说“去掉页眉下面那条横线，保留页码”。助手先检查空段落、边框和关联的节，再移除指定边框。可按需读取选中文字。普通正文最多 32 处相关修正共用一次审批和一个撤销组。
- **失败恢复**。参数错误、版本冲突或已经验证回滚时，模型可重新定位并继续。用户拒绝后不重复请求。回执不明时锁定写入，允许有限的只读核对。保留原有盾牌授权方式。
- **DOCX 修订**。修复跨格式片段漏匹配和新文本含有原文时的重复替换。遇到复杂结构会保留原段落并报告跳过情况。
- **办公资料**。补充 WPS 兼容容器、OFD、XPS、UOF、平面 OpenDocument 和 MSG 读取。单文件与批量读取默认取 16 个内容单元，批量读取标出未读完的文件，减少重复调用和遗漏末尾记录的风险。
- **视频**。便携包自带精简版 FFmpeg、ffprobe 和 AV1 解码器。默认将六个时间点拼为一张图，可指定时间区间、单帧和局部放大。需要视觉模型看图。文字字幕按需提取，暂不转录声音。
- **部署**。普通权限验证会检查助手依赖加载。减少轮询日志，记录审批时长及变化类别。

## 升级

下载 `PagePilot-0.6.1-portable-win-x64.zip`，对照同版本的校验文件，关闭 Word 并完整解压到新目录。运行 `PagePilot.Manager.exe`，按原注册范围启用。沿用原有配置目录，保留旧程序目录便于回退。无需重填供应商或密钥。

Windows x64。实测 Word 16 x64 和 Excel 16，旧版 Word 兼容模式与接口模拟见[测试记录](https://github.com/ionize1080/PagePilot/blob/v0.6.1/docs/TESTING-v0.6.1.md)。旧版 Office 实机、所有专有 WPS 文件和相机编码仍有覆盖边界。查看[Word 接口核对](https://github.com/ionize1080/PagePilot/blob/v0.6.1/docs/WORD-DEVELOPER-REVIEW-v0.6.1.md)与[工作区说明](https://github.com/ionize1080/PagePilot/blob/v0.6.1/docs/WORKSPACES.md)。
