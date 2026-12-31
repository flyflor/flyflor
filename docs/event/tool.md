# 工具调用 · tool · v1

显示工具名和结果预览。错误由模型读取，不要据此自动执行命令。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## tool.call.started

business · v1 · 开始 · 校验并执行模型工具调用。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `tool` | `string` | 是 | 模型返回的工具名，最多 8192 个代码单元 |
| `call` | `string` | 是 | 供应商调用标识，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 101,
  "at": 1798632000101,
  "name": "tool.call.started",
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
    "tool": "exec",
    "call": "call1"
  }
}
```

## tool.call.finished

business · v1 · 完成 · 校验并执行模型工具调用。前置事件为 tool.call.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `bytes` | `number` | 是 | UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节，非负整数 |
| `truncated` | `boolean` | 是 | 是否超过保留上限。子任务表示单项摘要被缩短，工具结果包括汇总数组超限或其中的子摘要已缩短 |
| `preview` | `string` | 是 | 工具观察的脱敏前部，最多 4096 个代码单元，最多 8192 个代码单元 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 102,
  "at": 1798632000102,
  "name": "tool.call.finished",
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
    "truncated": false,
    "preview": "{\"exitCode\":0}",
    "ms": 24
  }
}
```

## tool.call.failed

business · v1 · 失败 · 校验并执行模型工具调用。前置事件为 tool.call.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 103,
  "at": 1798632000103,
  "name": "tool.call.failed",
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

## tool.call.cancelled

business · v1 · 取消 · 校验并执行模型工具调用。前置事件为 tool.call.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 104,
  "at": 1798632000104,
  "name": "tool.call.cancelled",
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

## tool.available

business · v1 · 状态或增量 · 本次模型请求可用的工具。发生在 agent.turn 或 agent.child 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `tools` | `Array<string>` | 是 | 可调用工具名，子任务只有 exec |

```json
{
  "version": 1,
  "id": 172,
  "at": 1798632000172,
  "name": "tool.available",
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
    "tools": [
      "exec",
      "cluster"
    ]
  }
}
```

## tool.validated

diagnostic · v1 · 状态或增量 · 通过工具参数校验。发生在 tool.call 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `tool` | `string` | 是 | 模型返回的工具名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 173,
  "at": 1798632000173,
  "name": "tool.validated",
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
    "tool": "exec"
  }
}
```
