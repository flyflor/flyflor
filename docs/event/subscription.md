# 订阅与回放 · subscription · v1

保存 until 并分页，投递失败时将旧会话标记为中断。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## subscription.create.started

diagnostic · v1 · 开始 · 注册事件过滤器并固定回放上界。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `layers` | `Array<string>` | 是 | 过滤层列表 |

```json
{
  "version": 1,
  "id": 149,
  "at": 1798632000149,
  "name": "subscription.create.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "layers": [
      "business"
    ]
  }
}
```

## subscription.create.finished

diagnostic · v1 · 完成 · 注册事件过滤器并固定回放上界。前置事件为 subscription.create.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `subscription` | `string` | 是 | 当前连接的订阅 UUID，最多 8192 个代码单元 |
| `until` | `number` | 是 | 包含该编号的回放上界，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 150,
  "at": 1798632000150,
  "name": "subscription.create.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "subscription": "80000000-0000-4000-8000-000000000008",
    "until": 88,
    "ms": 24
  }
}
```

## subscription.create.failed

diagnostic · v1 · 失败 · 注册事件过滤器并固定回放上界。前置事件为 subscription.create.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 151,
  "at": 1798632000151,
  "name": "subscription.create.failed",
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

## subscription.create.cancelled

diagnostic · v1 · 取消 · 注册事件过滤器并固定回放上界。前置事件为 subscription.create.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 152,
  "at": 1798632000152,
  "name": "subscription.create.cancelled",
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

## subscription.replay.started

diagnostic · v1 · 开始 · 读取一页历史事件。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `since` | `number` | 是 | 排他起始游标，非负整数 |

```json
{
  "version": 1,
  "id": 153,
  "at": 1798632000153,
  "name": "subscription.replay.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "since": 0
  }
}
```

## subscription.replay.finished

diagnostic · v1 · 完成 · 读取一页历史事件。前置事件为 subscription.replay.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |
| `cursor` | `number` | 是 | 已扫描到的事件编号，非负整数 |
| `gap` | `boolean` | 是 | 请求区间可能已有历史丢失 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 154,
  "at": 1798632000154,
  "name": "subscription.replay.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "count": 2,
    "cursor": 88,
    "gap": false,
    "ms": 24
  }
}
```

## subscription.replay.failed

diagnostic · v1 · 失败 · 读取一页历史事件。前置事件为 subscription.replay.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 155,
  "at": 1798632000155,
  "name": "subscription.replay.failed",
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

## subscription.replay.cancelled

diagnostic · v1 · 取消 · 读取一页历史事件。前置事件为 subscription.replay.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 156,
  "at": 1798632000156,
  "name": "subscription.replay.cancelled",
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

## subscription.remove.started

diagnostic · v1 · 开始 · 注销当前连接的订阅。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `subscription` | `string` | 是 | 当前连接的订阅 UUID，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 157,
  "at": 1798632000157,
  "name": "subscription.remove.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "subscription": "80000000-0000-4000-8000-000000000008"
  }
}
```

## subscription.remove.finished

diagnostic · v1 · 完成 · 注销当前连接的订阅。前置事件为 subscription.remove.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `removed` | `boolean` | 是 | 是否找到订阅并删除 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 158,
  "at": 1798632000158,
  "name": "subscription.remove.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "removed": true,
    "ms": 24
  }
}
```

## subscription.remove.failed

diagnostic · v1 · 失败 · 注销当前连接的订阅。前置事件为 subscription.remove.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 159,
  "at": 1798632000159,
  "name": "subscription.remove.failed",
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

## subscription.remove.cancelled

diagnostic · v1 · 取消 · 注销当前连接的订阅。前置事件为 subscription.remove.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 160,
  "at": 1798632000160,
  "name": "subscription.remove.cancelled",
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

## subscription.delivery

diagnostic · v1 · 状态或增量 · 订阅投递失败并停止连接。由连接或投递状态变化触发，可独立到达。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `subscription` | `string` | 是 | 当前连接的订阅 UUID，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 192,
  "at": 1798632000192,
  "name": "subscription.delivery",
  "level": "error",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "subscription": "80000000-0000-4000-8000-000000000008"
  }
}
```
