# 上下文管理 · context · v1

展示压缩前后大小和归档位置。rollback 表示未提交副本，已生成的归档可能保留。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## context.compact.started

business · v1 · 开始 · 压缩上下文副本。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `before` | `number` | 是 | 操作前估计 token 数，非负整数 |
| `target` | `number` | 是 | 目标 token 数，非负整数 |

```json
{
  "version": 1,
  "id": 125,
  "at": 1798632000125,
  "name": "context.compact.started",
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
    "before": 850,
    "target": 600
  }
}
```

## context.compact.finished

business · v1 · 完成 · 压缩上下文副本。前置事件为 context.compact.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `after` | `number` | 是 | 操作后估计 token 数，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 126,
  "at": 1798632000126,
  "name": "context.compact.finished",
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
    "after": 430,
    "ms": 24
  }
}
```

## context.compact.failed

business · v1 · 失败 · 压缩上下文副本。前置事件为 context.compact.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 127,
  "at": 1798632000127,
  "name": "context.compact.failed",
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

## context.compact.cancelled

business · v1 · 取消 · 压缩上下文副本。前置事件为 context.compact.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 128,
  "at": 1798632000128,
  "name": "context.compact.cancelled",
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

## context.exchange.started

business · v1 · 开始 · 合并长回合中已完整结束的工具交换。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |

```json
{
  "version": 1,
  "id": 129,
  "at": 1798632000129,
  "name": "context.exchange.started",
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

## context.exchange.finished

business · v1 · 完成 · 合并长回合中已完整结束的工具交换。前置事件为 context.exchange.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 130,
  "at": 1798632000130,
  "name": "context.exchange.finished",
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
    "ms": 24
  }
}
```

## context.exchange.failed

business · v1 · 失败 · 合并长回合中已完整结束的工具交换。前置事件为 context.exchange.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 131,
  "at": 1798632000131,
  "name": "context.exchange.failed",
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

## context.exchange.cancelled

business · v1 · 取消 · 合并长回合中已完整结束的工具交换。前置事件为 context.exchange.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 132,
  "at": 1798632000132,
  "name": "context.exchange.cancelled",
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

## context.archive.started

business · v1 · 开始 · 在本地归档工具结果。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |

```json
{
  "version": 1,
  "id": 133,
  "at": 1798632000133,
  "name": "context.archive.started",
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
    "bytes": 6
  }
}
```

## context.archive.finished

business · v1 · 完成 · 在本地归档工具结果。前置事件为 context.archive.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `artifact` | `string` | 是 | 本地归档路径，最多 8192 个代码单元 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 134,
  "at": 1798632000134,
  "name": "context.archive.finished",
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
    "artifact": "/app/artifacts/run/item.json",
    "ms": 24
  }
}
```

## context.archive.failed

business · v1 · 失败 · 在本地归档工具结果。前置事件为 context.archive.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 135,
  "at": 1798632000135,
  "name": "context.archive.failed",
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

## context.archive.cancelled

business · v1 · 取消 · 在本地归档工具结果。前置事件为 context.archive.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 136,
  "at": 1798632000136,
  "name": "context.archive.cancelled",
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

## context.estimate

diagnostic · v1 · 状态或增量 · 估计请求的上下文大小。发生在 agent.turn 或 agent.child 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `tokens` | `number` | 是 | 估计输入 token 数，非负整数 |
| `limit` | `number` | 是 | exec 为原始字节上限，context 为输入 token 上限，非负整数 |

```json
{
  "version": 1,
  "id": 179,
  "at": 1798632000179,
  "name": "context.estimate",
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
    "tokens": 850,
    "limit": 1000
  }
}
```

## context.capacity

business · v1 · 状态或增量 · 消息与工具定义超过字节上限，即使尚未达到 token 触发水位也进行压缩。发生在 context.compact 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `byteLimit` | `number` | 是 | messages 与 tools 组成的 JSON 对象上限，固定为 8000000 字节，压缩后仍超限则回滚并结束本次请求，非负整数 |

```json
{
  "version": 1,
  "id": 180,
  "at": 1798632000180,
  "name": "context.capacity",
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
    "bytes": 8005200,
    "byteLimit": 8000000
  }
}
```

## context.calibration

