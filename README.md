# Flyflor

一个 TypeScript + Bun 本地 agent。核心是模型与工具之间的循环，没有工作流框架。服务通过本地 socket 常驻运行，可以编译成不依赖 Bun/Node 安装的单个可执行文件。

## 开始使用

开发环境需要 Bun 1.4 或更新版本。

```sh
bun install
mkdir -p .flyflor
cp config.example.jsonc .flyflor/config.jsonc
# 编辑 .flyflor/config.jsonc，填写自己的 provider、地址、token 和模型
bun run dev
```

在同一工作目录打开另一个终端：

```sh
bun run client
```

Windows 可直接创建 `.flyflor` 目录并复制示例文件。也可用 `--config` 指定配置位置。

## 配置

配置文件支持注释与尾逗号，启动时读取一次。实际配置已被 `.gitignore` 排除。

```jsonc
{
  "providers": {
    "main": {
      "provider": "openai-responses",
      "baseURL": "https://gateway.example/v1",
      "token": "your-api-key",
      "models": [
        { "name": "your-model", "maxLength": 10000000, "multimodal": true }
      ]
    },
    "claude": {
      "provider": "anthropic",
      "baseURL": "https://api.anthropic.com/v1",
      "token": "your-api-key",
      "models": [{ "name": "your-claude-model", "multimodal": true }]
    },
    "compatible": {
      "provider": "openai-chat",
      "baseURL": "https://your-gateway.example/api/v1",
      "token": "your-api-key",
      "stream": false,
      "models": [{ "name": "your-chat-model" }]
    }
  }
}
```

模型能力**由配置决定**，不会额外调用模型测试识图能力，也不根据模型名推测规格。

| 字段 | 含义 |
| --- | --- |
| `name` | 请求中的模型 ID |
| `maxLength` | 总上下文预算，默认 262,144 tokens（256k） |
| `multimodal` | `true` 允许图片输入；默认 `false` |
| `maxInputTokens` | 可选的独立输入上限 |
| `maxOutputTokens` | 可选的独立输出上限 |
| `parameters` | 可选的原生模型参数，例如 reasoning/thinking |

`models` 可以省略，此时请求该 provider 的 `/models` 发现可选 ID；列表中的模型使用默认窗口和文字输入。也支持字符串模型 ID 作为简写。明确填写列表时直接使用配置，不依赖模型发现接口。

`parameters` 可以同时放在 provider 和模型对象中，模型参数优先。例如 Responses 可按模型支持情况配置 `"parameters": { "reasoning": { "effort": "high" } }`。模型、历史、工具、system 和 stream 字段由运行时管理，不能通过原生参数替换。

`stream` 默认 `"auto"`，也支持布尔值。自动模式优先使用流式，仅在接口明确拒绝流式且没有内容输出时回退普通请求；不会因任意网络错误重复请求。

地址为普通 URL 字符串，不包含 Markdown 链接标记。`baseURL` 保留已有路径，仅去掉末尾斜杠，然后追加：

| 协议 | 对话 | 原生压缩 |
| --- | --- | --- |
| `openai-responses` | `/responses` | `/responses/compact` |
| `openai-chat` | `/chat/completions` | 通过同一对话地址生成摘要 |
| `anthropic` | `/messages` | 同一地址发送原生压缩参数 |

不自动追加 `/v1`。发现、对话和压缩复用相同 token、地址和当前模型，没有第二套压缩配置。

## 对话客户端

启动后输入模型编号，然后逐行输入任务。客户端打印流式文字、工具开始/结束和压缩状态。

```text
/image "/path/with spaces/screenshot.png"
这张图里有什么？
/cancel
/new
/quit
```

`/image` 附加图片到下一条消息，支持 PNG、JPEG、WebP，每张最多 4 MiB，每条消息最多 4 张。字节由客户端通过 socket 发送，服务不需要访问客户端文件路径。配置 `multimodal: false` 的模型明确拒绝图片。

执行中输入 `/cancel` 或按 Ctrl+C 可取消当前轮；空闲时 Ctrl+C 退出。`/new` 关闭当前会话并重新选模型。退出连接会取消正在运行的任务，但保留服务内存中的会话；记下启动时打印的 ID 后可以重连：

```sh
bun run client --session SESSION_ID
```

服务重启后所有会话消失。文件修改是实际磁盘操作，会保留。

## 工具与运行行为

四个工具为 `read`、`write`、`edit`、`exec`。查找、目录操作、删除和运行其他程序都交给 `exec`。修改使用唯一精确文本匹配，避免不明确地修改多个位置。

工具使用服务进程权限自主执行。服务向模型提供真实 OS、架构、工作目录和 shell。macOS/Linux 使用 `/bin/sh`；Windows 使用 `%ComSpec%` 或 `cmd.exe`，并设置 UTF-8 code page。Bun 不会把一种 shell 的命令翻译成另一种；模型根据环境选择语法。每次 exec 独立启动，`cd` 不影响后续调用。

工具输出有 64 KiB 上限并标记截断；exec 默认 120 秒超时，可在工具参数中调整。取消会终止正常进程树；主动脱离的守护进程不保证受该树控制。

同一会话只运行一轮，不排队；不同会话可独立运行。模型一次返回多个工具时依次执行。取消后，已完成的工具及其结果保留，未完成调用补齐取消结果，避免恢复时重复已发生的操作。

上下文达到有效输入预算的 75% 时自动压缩，先预留输出空间。优先原生压缩，明确不支持时回退当前模型生成的交接摘要。压缩只在完整工具交换后执行，失败保留原历史。通用摘要重建上下文，保留当前用户请求及其原图，不拼接旧的签名推理块。原生推理与图片 base64 不按普通文本长度估算 token。

## Socket 协议

macOS/Linux 使用临时目录中的 Unix Socket，Windows 使用 named pipe。默认名称由用户与工作目录确定。服务和客户端可以通过 `--socket` 指定相同端点。

每行一个 UTF-8 JSON 对象，单帧上限 24 MiB：

```json
{"id":"1","method":"models.list","params":{}}
{"id":"2","method":"session.create","params":{"provider":"main","model":"your-model"}}
{"id":"3","method":"session.prompt","params":{"sessionId":"...","text":"读取 README"}}
```

最终响应为 `{ "id": "3", "result": ... }` 或 `{ "id": "3", "error": { "code": "...", "message": "..." } }`。同一请求期间可能收到 `{ "id": "3", "event": "text", "data": { "text": "..." } }`，以及 `tool_start`、`tool_end`、`compacting`、`compacted`、`compaction_failed` 事件。

方法还有 `session.cancel`、`session.close`，参数均包含 `sessionId`。`session.create` 传入已有 `sessionId` 可重新附着并读取会话信息；新建时可选 `cwd`。`session.prompt` 的 `images` 为 `{ "mime": "image/png", "data": "base64..." }` 数组。

## 构建和测试

```sh
bun run typecheck
bun test
bun run build
bun run test/binary-smoke.ts
```

产物为 `dist/flyflor`（Windows 为 `.exe`）。复制到其他目录后，在工作目录放置 `.flyflor/config.jsonc` 即可运行；也可使用 `--config /path/config.jsonc`。

构建不自动加载 `.env` 或 `bunfig.toml`，不内嵌 API key。二进制包含 Bun runtime，但 shell、git、Python 等外部程序仍来自目标机器。

CI 在 macOS、Linux、Windows 分别执行类型检查、测试、原生编译，以及在仓库外且 PATH 不含 Bun/Node 的二进制工具循环验证。本地测试使用模拟模型服务，不需要真实 API key；真实供应商可通过修改配置后运行客户端验证。
