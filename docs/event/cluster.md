# 批量调度 · cluster · v1

按 index 占位，分配后关联 child。不同子任务可交错，完成次序与输入次序独立。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## cluster.run.started

business · v1 · 开始 · 提交一批子任务或本地判断。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `kind` | `string` | 是 | tasks 或 decisions，元数据为 get 或 list，最多 8192 个代码单元 |
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |

```json
{
  "version": 1,
  "id": 109,
  "at": 1798632000109,
  "name": "cluster.run.started",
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
    "kind": "tasks",
    "count": 2
  }
}
```

## cluster.run.finished

business · v1 · 完成 · 提交一批子任务或本地判断。前置事件为 cluster.run.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `count` | `number` | 是 | 对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数，非负整数 |
| `errors` | `number` | 是 | 失败子任务数，非负整数 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 110,
  "at": 1798632000110,
  "name": "cluster.run.finished",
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
    "ms": 24
  }
}
```

## cluster.run.failed

business · v1 · 失败 · 提交一批子任务或本地判断。前置事件为 cluster.run.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 111,
  "at": 1798632000111,
  "name": "cluster.run.failed",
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

## cluster.run.cancelled

business · v1 · 取消 · 提交一批子任务或本地判断。前置事件为 cluster.run.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 112,
  "at": 1798632000112,
  "name": "cluster.run.cancelled",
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

## cluster.queued

business · v1 · 状态或增量 · 子任务进入队列。发生在 cluster.run 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `index` | `number` | 是 | 输入位置，从 0 开始，非负整数 |

```json
{
  "version": 1,
  "id": 176,
  "at": 1798632000176,
  "name": "cluster.queued",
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
    "index": 0
  }
}
```

## cluster.assigned

business · v1 · 状态或增量 · 分配一个子 Agent。发生在 cluster.run 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `index` | `number` | 是 | 输入位置，从 0 开始，非负整数 |
| `child` | `string` | 是 | 新分配的 Agent UUID，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 177,
  "at": 1798632000177,
  "name": "cluster.assigned",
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
    "child": "70000000-0000-4000-8000-000000000007"
  }
}
```
