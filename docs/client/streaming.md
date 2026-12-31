# 文本、输出与终态

- 先按 instance 和 event.id 去重。请求封装里的 id 是原请求 id。订阅封装里的 subscription 是订阅标识。两条通道共享同一 KernelEvent。
- agent.text.started 创建文本块，delta 按该 span 下的 sequence 从 0 追加，finished 收束文本块。一次回合可能先产生公开说明再调用工具。子模型和摘要模型没有公开文本流。失败和取消时保留部分内容并标明未完成。
- chat.start 的 result.text 是最后一次完成回复。若已经呈现对应增量，只做最终校准，不再全文追加。过长的响应可能返回 OUTPUT_LIMIT，客户端应保留已接收的事件。
- exec.output 的 sequence 在同一 exec.run 内由 stdout、stderr 共用，bytes 是读取到的累计原始字节数。缓冲和脱敏会改变可见文本长度。exec.truncated 表示达到采集上限，终态仍报告全部读取的字节数。
- 命令的零或非零 exitCode 都可以产生 exec.run.finished。取消时先显示“正在停止”，处理可能仍在到达的输出。用同一 span 的 exec.run.cancelled 收起命令状态，用原 chat.start 的终态结束回合。退出信号、启动失败、外部取消要分别呈现。内核会在分片边界暂存可能的密钥前缀、未配对的 UTF-16 高代理项和疑似敏感赋值。普通句子中的 token 等词确认不是赋值后继续流式显示。凭据、认证头、环境变量和图片数据可能被替换。命令或模型输出截断时，未确认的敏感前缀用 [redacted] 代替。
- 模型用量使用 model.usage.known 区分缺省和真实零值。汇总时使用回合终态数据，避免重复加上子任务用量。
- 如果供应商报告工具调用结束却没有返回任何调用，流式和普通 JSON 响应都会触发 model.call.failed。界面可显示此前已收到的公开文本并标记中断。不要将这段文字标为最终回复。
- 供应商正常结束但触及输出上限时，先收到 model.usage 再收到 model.call.failed。子任务中途失败或取消前的 agent.child.partial 只包含此前已记账的响应。成功回合的结果已包含这些用量。整个回合失败时，可按 model.call 的 span 去重汇总已收到的 model.usage，并标注未完成。缺少完整响应的请求无法核定用量。

```ts
function append(e: KernelEvent) {
  if (e.name === 'agent.text.delta') buffer(e.span, e.data.sequence, e.data.text)
  if (e.name === 'exec.output') pipe(e.span, e.data.sequence, e.data.stream, e.data.text)
  if (e.name === 'exec.truncated') showCut(e.span, e.data.limit)
}
```

命令输出、模型文本和文件名只能作为文本处理。屏蔽终端控制序列和 HTML 注入，不要自动执行返回内容。详见 [命令](../event/exec.md)。

## 高密度增量

[Web 缓冲区](../../example/web/buffer.ts) 在每条消息到达时立即记账、执行容量淘汰和更新状态。Vue 在浏览器下一次绘制前提交受影响回合的列表引用，避免对每个短词都重建 Markdown 和滚动布局。任务调度、命令执行、取消和协议应答均不依赖页面刷新。后台标签页可能暂停绘制，收到结果、错误或断线时要主动刷新。重置或销毁会话时清除待绘制的内容。

事件详情最多保留 8192 条和 12 MiB。移出原始事件时标记 gap，执行树会提示详情可能缺失。实时对话另外按回合维护公开文字、已开始的子任务和命令计数。即使模型在超出事件窗口后断流，已展示的开头与已完成的说明仍保留。客户端的 Timeline 另外受 16 MiB 和 8192 条限制。实时事件和历史页交错时按最小事件 id 淘汰，不能把迟到的旧记录当作最新事件。

### 公开文字的保留边界

先通过 Client 去重，按实时投递顺序将事件交给 ViewBuffer。它只从 agent.text.delta 中取公开文字。主模型每次生成对应独立 span，先前的说明和当前回复分开记录。成功时以 result.text 覆盖最后一个文本块，失败或取消时保留已收到的文字，并显示未完成状态。原始诊断事件、子 Agent 内容和命令输出不会加入这份文字。

每个保留回合的流式文字预算为 1 MiB，按 UTF-8 字节计算，相邻块之间的两个换行也计入。遇到放不下的分片会停止追加该块并标记截断，避免拆开字符。最终结果单独受协议消息限额约束。成功时总是展示最终回复，如果它补齐了最后一块，只有之前的说明缺失时才继续提示截断。

```ts
import type { KernelEvent } from './docs/protocol/types'
import { ViewBuffer, reply, type Page } from './example/web/buffer'
const page: Page = { events: [], gap: false }
const buffer = new ViewBuffer(() => console.log(reply(page)))
// Pass only the deduplicated live events for this turn.
function receive(event: KernelEvent) {
  buffer.push(page, event)
}
function finish(text?: string) {
  buffer.flush()
  return reply(page, text)
}
```

上例在浏览器中运行。KernelEvent 类型来自公开协议。多回合对话为每轮创建不同的 page 并共用该会话的 buffer。归并乱序回放时先按事件 ID 排序，在新页面重建，不能把重复记录再追加一次。
