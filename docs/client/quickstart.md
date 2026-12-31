# 最短接入路径

准备一个安装目录，包含 app、config.jsonc、prompts、runtime 和所选模型文件。模型 id 与凭据由用户配置。使用可信目录作为 cwd，模型可以在本机用户权限下执行命令。不要将服务暴露到公网。

从 [独立示例](../../example/client.ts) 复制入口、[Client 与 Timeline](../../example/connection.ts) 和 [启动器](../../example/launcher.ts)，并保留它对 [公开协议类型](../protocol/types.ts) 的导入。下面的调用会启动子进程并读取首行，关闭时只停止自己启动的进程。

```ts
import { launch } from './example/client'
import { homedir } from 'node:os'
import { join } from 'node:path'

const path = join(homedir(), '.flyflor', process.platform === 'win32' ? 'app.exe' : 'app')
const client = await launch([path], {
  cwd: process.cwd(),
  render(event) {
    if (event.name === 'agent.text.delta') process.stdout.write(event.data.text)
  },
})
try {
  await client.subscribe()
  const result = await client.call('chat.start', { text: '说明当前项目的用途' })
  const nodes = client.timeline.tree(result.turn)
  console.log(nodes.length, result.usage)
} finally {
  await client.dispose()
}
```

自己实现时，先在进程管道里读取 [启动描述](../protocol/version.md)，完成 [认证](connection.md)，再发送 [会话请求](conversation.md)。展示层请分别阅读 [增量](streaming.md)、[时间线](timeline.md) 和 [恢复](recovery.md)。

## 用命令行核对启动和关闭

在存在内核二进制的目录运行 `bun run client`。认证、订阅和首次回放完成后才开始读取标准输入。交互时用 `/tree` 查看当前时间线，`/stop` 请求中止回合并保留连接，`/exit` 有活动回合时先发出 chat.cancel，再关闭自己的连接和子进程。仅收到输入结束时会等待当前回合正常结束。回合进行中不接收新的聊天文本。

在支持 printf 的 Shell 中，以下命令会显示会话创建记录并退出。它不请求模型，也适用于输入已经写完的管道。

```sh
printf '/tree\n/exit\n' | bun run client
```
