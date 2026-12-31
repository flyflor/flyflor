# 模型服务 · model · v1

单次用量按 model.call 的 span 计一次，避免与回合总计重复累加。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## model.describe.started

diagnostic · v1 · 开始 · 解析模型协议与上下文信息。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `model` | `string` | 是 | 模型标识，不包括凭据，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 89,
  "at": 1798632000089,
  "name": "model.describe.started",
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
    "model": "demo"
  }
}
```

## model.describe.finished

diagnostic · v1 · 完成 · 解析模型协议与上下文信息。前置事件为 model.describe.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `protocol` | `string` | 是 | 模型协议 openai 或 anthropic，最多 8192 个代码单元 |
| `source` | `string` | 是 | 元数据来源和配置覆盖情况，最多 8192 个代码单元 |
| `displayName` | `string \| null` | 是 | 供应商公开名称，最多 128 个 UTF-16 代码单元，缺失或不适合显示时为 null。调用仍使用 started 中的 model |
| `overrides` | `Array<string>` | 是 | 配置明确覆盖的字段名，可能为 contextWindow、maxInputTokens、maxOutputTokens、modalities。未覆盖时为空数组 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 90,
  "at": 1798632000090,
  "name": "model.describe.finished",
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
    "protocol": "openai",
    "source": "provider + config",
    "displayName": "Demo Flash",
    "overrides": [
      "maxOutputTokens",
      "modalities"
    ],
    "ms": 24
  }
}
```

## model.describe.failed

diagnostic · v1 · 失败 · 解析模型协议与上下文信息。前置事件为 model.describe.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 91,
  "at": 1798632000091,
  "name": "model.describe.failed",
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

## model.describe.cancelled

diagnostic · v1 · 取消 · 解析模型协议与上下文信息。前置事件为 model.describe.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 92,
  "at": 1798632000092,
  "name": "model.describe.cancelled",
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

## model.metadata.started

diagnostic · v1 · 开始 · 向供应商请求模型元数据。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `kind` | `string` | 是 | tasks 或 decisions，元数据为 get 或 list，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 93,
  "at": 1798632000093,
  "name": "model.metadata.started",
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
    "kind": "get"
  }
}
```

## model.metadata.finished

diagnostic · v1 · 完成 · 向供应商请求模型元数据。前置事件为 model.metadata.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `status` | `number` | 是 | HTTP 响应状态码，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 94,
  "at": 1798632000094,
  "name": "model.metadata.finished",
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
    "status": 200,
    "ms": 24
  }
}
```

## model.metadata.failed

diagnostic · v1 · 失败 · 向供应商请求模型元数据。前置事件为 model.metadata.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 95,
  "at": 1798632000095,
  "name": "model.metadata.failed",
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

## model.metadata.cancelled

diagnostic · v1 · 取消 · 向供应商请求模型元数据。前置事件为 model.metadata.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 96,
  "at": 1798632000096,
  "name": "model.metadata.cancelled",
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

## model.call.started

business · v1 · 开始 · 执行一次模型生成。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `model` | `string` | 是 | 模型标识，不包括凭据，最多 8192 个代码单元 |
| `role` | `string` | 是 | main、child 或 summary，最多 8192 个代码单元 |
| `messages` | `number` | 是 | 消息条数，非负整数 |

```json
{
  "version": 1,
  "id": 97,
  "at": 1798632000097,
  "name": "model.call.started",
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
    "model": "demo",
    "role": "main",
    "messages": 2
  }
}
```

## model.call.finished

business · v1 · 完成 · 执行一次模型生成。前置事件为 model.call.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `calls` | `number` | 是 | 模型次数，model.call.finished 为提出的工具调用数，压缩阶段为摘要调用数，非负整数 |
| `stop` | `string` | 是 | 供应商停止原因，缺失为空串，最多 8192 个代码单元 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 98,
  "at": 1798632000098,
  "name": "model.call.finished",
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
    "calls": 1,
    "stop": "stop",
    "ms": 24
  }
}
```

## model.call.failed

business · v1 · 失败 · 执行一次模型生成。前置事件为 model.call.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 99,
  "at": 1798632000099,
  "name": "model.call.failed",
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

## model.call.cancelled

business · v1 · 取消 · 执行一次模型生成。前置事件为 model.call.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 100,
  "at": 1798632000100,
  "name": "model.call.cancelled",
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

## model.cache

diagnostic · v1 · 状态或增量 · 查询供应商元数据缓存。发生在 model.describe 或 socket.request 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `hit` | `boolean` | 是 | 是否命中缓存 |

```json
{
  "version": 1,
  "id": 170,
  "at": 1798632000170,
  "name": "model.cache",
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
    "hit": false
  }
}
```

## model.usage

business · v1 · 状态或增量 · 记录本次模型调用的实际用量。发生在 model.call 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `input` | `number` | 是 | 已上报的输入 token 数，非负整数 |
| `output` | `number` | 是 | 已上报的输出 token 数，非负整数 |
| `known` | `boolean` | 是 | 供应商是否提供了 usage |

```json
{
  "version": 1,
  "id": 171,
  "at": 1798632000171,
  "name": "model.usage",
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
    "input": 120,
    "output": 8,
    "known": true
  }
}
```
