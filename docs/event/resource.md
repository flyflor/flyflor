# 外置资源 · resource · v1

按路径与字节数显示，缺失或验证失败可展开查看错误。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## resource.read.started

diagnostic · v1 · 开始 · 定位并读取外置资源。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `resource` | `string` | 是 | 资源路径或标识，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 33,
  "at": 1798632000033,
  "name": "resource.read.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "resource": "prompts/system/core.md"
  }
}
```

## resource.read.finished

diagnostic · v1 · 完成 · 定位并读取外置资源。前置事件为 resource.read.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 34,
  "at": 1798632000034,
  "name": "resource.read.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "bytes": 6,
    "ms": 24
  }
}
```

## resource.read.failed

diagnostic · v1 · 失败 · 定位并读取外置资源。前置事件为 resource.read.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 35,
  "at": 1798632000035,
  "name": "resource.read.failed",
  "level": "error",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## resource.read.cancelled

diagnostic · v1 · 取消 · 定位并读取外置资源。前置事件为 resource.read.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 36,
  "at": 1798632000036,
  "name": "resource.read.cancelled",
  "level": "warn",
  "layer": "diagnostic",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## resource.image.started

business · v1 · 开始 · 读取对话附件。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `path` | `string` | 是 | 附件路径，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 37,
  "at": 1798632000037,
  "name": "resource.image.started",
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
    "path": "/work/logo.png"
  }
}
```

## resource.image.finished

business · v1 · 完成 · 读取对话附件。前置事件为 resource.image.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `mediaType` | `string` | 是 | 根据文件头确定的 MIME 类型，最多 8192 个代码单元 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 38,
  "at": 1798632000038,
  "name": "resource.image.finished",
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
    "bytes": 6,
    "mediaType": "image/png",
    "ms": 24
  }
}
```

## resource.image.failed

business · v1 · 失败 · 读取对话附件。前置事件为 resource.image.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 39,
  "at": 1798632000039,
  "name": "resource.image.failed",
  "level": "error",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## resource.image.cancelled

business · v1 · 取消 · 读取对话附件。前置事件为 resource.image.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 40,
  "at": 1798632000040,
  "name": "resource.image.cancelled",
  "level": "warn",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```
