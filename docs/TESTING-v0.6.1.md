# PagePilot 0.6.1 验证记录

环境为 Windows x64、Word 16 x64、Excel 16、Office 15 PIA、.NET Framework 4.8 与随包 Python 3.12。模型测试使用原供应商上的真实 Qwen3.8‑Flash 和合成数据。测试会话与个人历史隔离。公开视频只在本机解码。发布包不含下载的媒体、用户配置、测试配置和原始日志。

## 实际模型和桌面客户端

| 用例 | 实测 |
| --- | --- |
| 正文批量校正 | 审批时插入其他内容，第一次未写入。刷新版本后重新提交，4 处数值均正确。保留用户编辑和表格，未自动保存，0 次选择弹窗。 |
| 页眉横线 | 空段落继承样式边框，前两节链接。定位、一次审批、移除和回读均成功。另存测试副本后重新打开，顶部边框、其他节、首页、偶数页、页码域和表格仍在，0 次选择弹窗。 |
| 损坏文件加视频 | DOCX 无法解析后继续处理视频。1 张拼图依次读对 6 组数字，另取 3.5 秒单帧核对 639，0 次选择、0 次写入。 |
| 选择频率 | 一般问题 10 题全部单步完成，工具调用和误弹均为 0。3 题确需决定，分别验证按钮、自由输入、45 秒超时，自主继续，单题至多一次。授权弹窗单独统计。 |
| 串行长任务 | 按最终流转顺序追踪 12 份五行交接单。原先读取 11 份需 22 次读取和 1 次压缩，达到测试的 24 请求上限后暂停。改成单文件默认 16 单元、6,000 字符，复测 14 步完成，依次读取 12 次，路径、复核码和结余 1,147 箱全部正确。无压缩、无写入、无选择。供应商报告 187,795 输入 token，其中 174,336 命中缓存。 |
| 高难度多文件 | 最初 2/3 正确。一次批读遗漏两份账本末行，误算 3344。改为默认 16 单元、明确返回未完成项和游标后重测，3/3 通过。五份资料核算 3644，关键路径 ACEFH、工期 23 降至 22，库存 615。三题均未发起选择。 |

这些结果用于回归，不能推断任意模型或文档的成功率。测试入口为 `tests/desktop-upgrade.cjs` 的 `--qwen-live --frequency`、`--hard`、`--hard --handover`、`--video` 及 `WordCorrections.exe --qwen-live`，后者加 `--headers` 测页眉。真实调用会产生供应商用量。桌面迁移用隔离的旧版配置，验证两个供应商、模型、工作区、历史、鼠标、键盘及追问。一次测试与构建并发，复制到了未完成的渲染文件。加入哈希校验后，重跑完整构建通过。上游 Electron 在开发测试中仍提示 webSecurity 和 CSP 策略警告。

## Word 与兼容性

- `WordCorrections.cs`、`word_corrections.py`、`header_lines.py` 通过命名管道、FastMCP 和真实 Word 验证选择、旧版本拒绝、审批、回滚、备份及显式保存。页眉用例的 11 次错误请求均在审批前拒绝。模拟半途写入失败，核实撤销后文档哈希一致。
- `docx_literals.py` 和真实 Word 验证跨片段中文、标点、合并单元格、已有格式、复杂段落、保护、文件占用和版本变化。新文本含原文时每个原始位置只处理一次，Word 重开并接受修订后文本正确。
- `ObjectRegression` 在 Word 16 依次请求模式 12、14、15、65535，实际模式为 12、14、15、15。测试隐藏文字过滤、选区不动、纵向合并单元格读写、旧模式控件限制、没有隐式转换。另测图表、公式、文本框、图片、页眉、字段、脚注、目录、分节和表格。
- 安装包中的程序集在 Word 16 以文档模式 14、15 各执行一次页眉页脚和正文回归，4 组通过。保存或重开后模式保持不变。独立 32 位 .NET 进程成功实例化加载项并解析功能区的四个按钮，未在 32 位 Office 中执行。
- `capabilities.py` 模拟主版本 14 / 15 / 16 共 9 种组合，包含保护状态和未打开文档。138 个 Word 工具含全部 120 个上游接口，工作区另有 12 个。兼容模式与模拟不能证明 Word 2010、2013 或所有 16.x 渠道均已实机兼容。未实际运行 32 位 Office、Windows 10 21H1 和 WPS 客户端。
- 17 项核心、87 项搜索快照、55 项导航和 144 项部署断言通过。真实 Word 自动批准状态重置和嵌入对象测试通过。21 组 Node 回归、3 项 Rust 单元测试、23 项工作区回归、3 项高频读取、10 项 Excel 集成均通过。确定性模拟长任务 2401 步，20 次接续。WPS 扩展测试覆盖六种 OOXML 兼容容器、真实 DOC、PPT、XLS 二进制容器和不匹配内容拒绝。

