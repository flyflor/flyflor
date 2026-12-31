# 消息与关联

每个 WebSocket 帧承载一个 JSON 对象。request 包含非空 id、method 与可选 params 和 trace。id 在同一连接活动期间唯一。trace 为 turn、span 和可选 parent，均是小写 UUID v4。客户端 span 作为服务端请求操作的外部父节点，客户端自行维护它和上级 parent 的关系。

每个可送达的请求有且只有一个 result 或 error。result.result 的类型由请求 method 决定。error.error 提供 code 和 message，无法关联时 id 为 null。断连时未收到响应的操作状态未知。

请求内 event.id 是请求字符串，event.event.id 是全局数字序号。notify.subscription 标识订阅。下面两帧只渲染一次。

```json
{
  "type": "event",
  "id": "r1",
  "event": {
    "version": 1,
    "id": 37,
    "at": 1798632000037,
    "name": "agent.text.delta",
    "level": "info",
    "layer": "business",
    "scope": "session",
    "session": "20000000-0000-4000-8000-000000000002",
    "request": "r1",
    "turn": "30000000-0000-4000-8000-000000000003",
    "agent": "40000000-0000-4000-8000-000000000004",
    "parent": "60000000-0000-4000-8000-000000000006",
    "span": "50000000-0000-4000-8000-000000000005",
    "data": {
      "sequence": 0,
      "text": "Ready."
    }
  }
}
```

```json
{
  "type": "notify",
  "subscription": "80000000-0000-4000-8000-000000000008",
  "event": {
    "version": 1,
    "id": 37,
    "at": 1798632000037,
    "name": "agent.text.delta",
    "level": "info",
    "layer": "business",
    "scope": "session",
    "session": "20000000-0000-4000-8000-000000000002",
    "request": "r1",
    "turn": "30000000-0000-4000-8000-000000000003",
    "agent": "40000000-0000-4000-8000-000000000004",
    "parent": "60000000-0000-4000-8000-000000000006",
    "span": "50000000-0000-4000-8000-000000000005",
    "data": {
      "sequence": 0,
      "text": "Ready."
    }
  }
}
```

[方法及成功、失败样例](method.md) · [错误](error.md) · [限制](limits.md) · [类型](types.ts) · [Schema](schema.json)
