# 不丢订阅边界的回放

1. 在发请求前就注册 WebSocket 接收回调。收到 notify 时即以实例和事件 id 保存，允许通知早于订阅成功响应。
2. 请求 events.subscribe，记录返回的 subscription、until 和原始 filter。订阅注册及截止点在同一同步步骤完成。
3. 用 events.replay 请求 (since, until] 区间，传入相同过滤器。第一页 since 取已完成的扫描游标，首次为 0。即使已经收到比 until 大的实时编号，也不要先提升历史起点。
4. 保留每页 events，若 hasMore 为真，将 cursor 写到下一页的 since，保持 until 不变。不要用最后一条匹配事件代替 cursor。可以出现空结果页。
5. 将所有记录按 id 合并和去重。若 gap 为真，表示回放区间有部分超出保留范围，最早可用 id 由 earliest 给出。全局序号间隔也可能来自过滤或其他会话。
6. 用 events.unsubscribe 解除订阅。重复解除返回 removed 为 false。连接断开后所有标识失效。

```ts
const filter = { prefix: 'exec.' }
const { subscription, until } = await client.subscribe(filter, 0, 128)
const saved = client.timeline.ordered()
if (client.timeline.gap) showMissingHistory()
await client.call('events.unsubscribe', { subscription })
```

示例 Client 的 subscribe 内部实现了分页循环。业务 UI 应将事件交给自己的有界存储，并记录已完整持久化的游标。客户端对象的内存时间线仅用于演示。参见 [时间线](timeline.md) 与 [恢复](recovery.md)。

## 减少重复流量

只展示本连接发起的对话时，chat.start 和 chat.reset 的业务事件已在请求内通过 event 传输。示例 Web 只另行注册诊断层，避免对同一文本流和命令输出发送两份内容。

```ts
await client.subscribe({ layers: ['diagnostic'] })
const result = await client.call('chat.start', { text: '检查项目结构' })
const timeline = client.timeline.tree(result.turn)
```

需要补齐过去的完整时间线时，在 events.replay 中显式指定两层。需要观察请求以外的业务事件时仍可同时订阅两层，按实例及事件 id 去重。发送队列上限在传输端执行，接收后去重不会减少已经占用的带宽。