## 视频

测试通过实际工作区 MCP 标准输入输出执行。13 个公开样本和 15 个生成样本均得到元数据、6 帧拼图和单帧。另测旋转、宽像素、中文文件名、字幕搜索、时间区间、局部放大、版本不符、非法参数及 TypeScript 同名扩展。生成样本包括 AV1、VP9、ProRes、4K H.264 和 10 位 HLG HEVC。公开样本单次读取元数据加拼图的中位耗时 1.859 秒，随硬件和素材变化。测试命令为 `dist/Python/python.exe tests/video_regression.py <素材目录>`。生成测试用 `--generate`，需要开发机提供完整编码器。

| 公开来源 | 解码 | 尺寸 | 秒 | SHA256 前 12 位 |
| --- | --- | --- | ---: | --- |
| [apple-live.mov](https://github.com/LimitPoint/LivePhoto/blob/master/Sample%20Code/Live%20Photos/pairedVideo.mov) | h264 | 720 × 960 | 3.597 | b49011b6a281 |
| [avchd.MTS](https://samples.ffmpeg.org/V-codecs/h264/avchd_lite_14s_playback_speed_problems.MTS) | h264 | 1280 × 720 | 14.014 | 5687bb7065c1 |
| [canon.mov](https://samples.ffmpeg.org/mov/canon_6d/mvi_9114.mov) | h264 | 1280 × 720 | 3.56 | a2d509db112f |
| [hvc1.mov](https://github.com/photoprism/photoprism/blob/develop/pkg/media/video/testdata/quicktime-hvc1.mov) | hevc | 720 × 1280 | 1.167 | 38554568d323 |
| [paris.mp4](https://github.com/immich-app/test-assets/blob/main/videos/eiffel-tower.mp4) | h264 | 1080 × 1920 | 22.362 | 974c0a037493 |
| [phone.mp4](https://github.com/photoprism/photoprism/blob/develop/pkg/media/video/testdata/mp42-hvc1.mp4) | h264 | 464 × 848 | 1.067 | a8b2fb5615db |
| [silent.3gp](https://samples.ffmpeg.org/mobileVideo_3gp/no-sound-3gp.3gp) | h263 | 140 × 96 | 52.54 | bb89932e5975 |
| [sony-k750i.3gp](https://samples.ffmpeg.org/mobileVideo_3gp/MOV00001_sonyk750i.3gp) | h263 | 192 × 144 | 11.964 | 9800173588f1 |
| [sony.mts](https://samples.ffmpeg.org/V-codecs/h264/sony-hdr-cx6-avchd-interlaced-decoding-problem/sony-hdr-cx-6-avchd-1080i-3-seconds.mts) | h264 | 1920 × 1080 | 3.54 | 687680ad50be |
| [sony9.mts](https://samples.ffmpeg.org/V-codecs/h264/sony-hdr-cx6-avchd-interlaced-decoding-problem/sony-hdr-cx-6-avchd-1080i-9-seconds.mts) | h264 | 1920 × 1080 | 9.78 | fc4f99bcf443 |
| [train.mov](https://github.com/immich-app/test-assets/blob/main/videos/train.mov) | hevc | 1080 × 1920 | 21.738 | 41cc5f00b731 |
| [wildflower.webm](https://upload.wikimedia.org/wikipedia/commons/8/82/Annual_fleabane_%28Erigeron_annuus%29.webm) | vp8 | 1920 × 1080 | 63.903 | b5f9a8337502 |
| [xavc.mxf](https://samples.ffmpeg.org/V-codecs/h264/XAVC_001_4096P25@250MBPS.MXF) | h264 | 4096 × 2160 | 2.28 | 4abbda57db9c |
