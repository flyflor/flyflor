import type { protocol } from '../version';
// Each tuple describes the visibility, purpose, opening fields and completion fields.
// No model-facing definitions live here. Public types and the reference manual use this same table.
export const actions = {
    'kernel.start': ['diagnostic', '启动应用', { mode: 's' }, { ready: 'b' }],
    'kernel.stop': ['diagnostic', '停止应用并释放资源', {}, {}],
    'container.validate': ['diagnostic', '检查依赖图', { component: 's' }, {}],
    'container.construct': ['diagnostic', '创建组件实例', { component: 's' }, {}],
    'container.inject': ['diagnostic', '注入依赖', { component: 's', property: 's' }, {}],
    'container.init': ['diagnostic', '异步初始化组件', { component: 's' }, {}],
    'container.dispose': ['diagnostic', '逆序释放组件', { component: 's' }, {}],
    'config.load': ['diagnostic', '读取并校验本轮配置', {}, { changed: 'b', decision: 'b' }],
    'resource.read': ['diagnostic', '定位并读取外置资源', { resource: 's' }, { bytes: 'n' }],
    'resource.image': ['business', '读取对话附件', { path: 's' }, { bytes: 'n', mediaType: 's' }],
    'prompt.load': ['diagnostic', '加载静态提示与工具快照', {}, { digest: 's', bytes: 'n' }],
    'prompt.render': ['diagnostic', '选择角色并组合环境和项目指令', { role: 's' }, { bytes: 'n', digest: 's' }],
    'environment.observe': ['diagnostic', '获取系统与 Shell 快照', {}, { platform: 's', arch: 's', shell: 's' }],
    'project.discover': ['business', '确定工作目录和指令来源', { cwd: 's' }, { root: 's', files: 'list' }],
    'project.change': ['business', '切换当前 Agent 的工作目录', { cwd: 's' }, { cwd: 's' }],
    'session.open': ['business', '创建连接所拥有的会话', {}, { cwd: 's' }],
    'session.history': ['business', '读取会话中的公开对话', {}, { count: 'n' }],
    'session.reset': ['business', '清空历史并恢复启动目录', {}, {}],
    'session.close': ['business', '取消任务、移除订阅并释放会话', {}, {}],
    'agent.turn': [
        'business',
        '处理一次用户请求',
        { images: 'n' },
        { calls: 'n', input: 'n', output: 'n', unknown: 'n', bytes: 'n' },
    ],
    'agent.child': [
        'business',
        '执行一个独立子任务',
        { index: 'n', task: 's', cwd: 's' },
        { summary: 's', truncated: 'b', calls: 'n', input: 'n', output: 'n', unknown: 'n' },
    ],
    'agent.text': ['business', '呈现一段主模型公开回复', { round: 'n' }, { bytes: 'n' }],
    'model.describe': [
        'diagnostic',
        '解析模型协议与上下文信息',
        { model: 's' },
        { protocol: 's', source: 's', displayName: 'signal', overrides: 'list' },
    ],
    'model.metadata': ['diagnostic', '向供应商请求模型元数据', { kind: 's' }, { status: 'n' }],
    'model.call': [
        'business',
        '执行一次模型生成',
        { model: 's', role: 's', messages: 'n' },
        { bytes: 'n', calls: 'n', stop: 's' },
    ],
    'tool.call': [
        'business',
        '校验并执行模型工具调用',
        { tool: 's', call: 's' },
        { bytes: 'n', truncated: 'b', preview: 's' },
    ],
    'exec.run': [
        'business',
        '在指定目录运行系统命令',
        { command: 's', cwd: 's', shell: 's' },
        { exitCode: 'exit', signal: 'signal', bytes: 'n', truncated: 'b' },
    ],
    'cluster.run': ['business', '提交一批子任务或本地判断', { kind: 's', count: 'n' }, { count: 'n', errors: 'n' }],
    'decision.load': ['business', '在本机加载分词器和推理会话', { model: 's' }, { threads: 'n' }],
    'decision.infer': ['business', '批量进行离线判断', { count: 'n' }, { count: 'n', uncertain: 'n' }],
    'decision.unload': ['diagnostic', '释放本地推理资源', {}, {}],
    'context.compact': ['business', '压缩上下文副本', { before: 'n', target: 'n' }, { after: 'n' }],
    'context.exchange': ['business', '合并长回合中已完整结束的工具交换', { count: 'n' }, { bytes: 'n' }],
    'context.archive': ['business', '在本地归档工具结果', { bytes: 'n' }, { artifact: 's' }],
    'socket.listen': ['diagnostic', '监听本机 WebSocket', {}, { port: 'n' }],
    'socket.auth': ['diagnostic', '验证本机连接凭据', {}, {}],
    'socket.request': ['diagnostic', '处理一个协议请求', { method: 's' }, { bytes: 'n' }],
    'subscription.create': [
        'diagnostic',
        '注册事件过滤器并固定回放上界',
        { layers: 'list' },
        { subscription: 's', until: 'n' },
    ],
    'subscription.replay': ['diagnostic', '读取一页历史事件', { since: 'n' }, { count: 'n', cursor: 'n', gap: 'b' }],
    'subscription.remove': ['diagnostic', '注销当前连接的订阅', { subscription: 's' }, { removed: 'b' }],
} as const;

