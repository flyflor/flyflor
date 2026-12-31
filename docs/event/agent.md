# 主回合及子任务 · agent · v1

用 agent 分组、parent 建树。公开文本按 sequence 追加，子任务摘要放入对应卡片。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## agent.turn.started

business · v1 · 开始 · 处理一次用户请求。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `images` | `number` | 是 | 附件张数，0 至 4，非负整数 |

```json
{
  "version": 1,
  "id": 77,
  "at": 1798632000077,
  "name": "agent.turn.started",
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
    "images": 0
  }
}
```

## agent.turn.finished

business · v1 · 完成 · 处理一次用户请求。前置事件为 agent.turn.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `calls` | `number` | 是 | 模型次数，model.call.finished 为提出的工具调用数，压缩阶段为摘要调用数，非负整数 |
| `input` | `number` | 是 | 已上报的输入 token 数，非负整数 |
| `output` | `number` | 是 | 已上报的输出 token 数，非负整数 |
| `unknown` | `number` | 是 | 缺少用量的调用数，非负整数 |
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 78,
  "at": 1798632000078,
  "name": "agent.turn.finished",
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
    "calls": 1,
    "input": 120,
    "output": 8,
    "unknown": 0,
    "bytes": 6,
    "ms": 24
  }
}
```

## agent.turn.failed

business · v1 · 失败 · 处理一次用户请求。前置事件为 agent.turn.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 79,
  "at": 1798632000079,
  "name": "agent.turn.failed",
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

## agent.turn.cancelled

business · v1 · 取消 · 处理一次用户请求。前置事件为 agent.turn.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 80,
  "at": 1798632000080,
  "name": "agent.turn.cancelled",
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

## agent.child.started

business · v1 · 开始 · 执行一个独立子任务。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `index` | `number` | 是 | 输入位置，从 0 开始，非负整数 |
| `task` | `string` | 是 | 分配给子任务的脱敏描述，最多 8192 个代码单元 |
| `cwd` | `string` | 是 | 本次操作的绝对工作目录，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 81,
  "at": 1798632000081,
  "name": "agent.child.started",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "70000000-0000-4000-8000-000000000007",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "index": 0,
    "task": "检查目录",
    "cwd": "/work"
  }
}
```

## agent.child.finished

business · v1 · 完成 · 执行一个独立子任务。前置事件为 agent.child.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `summary` | `string` | 是 | 公开子任务摘要，最多 8192 个代码单元 |
| `truncated` | `boolean` | 是 | 是否超过保留上限。子任务表示单项摘要被缩短，工具结果包括汇总数组超限或其中的子摘要已缩短 |
| `calls` | `number` | 是 | 模型次数，model.call.finished 为提出的工具调用数，压缩阶段为摘要调用数，非负整数 |
| `input` | `number` | 是 | 已上报的输入 token 数，非负整数 |
| `output` | `number` | 是 | 已上报的输出 token 数，非负整数 |
| `unknown` | `number` | 是 | 缺少用量的调用数，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 82,
  "at": 1798632000082,
  "name": "agent.child.finished",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "70000000-0000-4000-8000-000000000007",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "summary": "已完成目录检查。",
    "truncated": false,
    "calls": 1,
    "input": 120,
    "output": 8,
    "unknown": 0,
    "ms": 24
  }
}
```

## agent.child.failed

business · v1 · 失败 · 执行一个独立子任务。前置事件为 agent.child.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 83,
  "at": 1798632000083,
  "name": "agent.child.failed",
  "level": "error",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "70000000-0000-4000-8000-000000000007",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "FAILED",
    "message": "Operation failed"
  }
}
```

## agent.child.cancelled

business · v1 · 取消 · 执行一个独立子任务。前置事件为 agent.child.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 84,
  "at": 1798632000084,
  "name": "agent.child.cancelled",
  "level": "warn",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "70000000-0000-4000-8000-000000000007",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24,
    "code": "CANCELLED",
    "message": "Cancelled"
  }
}
```

## agent.text.started

business · v1 · 开始 · 呈现一段主模型公开回复。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `round` | `number` | 是 | 本轮序号，从 1 开始，非负整数 |

```json
{
  "version": 1,
  "id": 85,
  "at": 1798632000085,
  "name": "agent.text.started",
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
    "round": 1
  }
}
```

## agent.text.finished

business · v1 · 完成 · 呈现一段主模型公开回复。前置事件为 agent.text.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 86,
  "at": 1798632000086,
  "name": "agent.text.finished",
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

## agent.text.failed

business · v1 · 失败 · 呈现一段主模型公开回复。前置事件为 agent.text.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 87,
  "at": 1798632000087,
  "name": "agent.text.failed",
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

## agent.text.cancelled

business · v1 · 取消 · 呈现一段主模型公开回复。前置事件为 agent.text.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 88,
  "at": 1798632000088,
  "name": "agent.text.cancelled",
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

## agent.turn.progress

business · v1 · 状态或增量 · 开始下一轮推理。发生在 agent.turn 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `round` | `number` | 是 | 本轮序号，从 1 开始，非负整数 |

```json
{
  "version": 1,
  "id": 166,
  "at": 1798632000166,
  "name": "agent.turn.progress",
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
    "round": 1
  }
}
```

## agent.turn.cancelling

business · v1 · 状态或增量 · 已请求取消当前回合。发生在 agent.turn 的执行期间，等待所属操作终态。

data 为空对象。

```json
{
  "version": 1,
  "id": 167,
  "at": 1798632000167,
  "name": "agent.turn.cancelling",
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

## agent.child.partial

business · v1 · 状态或增量 · 子任务在已有模型用量后失败或取消，记录截至终止时可核对的用量。发生在 agent.child 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `calls` | `number` | 是 | 模型次数，model.call.finished 为提出的工具调用数，压缩阶段为摘要调用数，非负整数 |
| `input` | `number` | 是 | 已上报的输入 token 数，非负整数 |
| `output` | `number` | 是 | 已上报的输出 token 数，非负整数 |
| `unknown` | `number` | 是 | 缺少用量的调用数，非负整数 |

```json
{
  "version": 1,
  "id": 168,
  "at": 1798632000168,
  "name": "agent.child.partial",
  "level": "info",
  "layer": "business",
  "scope": "session",
  "session": "20000000-0000-4000-8000-000000000002",
  "request": "r1",
  "turn": "30000000-0000-4000-8000-000000000003",
  "agent": "70000000-0000-4000-8000-000000000007",
  "parent": "60000000-0000-4000-8000-000000000006",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "calls": 1,
    "input": 120,
    "output": 8,
    "unknown": 0
  }
}
```

## agent.text.delta

business · v1 · 状态或增量 · 追加公开文本。发生在 agent.text 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `sequence` | `number` | 是 | 本操作内从 0 起递增，命令两个流共享，非负整数 |
| `text` | `string` | 是 | 可直接追加的脱敏文本，每段最多 4096 个 UTF-16 代码单元，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 169,
  "at": 1798632000169,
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
```
