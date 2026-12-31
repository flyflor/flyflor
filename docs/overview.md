# Flyflor 客户端手册

第一次接入请从 [快速开始](client/quickstart.md) 阅读。桌面应用需要能够启动本机进程并建立回环 WebSocket。服务仅授权本机用户，不能作为公共远程执行端点。

| 需求 | 公开入口 |
|---|---|
| 握手、认证、版本解析 | [连接](client/connection.md) · [版本](protocol/version.md) |
| 输入、图片、取消、重置 | [会话](client/conversation.md) · [方法](protocol/method.md) |
| 公开回复、命令输出 | [增量](client/streaming.md) · [消息](protocol/message.md) |
| 展示回合和并行任务 | [执行树](client/timeline.md) · [事件字典](event/overview.md) |
| 订阅、去重、补齐 | [回放](client/replay.md) · [恢复](client/recovery.md) |
| 错误和容量 | [错误码](protocol/error.md) · [限制](protocol/limits.md) |
| 静态类型与运行时校验 | [TypeScript](protocol/types.ts) · [JSON Schema](protocol/schema.json) |
| Vue 3 与访问密码 | [Web 客户端](client/web.md) · [独立包安装](client/package.md) |
| 离线判断与选型 | [本机对照](decision.md) |
| 可独立运行的消费者 | [Client](../example/client.ts) |

JSON Schema 使用 Draft 7。根可以校验启动描述、裸事件或五种帧。按方法严格校验时使用 definitions 下的 request.chat.start、response.chat.start 等节点。result 本身不携带 method，接收方必须保存请求 id 对应的方法。