export const signals = {
    'kernel.ready': ['diagnostic', '内核已可用', { mode: 's' }],
    'kernel.error': ['diagnostic', '内核发生未处理错误', { message: 's' }],
    'config.changed': ['diagnostic', '配置快照有变化', { decision: 'b' }],
    'project.rules': ['business', '项目规则已载入或刷新', { files: 'list', changed: 'b', bytes: 'n' }],
    'environment.changed': ['diagnostic', '当前执行环境已更新', { cwd: 's', shell: 's' }],
    'agent.turn.progress': ['business', '开始下一轮推理', { round: 'n' }],
    'agent.turn.cancelling': ['business', '已请求取消当前回合', {}],
    'agent.child.partial': [
        'business',
        '子任务在已有模型用量后失败或取消，记录截至终止时可核对的用量',
        { calls: 'n', input: 'n', output: 'n', unknown: 'n' },
    ],
    'agent.text.delta': ['business', '追加公开文本', { sequence: 'n', text: 's' }],
    'model.cache': ['diagnostic', '查询供应商元数据缓存', { hit: 'b' }],
    'model.usage': ['business', '记录本次模型调用的实际用量', { input: 'n', output: 'n', known: 'b' }],
    'tool.available': ['business', '本次模型请求可用的工具', { tools: 'list' }],
    'tool.validated': ['diagnostic', '通过工具参数校验', { tool: 's' }],
    'exec.output': ['business', '追加命令的一段输出', { stream: 'stream', sequence: 'n', bytes: 'n', text: 's' }],
    'exec.truncated': ['business', '命令达到输出限制，后续只统计字节', { limit: 'n' }],
    'cluster.queued': ['business', '子任务进入队列', { index: 'n' }],
    'cluster.assigned': ['business', '分配一个子 Agent', { index: 'n', child: 's' }],
    'decision.result': [
        'business',
        '返回单个建议与归一化候选概率',
        { index: 'n', choice: 'signal', options: 'list', probabilities: 'scores', uncertain: 'b' },
    ],
    'context.estimate': ['diagnostic', '估计请求的上下文大小', { tokens: 'n', limit: 'n' }],
    'context.capacity': [
        'business',
        '消息与工具定义超过字节上限，即使尚未达到 token 触发水位也进行压缩',
        { bytes: 'n', byteLimit: 'n' },
    ],
    'context.calibration': ['diagnostic', '用实际输入更新估算系数', { ratio: 'ratio' }],
    'context.summarizer': [
        'diagnostic',
        '本次压缩首次出现可摘要的候选，已确定摘要模型和独立容量，候选超限时不会发起生成',
        { model: 's', limit: 'n', outputLimit: 'n' },
    ],
    'context.skipped': [
        'diagnostic',
        'L3 退出时汇总本次检查后原位保留的候选，有跳过项才发布一次。可继续处理后面的完整交换',
        { oversized: 'n', unchanged: 'n' },
    ],
    'context.preview': [
        'business',
        'L1 将一条工具观察缩为首尾预览或逐项子任务预览，记录是否暂存原文供后续归档',
        { bytes: 'n', visible: 'n', retained: 'b' },
    ],
    'context.batch': [
        'business',
        'L2 写入子任务归档后，按原顺序为全部分支生成合计不超过 512 字节的预览，等待压缩提交',
        { count: 'n', errors: 'n', previewBytes: 'n' },
    ],
    'context.memory': [
        'business',
        '生成了更短的历史记录，统计保留的原文片段，等待压缩提交',
        { count: 'n', bytes: 'n', folded: 'b' },
    ],
    'context.stage': ['business', '完成一级压缩', { stage: 'stage', before: 'n', after: 'n', calls: 'n' }],
    'context.rollback': ['business', '放弃本次压缩产生的历史副本', {}],
    'socket.connected': ['diagnostic', '接受本机连接', {}],
    'socket.closed': ['diagnostic', '连接已关闭', {}],
    'socket.error': ['diagnostic', '协议错误或发送失败', { code: 's' }],
    'subscription.delivery': ['diagnostic', '订阅投递失败并停止连接', { subscription: 's' }],
} as const;

