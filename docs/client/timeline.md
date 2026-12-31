# 还原一棵回合树

按实例建立事件表，键为 id。每个 span 对应一个操作节点，保存 parent、agent、turn 和按 id 升序排列的事件。先建节点表，再连接父子，可处理回放与实时乱序。缺少父节点的操作暂列根下，补齐历史后重新连接。只订阅业务层时，诊断层父节点可能永久不可见。

```text
socket.request
  agent.turn
    project.discover
    model.call
    tool.call
      cluster.run
        agent.child [0]
          model.call
          tool.call
            exec.run
        agent.child [1]
          model.call
    model.call
      agent.text
```

cluster.queued.index 是原始位置，cluster.assigned.child 是分配到的 Agent UUID。子任务的 agent.child.started 在入队时出现，parent 指向 cluster.run，分配信号出现在真正获得并发槽位时。子任务再调用命令时沿 parent 下钻，禁止按事件相邻关系猜测父节点。用 index 排列卡片，按 id 显示发生顺序。

客户端可以按 [工作区示例](../../example/web/workspace.ts) 为每个对话建立子任务列表。实时事件去重后按顺序交给 track。以 kind 为 tasks 的 cluster.run.started 记录批次 span 与总数。每个 agent.child.started 用 parent 归入该批，按子任务 span 匹配终态。混合回放时先去重再按 id 排序重建，参考 members。丢失批次开始事件时，保留可识别的行并将分母留空。纯 decisions 批次不覆盖最近一次派工。点选分支时同时设置 turn 与 agent，命令和模型调用的 span 与该分支不同，不能只筛选子任务自己的 span。

在未收到终态前，cluster.assigned.child 匹配的任务视为运行中。回合或批次已经结束却没有子任务终态时，显示记录不全。进度面板仅在当前回合有运行或排队分支时出现，显示该批所有任务。用 agent.child.finished 统计成功项，失败和取消分别计数。侧栏保留最近一批的标识、任务名和状态，最多八项。原始事件超出内存上限时任务状态仍可更新，详情面板需提示缺口。重置、关闭对话或所属回合移出页面时释放该批数据。收到 agent.turn.cancelling 时保留这些行并显示正在停止，直到终态或连接关闭。不要根据单个子任务消失推断另一个任务已完成。

子任务成功时使用 agent.child.finished 的 summary 和 truncated。单项摘要截断后保留可见前缀。主模型接收的汇总可能再次缩短，tool.call.finished 的 truncated 会反映这一步。展示各分支时优先使用各自的事件。失败或取消的分支可能先收到 agent.child.partial，它与随后的终态共用 span。排队即取消或第一次调用就断流时可以没有 partial。不要用缺少 partial 推断零费用。

```ts
const roots = client.timeline.tree(turn)
function walk(node: Node, depth = 0) {
  const end = node.events.find(e => /[.](finished|failed|cancelled)$/.test(e.name))
  renderRow(depth, node.agent, node.events[0]?.name, end?.data)
  for (const child of node.children) walk(child, depth + 1)
}
roots.forEach(root => walk(root))
```

decision.result 按 index 将候选、概率和不确定状态并排展示。context.stage 的 before 和 after 适合画成输入长度变化，rollback 时放弃预期节省。时间戳用于显示，不参与树连接。参考 [全部事件](../event/overview.md) 与 [回放边界](replay.md)。

### 多个 Agent 同时压缩时

1. 按 turn 和 agent 保存每个分支最新的 context.estimate。此事件属于诊断层，需要显式订阅。context.compact.finished 用 after 更新本分支的估算。context.capacity 表示消息体积先达到限制，bytes 和 byteLimit 的单位为字节，与 token 数无直接换算关系。
2. 只在 model.call.started 的 role 为 main 或 child 时记录该生成的 span。收到相同 span 且 known 为 true 的 model.usage 后显示实际输入。摘要用量单独计入累计值。
3. 每次估算只对应下一个非摘要生成。缓存调用标识、输入估算、供应商输入量和最新子任务终态的数值字段。即使后续大量增量使早期事件离开缓冲，也能展示用量。新生成缺少估算时留空，不沿用上一次的数值。
4. 按子任务的 span 合并 agent.child.partial 与失败或取消终态。失败分支的工作上下文已释放，其他分支仍可能继续生成。主回合结果 usage 已计入完整的子任务与摘要调用，不能再把各行用量加到总数上。

