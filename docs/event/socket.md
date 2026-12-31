# 传输与认证 · socket · v1

诊断页展示连接与请求状态。认证凭据不进入事件。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## socket.listen.started

diagnostic · v1 · 开始 · 监听本机 WebSocket。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

data 为空对象。

```json
{
  "version": 1,
  "id": 137,
  "at": 1798632000137,
  "name": "socket.listen.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```

## socket.listen.finished

diagnostic · v1 · 完成 · 监听本机 WebSocket。前置事件为 socket.listen.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `port` | `number` | 是 | 系统分配的回环端口，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 138,
  "at": 1798632000138,
  "name": "socket.listen.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "port": 51234,
    "ms": 24
  }
}
```

## socket.listen.failed

diagnostic · v1 · 失败 · 监听本机 WebSocket。前置事件为 socket.listen.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 139,
  "at": 1798632000139,
  "name": "socket.listen.failed",
  "level": "error",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## socket.listen.cancelled

diagnostic · v1 · 取消 · 监听本机 WebSocket。前置事件为 socket.listen.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 140,
  "at": 1798632000140,
  "name": "socket.listen.cancelled",
  "level": "warn",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## socket.auth.started

diagnostic · v1 · 开始 · 验证本机连接凭据。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

data 为空对象。

```json
{
  "version": 1,
  "id": 141,
  "at": 1798632000141,
  "name": "socket.auth.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```

## socket.auth.finished

diagnostic · v1 · 完成 · 验证本机连接凭据。前置事件为 socket.auth.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 142,
  "at": 1798632000142,
  "name": "socket.auth.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## socket.auth.failed

diagnostic · v1 · 失败 · 验证本机连接凭据。前置事件为 socket.auth.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 143,
  "at": 1798632000143,
  "name": "socket.auth.failed",
  "level": "error",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## socket.auth.cancelled

diagnostic · v1 · 取消 · 验证本机连接凭据。前置事件为 socket.auth.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 144,
  "at": 1798632000144,
  "name": "socket.auth.cancelled",
  "level": "warn",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## socket.request.started

diagnostic · v1 · 开始 · 处理一个协议请求。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `method` | `string` | 是 | 请求方法名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 145,
  "at": 1798632000145,
  "name": "socket.request.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "method": "chat.start"
  }
}
```

## socket.request.finished

diagnostic · v1 · 完成 · 处理一个协议请求。前置事件为 socket.request.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 146,
  "at": 1798632000146,
  "name": "socket.request.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "bytes": 6,
    "ms": 24
  }
}
```

## socket.request.failed

diagnostic · v1 · 失败 · 处理一个协议请求。前置事件为 socket.request.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 147,
  "at": 1798632000147,
  "name": "socket.request.failed",
  "level": "error",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## socket.request.cancelled

diagnostic · v1 · 取消 · 处理一个协议请求。前置事件为 socket.request.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 148,
  "at": 1798632000148,
  "name": "socket.request.cancelled",
  "level": "warn",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## socket.connected

diagnostic · v1 · 状态或增量 · 接受本机连接。由连接或投递状态变化触发，可独立到达。

data 为空对象。

```json
{
  "version": 1,
  "id": 189,
  "at": 1798632000189,
  "name": "socket.connected",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```

## socket.closed

diagnostic · v1 · 状态或增量 · 连接已关闭。由连接或投递状态变化触发，可独立到达。

data 为空对象。

```json
{
  "version": 1,
  "id": 190,
  "at": 1798632000190,
  "name": "socket.closed",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```

## socket.error

diagnostic · v1 · 状态或增量 · 协议错误或发送失败。由连接或投递状态变化触发，可独立到达。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 191,
  "at": 1798632000191,
  "name": "socket.error",
  "level": "error",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "code": "FAILED"
  }
}
```