export type Action = keyof typeof actions;
export type Signal = keyof typeof signals;
export type Name = Signal | `${Action}.${'started' | 'finished' | 'failed' | 'cancelled'}`;
interface Scalars {
    s: string;
    b: boolean;
    n: number;
    ratio: number;
    list: string[];
    scores: number[];
    exit: number | null;
    signal: string | null;
    stream: 'stdout' | 'stderr';
    stage: 'l1' | 'l2' | 'l3' | 'l4';
}
type Shape<T> = keyof T extends never
    ? Record<string, never>
    : { [P in keyof T]: T[P] extends keyof Scalars ? Scalars[T[P]] : never };
export type Start<K extends Action> = Shape<(typeof actions)[K][2]>;
export type Finish<K extends Action> = Shape<(typeof actions)[K][3]>;
export type Payload<K extends Name> = K extends Signal
    ? Shape<(typeof signals)[K][2]>
    : K extends `${infer A extends Action}.started`
      ? Start<A>
      : K extends `${infer A extends Action}.finished`
        ? keyof (typeof actions)[A][3] extends never
            ? { ms: number }
            : Finish<A> & { ms: number }
        : { ms: number; code: string; message: string };
export type EventLevel = 'trace' | 'info' | 'warn' | 'error';
export type Layer = 'diagnostic' | 'business';
export interface Scope {
    session?: string;
    request?: string;
    turn?: string;
    agent?: string;
    span?: string;
    parent?: string;
}
export interface KernelEvent<T = unknown> extends Scope {
    version: typeof protocol;
    id: number;
    at: number;
    name: Name;
    level: EventLevel;
    layer: Layer;
    scope: 'kernel' | 'session';
    span: string;
    data: T;
}
export type TraceEvent = { [K in Name]: KernelEvent<Payload<K>> & { name: K } }[Name];
export interface EventFilter {
    names?: string[];
    prefix?: string;
    levels?: EventLevel[];
    layers?: Layer[];
    session?: string;
    turn?: string;
    agent?: string;
    span?: string;
}
export interface Page {
    events: TraceEvent[];
    cursor: number;
    earliest: number;
    until: number;
    hasMore: boolean;
    gap: boolean;
}
export interface ReplayOptions {
    since?: number;
    until?: number;
    limit?: number;
    filter?: EventFilter;
}
export type EventHandler = (event: TraceEvent) => void;
