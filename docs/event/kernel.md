# 应用生命周期 · kernel · v1

在状态栏显示就绪与停止。退出期间连接可能先关闭。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## kernel.start.started

diagnostic · v1 · 开始 · 启动应用。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `mode` | `string` | 是 | 启动方式，terminal 或 serve，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 1,
  "at": 1798632000001,
  "name": "kernel.start.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "mode": "serve"
  }
}
```

## kernel.start.finished

diagnostic · v1 · 完成 · 启动应用。前置事件为 kernel.start.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ready` | `boolean` | 是 | 服务是否就绪 |
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 2,
  "at": 1798632000002,
  "name": "kernel.start.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ready": true,
    "ms": 24
  }
}
```

## kernel.start.failed

diagnostic · v1 · 失败 · 启动应用。前置事件为 kernel.start.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 3,
  "at": 1798632000003,
  "name": "kernel.start.failed",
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

## kernel.start.cancelled

diagnostic · v1 · 取消 · 启动应用。前置事件为 kernel.start.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 4,
  "at": 1798632000004,
  "name": "kernel.start.cancelled",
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

## kernel.stop.started

diagnostic · v1 · 开始 · 停止应用并释放资源。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

data 为空对象。

```json
{
  "version": 1,
  "id": 5,
  "at": 1798632000005,
  "name": "kernel.stop.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {}
}
```

## kernel.stop.finished

diagnostic · v1 · 完成 · 停止应用并释放资源。前置事件为 kernel.stop.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 6,
  "at": 1798632000006,
  "name": "kernel.stop.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## kernel.stop.failed

diagnostic · v1 · 失败 · 停止应用并释放资源。前置事件为 kernel.stop.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 7,
  "at": 1798632000007,
  "name": "kernel.stop.failed",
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

## kernel.stop.cancelled

diagnostic · v1 · 取消 · 停止应用并释放资源。前置事件为 kernel.stop.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 8,
  "at": 1798632000008,
  "name": "kernel.stop.cancelled",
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

## kernel.ready

diagnostic · v1 · 状态或增量 · 内核已可用。发生在 kernel.start 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `mode` | `string` | 是 | 启动方式，terminal 或 serve，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 161,
  "at": 1798632000161,
  "name": "kernel.ready",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "mode": "serve"
  }
}
```

## kernel.error

diagnostic · v1 · 状态或增量 · 内核发生未处理错误。发生在 kernel.start 的执行期间，等待所属操作终态。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 162,
  "at": 1798632000162,
  "name": "kernel.error",
  "level": "error",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "message": "Operation failed"
  }
}
```
