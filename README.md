# Flyflor

Flyflor 是一个可独立安装的本机 Agent 内核。直接运行 `./app` 进入终端，运行 `./app --serve` 让自己的客户端接入。仓库也提供带访问密码的 Vue 3 Web 客户端。

**权限提示**　模型能以启动用户的权限运行系统命令、读写文件和启动程序。请在信任的工作目录中运行。停止生成会取消当前回合，并尝试结束受控的命令进程树。请等待原请求的取消结果。已执行的外部操作无法自动撤销。内核只监听回环地址，切勿将内核端口转发到公网。

## 从源码开始

使用 Bun 1.4.2。在干净工作树中执行以下命令。已有配置时跳过复制，保留私有配置与自定义提示。

```sh
bun install --frozen-lockfile
test -e config.jsonc || cp example/config.jsonc config.jsonc
chmod 600 config.jsonc
bun run models
bun run build
./app
```

macOS 构建会在临时目录中对可执行文件做本地临时签名并用 codesign 严格校验。公开分发到其他 Mac 时仍需单独处理 Developer ID 签名和 Apple 公证。Windows 的可执行文件为 `app.exe`。Windows x64 使用本地 ONNX 时还需要与 Visual C++ 2019 兼容的 x64 运行库。没有下载本地模型时仍能对话，请求离线判断时会明确返回不可用。`bun run demo` 使用本地模拟供应商，无需真实密钥或模型权重，可直接检查登录、流式回复、并行子任务和时间线。

| 用途 | 命令 | 行为 |
|---|---|---|
| 运行源码 | `bun run dev` 或 `bun run serve` | 启动终端或回环 WebSocket |
| 启动 Web | `bun run web` 或 `bun run web --binary` | 构建 Vue 客户端并启动独立的内核与本地网关 |
| 本机转发模型 | `bun run link myserver` | 将 myserver 换成自己的 SSH 别名，向隔离站点提供指定模型，使用本地 CC Switch 或 dsh 引用，密钥只在本机使用 |
| 只构建页面 | `bun run frontend` | 写入 `dist/web` |
| 运行独立协议示例 | `bun run client` | 启动根目录二进制，支持标准输入管道、`/tree`、`/stop`、`/exit` |
| 下载或核对模型 | `bun run models`、`bun run models --verify` | 按固定 revision 和 SHA-256 核对，已存在的不同内容不会被覆盖 |
| 组装可分发目录 | `bun run package` | 从无凭据模板组装 `dist/flyflor-版本-平台-架构` |
| 构建独立客户端 | `bun run kit` 或 `bun run kit --verify` | 生成版本化 ZIP，验证模式还会在独立临时目录解压、安装、构建并测试 |
| 安装本机版本 | `bun run setup` | 从已构建产物安装到 `~/.flyflor`，保留现有配置和提示 |

安装后可以从任意工作目录运行 `~/.flyflor/app`。保留安装目录的 `config.jsonc`、`prompts/`、`models/`、`runtime/` 和 `licenses/`。目标机运行内核不需要另装 Bun、Node 或 TypeScript。Web 示例也可以在[独立客户端包](docs/client/package.md)中运行。

## 模型与访问密码

点击输入框下方的模型名称，可对照供应商公布的能力和当前生效的配置。调用仍以模型 ID 为准。界面中的星号标记显式覆盖项，即使供应商尚未声明对应上限也能区分来源。详见[模型信息与对话](docs/client/conversation.md)。

[无凭据模板](example/config.jsonc) 默认使用 DeepSeek V4.1 Flash，模型标识为 `deepseek-flash`。配置中的 `"switch": "deepseek"` 指向 CC Switch 里 OpenClaw 的同名供应商。应用按回合只读查询当前用户的 `~/.cc-switch/cc-switch.db`，核对供应商 HTTPS 地址与协议，只取该记录的密钥。Unix 上数据库应为私有普通文件。发行包不包含此数据库或真实密钥。若使用环境变量，请将 switch 字段替换为 `"apiKeyEnv": "DEEPSEEK_API_KEY"`，并在启动环境设置该变量。模板中的窗口和输出上限是显式配置值。当前模板仅接收文本，`thinking` 设为 `disabled`。更换供应商后请按实际支持情况调整这些字段。

也可以使用本机 dsh。将模板中的 `"switch": "deepseek"` **替换为** `"dsh": "DEEPSEEK_API_KEY"`。每次加载配置时从当前用户 `~/.dsh/.credentials.yaml` 的 `refs` 映射读取该名称。仅从信任的安装配置选择 dsh 引用和供应商地址。文件需为私有普通文件，使用此模式时不要同时设置 `switch`、`apiKey` 或 `apiKeyEnv`。引用无效时请求失败，不会改用其他凭据。项目规则、浏览器和 RPC 不能选择凭据。

Web 登录密码与供应商密钥、内核启动令牌各自独立。首次运行 Web 时自动建立本机密码文件 `~/.flyflor/.config/access`，只在终端提示路径。也可以预设 16 至 256 个字符的 `FLYFLOR_PASSWORD`。打开启动时给出的本机地址，登录后即可对话。输入 / 选择快捷命令，展开执行过程查看并行子任务，点击上下文用量查看压缩前后的变化。[Web 接入与安全边界](docs/client/web.md)

