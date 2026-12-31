# 本地快速判断

主模型自主通过 cluster 选择是否请求建议。`choice` 对候选方案排序，`noul` 做二元判断，`score` 从按低到高排列的有序等级中选择。只提供足够判断的最小非敏感事实。小模型不能执行命令、分配权限或自行调用其他服务。

下例为模型提交的工具参数。客户端发送自然语言任务，不能把工具当成 RPC 调用。

```jsonc
{
  "decisions": [
    {"type":"choice","state":"The task is to update a user guide.","question":"Which file is most relevant?","options":["README.md","app.ts"]},
    {"type":"noul","state":"The process exited with code 7.","question":"Did the command exit successfully?"},
    {"type":"score","state":"Only one platform has been tested.","question":"How complete is the verification?","options":["low","medium","high"]}
  ]
}
```

每批 1 至 16 项。question 最多 2048 个代码单元，state 最多 8192，choice 和 score 的 options 含 2 至 10 个唯一的非空字符串，每项不超过 256。noul 不接收 options。候选标签、输入布局和二元判断文本在内核包的 `prompts/decision/input.jsonc` 中。每项结果见 [decision.result](event/decision.md)，概率按原顺序排列。最大概率低于 threshold 时 uncertain 为 true，choice 为 null。

## 运行与复现

以下评测命令在完整的 Flyflor 工程中运行。独立客户端包提供评测记录、题目与模型清单。

```sh
bun run models --all
bun run models --all --verify
bun run evaluate
bun run evaluate julia
```

[模型清单](../example/models.json) 固定下载仓库、revision、文件哈希、分词器、量化图和运行参数。下载可通过 HF_ENDPOINT 选择受信任的 HTTPS 镜像。安装包默认仅包含 Julia。切换时将清单中对应 decision 对象用于本机配置，并提供所有列出的文件。应用运行时不会自动联网下载本地模型。移除 decision 或设 `"enabled": false` 可关闭该能力。

独立 Worker 按需加载 ONNX Runtime CPU 与分词器，一次只运行一批，配置变化先卸载旧会话。默认 2 个线程，最大输入 512 tokens，阈值 0.75。marker 架构使用分类 logits 与分任务温度做归一化，pair 架构对候选分数按选项数量校准。图、平台库或分词器缺失时返回明确失败，禁止自动切换云服务。

## 本机对照

以下是一次 macOS x64、Bun 1.4.2、ONNX Runtime CPU 1.23.2 的实测。使用仓库 [16 条中英文题目](../example/cases.json)，四组模型各加载一次。冷批包含 Worker 初始化、分词器和模型加载，热批复用相同会话。两列耗时均为整批墙钟时间。反序列是 6 道选择题将选项顺序反转后仍命中正确答案的数量。

| 候选 | 最高概率命中 | 过阈值且正确 / 过阈值 | 反序命中 | 冷批 ms | 热批 ms |
|---|---:|---:|---:|---:|---:|
| Julia 1.5 INT8 | 11/16 | 8/11 | 4/6 | 19344 | 7745 |
| Laya Multilingual INT4 | 9/16 | 5/7 | 4/6 | 22418 | 9919 |
| Largha FP16 | 10/16 | 4/5 | 5/6 | 19943 | 8556 |
| TAMEV Nano INT8 | 7/16 | 1/1 | 5/6 | 2455 | 1182 |

Julia 在这组题里命中最多，热批也快于另外两个较大候选，因此暂作默认。TAMEV 的耗时最短，但阈值下只回答 1 题。四组固定版本的模型卡都声明 Apache-2.0。分发时随包保留所选模型卡和许可，替换来源时重新核对。

样本量小，测试没有覆盖真实项目分布。阈值不等于正确率，Julia 仍有 3 项过阈值的错误。不要把建议用作不可逆操作的唯一依据。若重要信息存在歧义，由主模型通过正常对话询问用户。客户端可将候选概率与不确定状态并列展示，并把推理错误单独标注。
