# PagePilot 0.6.0

任务运行中可以直接问「进展如何？」或「为什么这样算？」。当前模型会单独作答，主任务保留原目标。明确的修改会在下一步核对。一条消息里既提问又修改时，只把修改部分交给主任务。

- **通用输入框**。工作区、任务、审批和模型选择保持可见，其他工具收在更多菜单里。独立窗口与 Word 侧栏共用一个草稿。
- **少打断**。确需你提供关键信息时可以点选或输入。每个任务最多弹出一次。45 秒未答复就交回模型处理，未知事实可留空，其他工作继续。选择和超时均不改变盾牌审批。
- **长任务**。分步计划、来源覆盖、耗时和错误集中在任务详情。独立读取可以并发，按请求顺序提交结果。修改前重新检查目标，无法确认的写入不会自动重放。
- **资料读取**。加入跨文件文本检索、代码结构、邮件和 SQLite 快照等支持。便携包内含 Rust 加速器和 Python 回退路径。

## Windows 升级

下载 `PagePilot-0.6.0-portable-win-x64.zip`，用同版本的 `SHA256SUMS.txt` 核对。关闭 Word，完整解压到新目录，在 `PagePilot.Manager.exe` 中启用此版本。沿用原配置目录，保留旧程序目录便于回退。

供应商、地址、密钥、模型选择、历史和工作区沿用原设置。不会替你更换默认模型。追问使用同一模型的独立请求，按服务商计量。工作区和文稿内容按需发送给你选择的模型。

本版已在 Windows、Word 16 x64、Excel 16 和真实 Qwen3.8‑Flash 上验证。Word 2010、Excel 2010 和 Windows 10 21H1 仍需目标机验收。模型判断可能出错，交付前请核对实际文件和操作回执。

[验证报告](https://github.com/ionize1080/PagePilot/blob/v0.6.0/docs/TESTING-v0.6.0.md) · [界面与使用说明](https://github.com/ionize1080/PagePilot/blob/v0.6.0/docs/AGENT-HARNESS.md) · [架构评估](https://github.com/ionize1080/PagePilot/blob/v0.6.0/docs/AUDIT-AND-ARCHITECTURE-v0.6.0.md)