服务器部署时通过 `FLYFLOR_ORIGIN` 指定 HTTPS 站点，域名随部署产物生成。请保留仓库中的通用模板，避免提交本机配置、访问密码、SSH 别名与部署产物。详见[隔离部署](docs/client/web.md#隔离部署)。

网页显示「模型未连接」时，检查模型转发是否仍在运行。恢复后点「重新检测」即可继续原对话。远程发送前会重新检查，失败时保留草稿和附件路径。若显示「已断开」，点「重新连接」把草稿带入新会话。已提交的请求不会自动重发。[发送与恢复](docs/client/web.md#发送与恢复)

左侧按主 Agent 的绝对目录分组。展开对话可看到最近一次派工的所有分支，点击分支会打开对应回合与 Agent 的事件。输入框上方展示本批任务清单、完成进度和排队情况。运行 `bun run demo` 后，在新对话中选择「并行压缩测试」并发送，可以核对两个分支各自的摘要与归档。选择「并行进度测试」可核对第一项完成后的调度，按停止验证完成项保留、其余五项取消。手动输入「并行取消测试」可观察四项运行、两项排队和全部取消。演示使用临时目录和模拟模型，命令、归档和协议事件由真实内核处理。[演示操作与预期结果](docs/client/web.md)

## Agent 工作方式

- 终端直接输入任务。`/stop` 或交互时 Ctrl+C 取消当前回合，`/reset` 清空历史并恢复启动时解析的真实目录，`/exit` 退出。
- 只提供 `exec` 和 `cluster`。主模型决定是否执行命令、何时并行、何时需要本地建议以及何时结束。子 Agent 独立维护目录和上下文，只能使用 `exec`。
- 项目规则从最近 Git 根逐级读取到当前目录。识别 `AGENTS.md`、`CLAUDE.md`、`CLUADE.md`、`GEMINI.md`，大小写不敏感。没有 Git 根时只读取当前目录。
- 长对话按需执行工具结果瘦身、归档、段摘要和摘要折叠。长回合也能归档和压缩已完成的工具交换，保留最近一组。命令的非零退出、输出截断、取消、模型断流和上下文回滚均有独立事件。
- 多个子任务的返回值过大时，按原顺序为每项保留结果或错误，并标出截断。子任务中途失败或取消时，客户端能通过 `agent.child.partial` 核对已完成的调用。工具预览是否暂存了原文可查看 `context.preview`，磁盘归档以 `context.archive.finished` 为准。
- L2 归档子任务批次时，给主模型保留按输入位置排列的成功或失败预览。客户端通过 `context.batch` 查看总项数、失败数和预览大小。
- Token 水位和序列化字节数分别检查。消息与工具定义超过 800 万字节时，`context.capacity` 触发压缩，无法安全缩小时回滚。Web 的上下文面板分别列出主模型和最近一批子任务的输入估算、实际输入和调用统计。长输出导致早期事件移出缓冲区后，最近一次请求的用量仍可查看。浏览器逐条接收业务增量，只额外订阅诊断层，合并同一帧的界面更新。前端独立保留每回合最多 1 MiB 公开流式文本。长回复中断时仍可阅读已收到的文字，达到上限时会显示截断提示。
- 单组工具记录超过摘要窗口或摘要没有缩短时，内核在原位保留该组，继续压缩后续可容纳的完整组。展开压缩操作可通过 `context.skipped` 区分这两种情况。
- 生成摘要时，模型可以选择需要精确保留的短句。内核核对原文并按时间顺序带入后续折叠，`context.memory` 只公开数量和字节数。摘要仍可能遗漏未被模型选中的细节。
- 摘要默认使用主模型。若本地供应商提供不同的摘要模型，可在 `summarizer.model` 中指定其调用 ID。内核按需核对该模型的窗口、输入与输出限制，相关诊断记录见 `context.summarizer`。
- 本地建议由独立 Worker 使用 ONNX Runtime CPU 推理。默认 Julia 1.5 INT8。建议只包含候选概率、选择与不确定状态。[四组模型的本机实测](docs/decision.md)

## 开发客户端

[客户端手册](docs/overview.md) · [最短接入](docs/client/quickstart.md) · [事件字典](docs/event/overview.md) · [RPC 参考](docs/protocol/method.md) · [类型](docs/protocol/types.ts) · [Schema](docs/protocol/schema.json) · [架构](ARCHITECTURE.md)

[package.json](package.json) 的 `version` 是唯一版本源。启动描述携带完整版本，协议与事件取主版本，迭代期保持 v1。变更契约后执行 `bun run generate`，再执行 `bun run docs` 校验生成文件、字段、示例、链接和目录。

```sh
bun run typecheck
bun run docs
bun run test
bun run example
bun run frontend
bun run build
bun run smoke
bun run smoke --local
bun run package
bun run verify
bun run kit --verify
```

自动验收使用隔离目录和本机模拟供应商。`bun run verify` 检查安装包清单、二进制外置资源、任意工作目录启动和重新安装时的配置保护。`--local` 额外运行真实 ONNX 推理，需要下载好的默认模型。CI 在 Linux、macOS 和 Windows 分别执行，验证状态以各自作业为准。