```ts
const sizes = events.filter(e => e.name === 'context.capacity')
for (const e of sizes) {
  const last = events.find(x => x.span === e.span && x.name === 'context.compact.finished')
  showBytes(e.agent, e.data.bytes, e.data.byteLimit, last?.id)
}
```

回放可能从压缩过程的中间开始，缺少开始或终态时标明记录不全。[分支统计实现](../../example/web/context.ts) 仅使用公开协议。

诊断事件 `context.summarizer` 给出本次压缩选择的模型标识、输入容量 limit 和输出容量 outputLimit。只有可供摘要的候选出现时才需要解析摘要器。候选超过模型容量时可能没有后续调用。统计真实调用请使用 role 为 summary 的 model.call.started，并用同一 span 的 model.usage 核对用量。

## 响应和事件的先后顺序

成功时，内核先发送请求的 result，随后发布 socket.request.finished，记录已经发送的字节数。订阅诊断层的客户端可能先拿到 chat.start 返回值，再收到对应的 notify。失败或取消时，socket.request.failed 或 socket.request.cancelled 会先于 error 发布。用 result 或 error 结束请求等待，用 agent.turn 的终态更新业务状态。需要校对完整诊断树时，继续接收同一 request 的终态通知，或在收到响应后固定新的回放上界。不要在 result 到达时立即断开连接并将尚未投递的诊断终态记作缺失。

## 长回合中的上下文压缩

同一 turn 内可以多次出现 context.compact。按 span 分组，在每次压缩下展示 context.stage 和 context.archive。较早且已完整配对的调用与结果可先归档，再用 context.exchange 生成摘要。L2 归档与 L3 摘要保留当前回合的最近一组和未完成的交换。一个子步骤 finished 仅表示该步骤成功，压缩要等到 context.compact.finished 才提交。若后续摘要中断或取消，context.rollback 表示舍弃全部暂存的历史替换。已经写入的归档和已执行的命令保留。

context.preview 为 L1 的单项变化，bytes 和 visible 分别为观察与预览的 UTF-8 字节数。retained 表示本次压缩若提交可暂存原始观察，供之后的 L2 使用。只有收到 context.archive.finished 才展示归档路径。暂存区每份历史上限 8,000,000 字节，与事件回放容量彼此独立。超过上限或没有归档目录时仅保留预览。

归档对象是并行任务结果时，同一个归档 span 还会出现 context.batch。显示 count 项、其中 errors 项失败以及 previewBytes 字节。它只统计模型获得的预览，原文大小读取 context.archive.started.bytes。算一次归档，不要再增加子任务完成数。预览按输入顺序保留所有分支的摘要或错误，合计最多 512 字节；界面需要具体结果时仍读取相应的 agent.child 终态。若预览和路径合计不能使消息变小，原观察保留，不发布该归档的事件。

订阅诊断层时，L3 在退出前用 `context.skipped` 汇总原位保留的候选。每个旧回合计一项，当前回合里一条带工具调用的回复与对应的全套结果计一组。单组放不进摘要窗口时记录在 oversized，已生成但未缩短时记录在 unchanged。即使前面有超限组，后面仍可能成功。两项都为零时不发布。一次摘要可以包含多组，调用次数看 model.call，不能用组数替代。后续可能出现回滚，跳过记录本身不代表失败或提交。用 agent.child.started 的 agent 关联任务原始序号与描述，再以 span 关联同一次压缩中的 L3 与跳过原因，避免把另一分支或同一次压缩的 L1、L2 错标为受影响。

```ts
for (const e of events) {
  if (e.name !== 'context.skipped') continue
  const { oversized, unchanged } = e.data
  showRetained(e.agent, e.span, oversized, unchanged)
}
```

context.memory 表示此次压缩的副本已写入更短的记录。folded 为 false 时是段摘要或工具交换摘要，为 true 时是合并后的记忆。bytes 为替换消息序列化后的 UTF-8 字节数，count 包含继承的原文片段，不能跨次累加。客户端只显示数量。count 为零时仍可能有有效的叙述摘要。等 context.compact.finished 后再更新本次压缩的展示，整个回合失败时仍以上次成功回合为准。
