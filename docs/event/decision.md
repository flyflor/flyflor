# 离线建议 · decision · v1

并排展示 options 和 probabilities。不确定时保留空选择，让主模型决定是否向用户提问。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## decision.load.started

business · v1 · 开始 · 在本机加载分词器和推理会话。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `model` | `string` | 是 | 模型标识，不包括凭据，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 113,
  "at": 1798632000113,
  "name": "decision.load.started",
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
    "model": "demo"
  }
}
```

## decision.load.finished

business · v1 · 完成 · 在本机加载分词器和推理会话。前置事件为 decision.load.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `threads` | `number` | 是 | CPU 线程数，1 至 16，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 114,
  "at": 1798632000114,
  "name": "decision.load.finished",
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
    "threads": 2,
    "ms": 24
  }
}
```

## decision.load.failed

business · v1 · 失败 · 在本机加载分词器和推理会话。前置事件为 decision.load.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 115,
  "at": 1798632000115,
  "name": "decision.load.failed",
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

## decision.load.cancelled

business · v1 · 取消 · 在本机加载分词器和推理会话。前置事件为 decision.load.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 116,
  "at": 1798632000116,
  "name": "decision.load.cancelled",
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

## decision.infer.started

business · v1 · 开始 · 批量进行离线判断。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |

```json
{
  "version": 1,
  "id": 117,
  "at": 1798632000117,
  "name": "decision.infer.started",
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
    "count": 2
  }
}
```

## decision.infer.finished

business · v1 · 完成 · 批量进行离线判断。前置事件为 decision.infer.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |
| `uncertain` | `number` | 是 | 最大概率小于配置阈值，批量终态为不确定项数，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 118,
  "at": 1798632000118,
  "name": "decision.infer.finished",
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
    "count": 2,
    "uncertain": 0,
    "ms": 24
  }
}
```

## decision.infer.failed

business · v1 · 失败 · 批量进行离线判断。前置事件为 decision.infer.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 119,
  "at": 1798632000119,
  "name": "decision.infer.failed",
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

## decision.infer.cancelled

business · v1 · 取消 · 批量进行离线判断。前置事件为 decision.infer.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 120,
  "at": 1798632000120,
  "name": "decision.infer.cancelled",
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

## decision.unload.started

diagnostic · v1 · 开始 · 释放本地推理资源。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

data 为空对象。

```json
{
  "version": 1,
  "id": 121,
  "at": 1798632000121,
  "name": "decision.unload.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```

## decision.unload.finished

diagnostic · v1 · 完成 · 释放本地推理资源。前置事件为 decision.unload.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 122,
  "at": 1798632000122,
  "name": "decision.unload.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## decision.unload.failed

diagnostic · v1 · 失败 · 释放本地推理资源。前置事件为 decision.unload.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 123,
  "at": 1798632000123,
  "name": "decision.unload.failed",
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

## decision.unload.cancelled

diagnostic · v1 · 取消 · 释放本地推理资源。前置事件为 decision.unload.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 124,
  "at": 1798632000124,
  "name": "decision.unload.cancelled",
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

## decision.result

business · v1 · 状态或增量 · 返回单个建议与归一化候选概率。发生在 decision.infer 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `index` | `number` | 是 | 输入位置，从 0 开始，非负整数 |
| `choice` | `string \| null` | 是 | 选中标签，低于阈值时为 null |
| `options` | `Array<string>` | 是 | 候选标签，2 至 10 项，顺序与概率相同 |
| `probabilities` | `Array<number>` | 是 | 候选概率，单项 0 至 1，总和约为 1 |
| `uncertain` | `boolean` | 是 | 最大概率小于配置阈值，批量终态为不确定项数 |

```json
{
  "version": 1,
  "id": 178,
  "at": 1798632000178,
  "name": "decision.result",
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
    "index": 0,
    "choice": "A",
    "options": [
      "A",
      "B"
    ],
    "probabilities": [
      0.83,
      0.17
    ],
    "uncertain": false
  }
}
```