diagnostic · v1 · 状态或增量 · 用实际输入更新估算系数。发生在 agent.turn 或 agent.child 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ratio` | `number` | 是 | 估算的每 token 字节数，1.5 至 6 |

```json
{
  "version": 1,
  "id": 181,
  "at": 1798632000181,
  "name": "context.calibration",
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
    "ratio": 3
  }
}
```

## context.summarizer

diagnostic · v1 · 状态或增量 · 本次压缩首次出现可摘要的候选，已确定摘要模型和独立容量，候选超限时不会发起生成。发生在 context.compact 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `model` | `string` | 是 | 模型标识，不包括凭据，最多 8192 个代码单元 |
| `limit` | `number` | 是 | exec 为原始字节上限，context 为输入 token 上限，非负整数 |
| `outputLimit` | `number` | 是 | 本次摘要请求允许的最大输出 token 数，取已知模型限额与配置的摘要上限中较小者，非负整数 |

```json
{
  "version": 1,
  "id": 182,
  "at": 1798632000182,
  "name": "context.summarizer",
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
    "model": "demo",
    "limit": 120000,
    "outputLimit": 512
  }
}
```

## context.skipped

diagnostic · v1 · 状态或增量 · L3 退出时汇总本次检查后原位保留的候选，有跳过项才发布一次。可继续处理后面的完整交换。发生在 context.compact 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `oversized` | `number` | 是 | 因单独超过摘要输入上限而跳过的旧回合或完整工具组数。每组只计一次，不消耗生成次数，非负整数 |
| `unchanged` | `number` | 是 | 因摘要没有缩小原文而保留的旧回合或完整工具组数。一次生成可能覆盖多组，不代表模型调用次数，非负整数 |

```json
{
  "version": 1,
  "id": 183,
  "at": 1798632000183,
  "name": "context.skipped",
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
    "oversized": 1,
    "unchanged": 0
  }
}
```

## context.preview

business · v1 · 状态或增量 · L1 将一条工具观察缩为首尾预览或逐项子任务预览，记录是否暂存原文供后续归档。发生在 context.compact 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `visible` | `number` | 是 | 替换后整条预览的 UTF-8 字节数，包含首尾片段与省略说明，非负整数 |
| `retained` | `boolean` | 是 | 是否为后续 L2 暂存此工具观察的原文。只有压缩提交后生效，不保证最终写入磁盘 |

```json
{
  "version": 1,
  "id": 184,
  "at": 1798632000184,
  "name": "context.preview",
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
    "bytes": 24000,
    "visible": 1310,
    "retained": true
  }
}
```

## context.batch

business · v1 · 状态或增量 · L2 写入子任务归档后，按原顺序为全部分支生成合计不超过 512 字节的预览，等待压缩提交。发生在 context.archive 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |
| `errors` | `number` | 是 | 失败子任务数，非负整数 |
| `previewBytes` | `number` | 是 | 子任务预览数组序列化为 JSON 后的 UTF-8 字节数，最多 512，不含归档路径，非负整数 |

```json
{
  "version": 1,
  "id": 185,
  "at": 1798632000185,
  "name": "context.batch",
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
    "errors": 0,
    "previewBytes": 384
  }
}
```

## context.memory

business · v1 · 状态或增量 · 生成了更短的历史记录，统计保留的原文片段，等待压缩提交。发生在 context.compact 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `folded` | `boolean` | 是 | 是否由 L4 合并连续记忆生成。false 表示 L3 段摘要或工具交换摘要 |

```json
{
  "version": 1,
  "id": 186,
  "at": 1798632000186,
  "name": "context.memory",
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
    "bytes": 6,
    "folded": true
  }
}
```

## context.stage

business · v1 · 状态或增量 · 完成一级压缩。发生在 context.compact 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `stage` | `"l1" \| "l2" \| "l3" \| "l4"` | 是 | 本次压缩等级 l1、l2、l3 或 l4 |
| `before` | `number` | 是 | 操作前估计 token 数，非负整数 |
| `after` | `number` | 是 | 操作后估计 token 数，非负整数 |
| `calls` | `number` | 是 | 模型次数，model.call.finished 为提出的工具调用数，压缩阶段为摘要调用数，非负整数 |

```json
{
  "version": 1,
  "id": 187,
  "at": 1798632000187,
  "name": "context.stage",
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
    "stage": "l1",
    "before": 850,
    "after": 430,
    "calls": 1
  }
}
```

## context.rollback

business · v1 · 状态或增量 · 放弃本次压缩产生的历史副本。发生在 context.compact 的执行期间，等待所属操作终态。

data 为空对象。

```json
{
  "version": 1,
  "id": 188,
  "at": 1798632000188,
  "name": "context.rollback",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "40000000-0000-4000-8000-000000000004",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```
