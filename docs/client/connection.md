# 启动和认证

1. 选择用户信任的项目目录作为子进程 cwd，通过本地进程 API 启动 app --serve，并保留进程句柄。只读取 stdout 第一行，按换行划分，单次读取可能不足一行。首行前退出视为启动失败。
2. 将首行按 [启动格式](../protocol/version.md) 解析。匹配协议主版本，确认 url 是 ws://127.0.0.1 的 /socket。不要把含 token 的首行写入日志、命令参数、浏览器地址或会话记录。
3. 建立 WebSocket，先安装消息、错误和关闭处理器。打开后发送 authenticate。token 为本次启动的随机凭据。同一实例可以有多个连接，但各自获得独立 session。
4. 检查返回的 authenticated、instance 和 session，只有 instance 与启动描述一致才继续。以请求 id 关联 Promise。实例 UUID 不提供访问权限。
5. 注册实时订阅并补齐 [历史](replay.md)。关闭自己创建的子进程之前先关闭连接。连接已有内核时不停止它。

```ts
const client = await Client.connect(descriptor, renderEvent)
const session = await client.session
client.closed.then(() => clearPending(session))
```

认证没有自动超时。认证错误、重复 id 和拥塞均可能导致断开，详见 [协议错误](../protocol/error.md)。
