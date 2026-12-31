# 依赖注入 · container · v1

仅在诊断页按组件和 span 查看配对，失败时检查逆序清理。

所有样例均为独立消息片段。公共字段见 [事件信封](overview.md)。通过 request 和 turn 定位请求与回合，按 agent、span 与 parent 重建并行关系。先按实例和 id 去重。父节点和前置事件可能因过滤、晚订阅或容量限制缺失，标为未知并尝试有界回放。失败和取消终止当前操作，不能据此推断兄弟任务停止。预览和脱敏文本仅供展示，不能当作完整原文执行。

## container.validate.started

diagnostic · v1 · 开始 · 检查依赖图。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `component` | `string` | 是 | 组件类名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 9,
  "at": 1798632000009,
  "name": "container.validate.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "component": "Config"
  }
}
```

## container.validate.finished

diagnostic · v1 · 完成 · 检查依赖图。前置事件为 container.validate.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 10,
  "at": 1798632000010,
  "name": "container.validate.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## container.validate.failed

diagnostic · v1 · 失败 · 检查依赖图。前置事件为 container.validate.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 11,
  "at": 1798632000011,
  "name": "container.validate.failed",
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

## container.validate.cancelled

diagnostic · v1 · 取消 · 检查依赖图。前置事件为 container.validate.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 12,
  "at": 1798632000012,
  "name": "container.validate.cancelled",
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

## container.construct.started

diagnostic · v1 · 开始 · 创建组件实例。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `component` | `string` | 是 | 组件类名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 13,
  "at": 1798632000013,
  "name": "container.construct.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "component": "Config"
  }
}
```

## container.construct.finished

diagnostic · v1 · 完成 · 创建组件实例。前置事件为 container.construct.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 14,
  "at": 1798632000014,
  "name": "container.construct.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## container.construct.failed

diagnostic · v1 · 失败 · 创建组件实例。前置事件为 container.construct.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 15,
  "at": 1798632000015,
  "name": "container.construct.failed",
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

## container.construct.cancelled

diagnostic · v1 · 取消 · 创建组件实例。前置事件为 container.construct.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 16,
  "at": 1798632000016,
  "name": "container.construct.cancelled",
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

## container.inject.started

diagnostic · v1 · 开始 · 注入依赖。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `component` | `string` | 是 | 组件类名，最多 8192 个代码单元 |
| `property` | `string` | 是 | 注入属性名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 17,
  "at": 1798632000017,
  "name": "container.inject.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "component": "Config",
    "property": "resource"
  }
}
```

## container.inject.finished

diagnostic · v1 · 完成 · 注入依赖。前置事件为 container.inject.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 18,
  "at": 1798632000018,
  "name": "container.inject.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## container.inject.failed

diagnostic · v1 · 失败 · 注入依赖。前置事件为 container.inject.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 19,
  "at": 1798632000019,
  "name": "container.inject.failed",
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

## container.inject.cancelled

diagnostic · v1 · 取消 · 注入依赖。前置事件为 container.inject.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 20,
  "at": 1798632000020,
  "name": "container.inject.cancelled",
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

## container.init.started

diagnostic · v1 · 开始 · 异步初始化组件。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `component` | `string` | 是 | 组件类名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 21,
  "at": 1798632000021,
  "name": "container.init.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "component": "Config"
  }
}
```

## container.init.finished

diagnostic · v1 · 完成 · 异步初始化组件。前置事件为 container.init.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 22,
  "at": 1798632000022,
  "name": "container.init.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## container.init.failed

diagnostic · v1 · 失败 · 异步初始化组件。前置事件为 container.init.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 23,
  "at": 1798632000023,
  "name": "container.init.failed",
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

## container.init.cancelled

diagnostic · v1 · 取消 · 异步初始化组件。前置事件为 container.init.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 24,
  "at": 1798632000024,
  "name": "container.init.cancelled",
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

## container.dispose.started

diagnostic · v1 · 开始 · 逆序释放组件。操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `component` | `string` | 是 | 组件类名，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 25,
  "at": 1798632000025,
  "name": "container.dispose.started",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "component": "Config"
  }
}
```

## container.dispose.finished

diagnostic · v1 · 完成 · 逆序释放组件。前置事件为 container.dispose.started。成功完成，提交展示结果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |

```json
{
  "version": 1,
  "id": 26,
  "at": 1798632000026,
  "name": "container.dispose.finished",
  "level": "trace",
  "layer": "diagnostic",
  "scope": "kernel",
  "span": "50000000-0000-4000-8000-000000000005",
  "data": {
    "ms": 24
  }
}
```

## container.dispose.failed

diagnostic · v1 · 失败 · 逆序释放组件。前置事件为 container.dispose.started。操作失败，展示脱敏原因。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 27,
  "at": 1798632000027,
  "name": "container.dispose.failed",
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

## container.dispose.cancelled

diagnostic · v1 · 取消 · 逆序释放组件。前置事件为 container.dispose.started。外部取消生效，保留已发生的效果。该 span 不再追加业务进度。

| data 字段 | 类型 | 必填 | 语义与单位 |
|---|---|---|---|
| `ms` | `number` | 是 | 从开始到终态的耗时，毫秒，非负整数 |
| `code` | `string` | 是 | 错误类别，取消为 CANCELLED，最多 8192 个代码单元 |
| `message` | `string` | 是 | 脱敏错误说明，最多 8192 个代码单元 |

```json
{
  "version": 1,
  "id": 28,
  "at": 1798632000028,
  "name": "container.dispose.cancelled",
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
