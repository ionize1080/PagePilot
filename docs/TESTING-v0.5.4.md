# PagePilot 0.5.4 验证记录

2026-12-30 在 Windows、Word 16 x64 和 Chatbox 1.20.3 上测试。真实请求使用已配置的 deepseek-flash 及授权的 qwen3.8-flash 测试接口。用独立配置和合成工作区，全程不要求模型看图。

## 从工具错误恢复并接受中途补充

在原生客户端对同一任务做了三组双模型运行。第一组用于验证基本路径，第二组缩小窗口，最后一组核对模型输出预算修复。每次新建独立会话和测试 Word。原件包括损坏的 register.xlsx、发运授权、未签署的旧版、签署版和退回记录。

1. 要求模型实际用过小的 max_chars=64 读取 Word，再按 MCP 报错自行更正。读取首段前两个词。
2. 尝试读取损坏的工作簿，自主调查其他已授权材料。正确规则来自 EF-651 与 KM-804，排除未签署的草稿、作废批次和未接受的退回。
3. 只在测试进程中给首次聊天暂存注入一次 EBUSY。首个工具运行后从原输入框追加验收号和 CL-5739。
4. 独立核验最后只有一个助手回复，存在先失败再成功的 Word 回执，补充已送达，生成一份实际 DOCX，Word 正文未改。解包核对文稿中的 Synthetic research、三组证据号 EF-651、KM-804、RV-094、原件名、补充编号和 154 + 920 + 541 − 79 = 1,536。检查 DOCX 无外部关系。检查五个原始输入文件的字节内容。

| 构建 | 模型 | 规划窗口 | 预留输出 | 主步 | 折叠 | 错误回执 | 总 token | 缓存读取率 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 首次演练 | DeepSeek | 32,768 | 8,192 | 38 | 6 | 11 | 663,859 | 88.54% |
| 首次演练 | Qwen | 32,768 | 8,192 | 9 | 0 | 6 | 106,943 | 83.39% |
| 小窗口复测 | DeepSeek | 24,576 | 7,864 | 35 | 15 | 6 | 514,329 | 86.47% |
| 小窗口复测 | Qwen | 24,576 | 7,864 | 7 | 0 | 3 | 82,909 | 79.74% |
| 修复后 | DeepSeek | 24,576 | 4,500 | 20 | 4 | 8 | 330,498 | 87.36% |
| 修复后 | Qwen | 24,576 | 4,500 | 9 | 0 | 4 | 109,387 | 89.99% |

统计来自完整会话和服务端用量，包含主步骤及摘要。错误回执为整条助手消息的工具失败次数，含主动设计的调用错误及模型探索失败。此值与传输层重试计数、面板最近 64 条记录不是同一个量。图片均为 0。每个条件只运行一次，模型行动轨迹不同，不能据此推算稳定加速比。首次和复测为 0.5.4 开发构建。修复前模型资料中配置的 4,500 上限未被采用，修复后与会话设置取较小值。

## 回归范围

- `node tests/agent-session.cjs` 从真实修改后的渲染器取更新队列，测试首读失败后重新调度、半成功的消息插入、合并 300 次暂存、最终写入顺序、磁盘满、单张 OCR 失败、缺失附件、辅助检索及媒体保存失败。
- `node tests/agent-continuation.cjs` 检查十段持续输出、重复尾段、空回答、内容限制、正文断线接写、孤立工具调用、Excel 参数更正、用户拒绝、延迟连接、解析错误缓存、更换页码、超大交换和模型别名的输出上限。
- `node tests/agent-harness.cjs --endurance` 使用模拟模型运行 2,401 步、20 次自动接续。8,192 token 规划窗口，最高输入估计 4,336，共 2,180 次折叠及 581 次摘要调用。刻意使用超大输入制造压力，频率不代表真实工作负载。
- `agent-resilience`、`agent-io`、`agent-checkpoint` 验证瞬时网络错误、共享限流、可取消等待、真实 Windows 文件占用、无回执写保护、备用进度文件和损坏记录处理。
- `agent-bulk-io`、`agent-scope`、`agent-work` 验证 320 份数据的 54 次合并读取、变更任务范围后复用 318 份、只处理两项缺口、串行提交和依赖恢复。模型为确定性测试替身。`agent-pipe`、`workspace-store` 覆盖本机传输和工作区持久化。
- 加载项和管理器的 Release 构建为 0.5.4.0，未见编译警告。构建记录包含 78 项变更，涉及 6 份 Chatbox 文件。源代码包中附有上游 1.20.3 源码。

## 复现故障演练

完成运行时构建后在源码根目录依次运行下列命令。此项会调用真实模型并产生用量。需有 Word、本机已配置的 DeepSeek 和一个含 Qwen 测试密钥的文件。密钥通过授权配置或文件读取。QA 载入时会临时设置测试钩子，不要与打包或另一次 QA 并行。运行时使用隔离的测试目录。

```powershell
dotnet build tests\NativeChatboxIntegration.csproj -c Release -o .temp\agent-qa
$env:PAGEPILOT_QA_WINDOW='24576'
& .\.temp\agent-qa\NativeChatboxIntegration.exe (Get-Location).Path --deepseek-profile agent-errors
python -X utf8 tests\agent_fault_verify.py ds
& .\.temp\agent-qa\NativeChatboxIntegration.exe (Get-Location).Path $env:QWEN_KEY_FILE agent-errors
python -X utf8 tests\agent_fault_verify.py qw
```

[此前的 257 和 324 文件六组对照](TESTING-v0.5.3.md)与本次故障测试分开报告。未将先前的长任务数据当成 0.5.4 最终包的六组新跑分。未在 Word 2010、Excel 2010 或 Windows 10 21H1 上重新验收。
