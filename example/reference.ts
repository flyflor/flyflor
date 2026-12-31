import type { Method } from '../src/socket/contract';
import type { Entry } from './schema';
import { protocol, release } from '../src/version';

export const ids = {
    instance: '10000000-0000-4000-8000-000000000001',
    session: '20000000-0000-4000-8000-000000000002',
    turn: '30000000-0000-4000-8000-000000000003',
    agent: '40000000-0000-4000-8000-000000000004',
    span: '50000000-0000-4000-8000-000000000005',
    parent: '60000000-0000-4000-8000-000000000006',
    child: '70000000-0000-4000-8000-000000000007',
    subscription: '80000000-0000-4000-8000-000000000008',
};
export const startupExample = {
    protocol,
    version: release,
    url: 'ws://127.0.0.1:51234/socket',
    token: 'a'.repeat(64),
    instance: ids.instance,
};
const values: Record<string, unknown> = {
    ms: 24,
    command: 'pwd',
    shell: '/bin/sh',
    cwd: '/work',
    root: '/work',
    path: '/work/logo.png',
    mediaType: 'image/png',
    bytes: 6,
    byteLimit: 8000000,
    outputLimit: 512,
    oversized: 1,
    unchanged: 0,
    visible: 1310,
    previewBytes: 384,
    retained: true,
    files: ['/work/AGENTS.md'],
    component: 'Config',
    property: 'resource',
    mode: 'serve',
    ready: true,
    model: 'demo',
    displayName: 'Demo Flash',
    overrides: ['maxOutputTokens', 'modalities'],
    tools: ['exec', 'cluster'],
    tool: 'exec',
    call: 'call1',
    calls: 1,
    messages: 2,
    round: 1,
    images: 0,
    stop: 'stop',
    role: 'main',
    text: 'Ready.',
    sequence: 0,
    summary: '已完成目录检查。',
    task: '检查目录',
    input: 120,
    output: 8,
    unknown: 0,
    known: true,
    stream: 'stdout',
    exitCode: 0,
    signal: null,
    truncated: false,
    folded: true,
    limit: 120000,
    preview: '{"exitCode":0}',
    kind: 'tasks',
    count: 2,
    errors: 0,
    child: ids.child,
    index: 0,
    choice: 'A',
    options: ['A', 'B'],
    probabilities: [0.83, 0.17],
    uncertain: false,
    threads: 2,
    stage: 'l1',
    ratio: 3,
    after: 430,
    before: 850,
    target: 600,
    tokens: 850,
    artifact: '/app/artifacts/run/item.json',
    port: 51234,
    status: 200,
    source: 'provider',
    protocol: 'openai',
    platform: 'linux',
    arch: 'x64',
    resource: 'prompts/system/core.md',
    digest: 'b'.repeat(64),
    method: 'chat.start',
    layers: ['business'],
    subscription: ids.subscription,
    since: 0,
    cursor: 88,
    until: 88,
    gap: false,
    removed: true,
    changed: true,
    hit: false,
    decision: true,
    code: 'FAILED',
    message: 'Operation failed',
};
export const meanings: Record<string, string> = {
    ms: '从开始到终态的耗时，毫秒',
    command: '经过脱敏的命令',
    shell: '系统 Shell 的程序路径',
    cwd: '本次操作的绝对工作目录',
    root: '最近 Git 根或当前目录',
    path: '附件路径',
    mediaType: '根据文件头确定的 MIME 类型',
    bytes: 'UTF-8 字节数，管道事件为两路累计读取字节，图片为原始字节',
    byteLimit: 'messages 与 tools 组成的 JSON 对象上限，固定为 8000000 字节，压缩后仍超限则回滚并结束本次请求',
    outputLimit: '本次摘要请求允许的最大输出 token 数，取已知模型限额与配置的摘要上限中较小者',
    oversized: '因单独超过摘要输入上限而跳过的旧回合或完整工具组数。每组只计一次，不消耗生成次数',
    unchanged: '因摘要没有缩小原文而保留的旧回合或完整工具组数。一次生成可能覆盖多组，不代表模型调用次数',
    visible: '替换后整条预览的 UTF-8 字节数，包含首尾片段与省略说明',
    previewBytes: '子任务预览数组序列化为 JSON 后的 UTF-8 字节数，最多 512，不含归档路径',
    retained: '是否为后续 L2 暂存此工具观察的原文。只有压缩提交后生效，不保证最终写入磁盘',
    files: '从根到当前目录的规则路径，最多 128 项，每个路径预览最多 512 个代码单元',
    component: '组件类名',
    property: '注入属性名',
    mode: '启动方式，terminal 或 serve',
    ready: '服务是否就绪',
    model: '模型标识，不包括凭据',
    tools: '可调用工具名，子任务只有 exec',
    tool: '模型返回的工具名',
    call: '供应商调用标识',
    calls: '模型次数，model.call.finished 为提出的工具调用数，压缩阶段为摘要调用数',
    messages: '消息条数',
    round: '本轮序号，从 1 开始',
    images: '附件张数，0 至 4',
    stop: '供应商停止原因，缺失为空串',
    role: 'main、child 或 summary',
    text: '可直接追加的脱敏文本，每段最多 4096 个 UTF-16 代码单元',
    sequence: '本操作内从 0 起递增，命令两个流共享',
    summary: '公开子任务摘要',
    task: '分配给子任务的脱敏描述',
    input: '已上报的输入 token 数',
    output: '已上报的输出 token 数',
    unknown: '缺少用量的调用数',
    known: '供应商是否提供了 usage',
    stream: 'stdout 或 stderr',
    exitCode: '系统退出码，因信号结束可为 null',
    signal: '终止信号，正常退出为 null',
    truncated: '是否超过保留上限。子任务表示单项摘要被缩短，工具结果包括汇总数组超限或其中的子摘要已缩短',
    limit: 'exec 为原始字节上限，context 为输入 token 上限',
    preview: '工具观察的脱敏前部，最多 4096 个代码单元',
    kind: 'tasks 或 decisions，元数据为 get 或 list',
    count: '对象数，交换压缩为消息条数，context.memory 为通过原文核验并保留的片段数',
    folded: '是否由 L4 合并连续记忆生成。false 表示 L3 段摘要或工具交换摘要',
    errors: '失败子任务数',
    child: '新分配的 Agent UUID',
    index: '输入位置，从 0 开始',
    choice: '选中标签，低于阈值时为 null',
    options: '候选标签，2 至 10 项，顺序与概率相同',
    probabilities: '候选概率，单项 0 至 1，总和约为 1',
    uncertain: '最大概率小于配置阈值，批量终态为不确定项数',
    threads: 'CPU 线程数，1 至 16',
    stage: '本次压缩等级 l1、l2、l3 或 l4',
    ratio: '估算的每 token 字节数，1.5 至 6',
    after: '操作后估计 token 数',
    before: '操作前估计 token 数',
    target: '目标 token 数',
    tokens: '估计输入 token 数',
    artifact: '本地归档路径',
    port: '系统分配的回环端口',
    status: 'HTTP 响应状态码',
    source: '元数据来源和配置覆盖情况',
    displayName:
        '供应商公开名称，最多 128 个 UTF-16 代码单元，缺失或不适合显示时为 null。调用仍使用 started 中的 model',
    overrides:
        '配置明确覆盖的字段名，可能为 contextWindow、maxInputTokens、maxOutputTokens、modalities。未覆盖时为空数组',
    protocol: '模型协议 openai 或 anthropic',
    platform: '操作系统标识',
    arch: '处理器架构',
    resource: '资源路径或标识',
    digest: 'SHA-256 十六进制内容摘要',
    method: '请求方法名',
    layers: '过滤层列表',
    subscription: '当前连接的订阅 UUID',
    since: '排他起始游标',
    cursor: '已扫描到的事件编号',
    until: '包含该编号的回放上界',
    gap: '请求区间可能已有历史丢失',
    removed: '是否找到订阅并删除',
    changed: '与上次有效快照不同，首次为真',
    hit: '是否命中缓存',
    decision: '是否已配置本地推理',
    code: '错误类别，取消为 CANCELLED',
    message: '脱敏错误说明',
};
export const domains: Record<string, [string, string]> = {
    kernel: ['应用生命周期', '在状态栏显示就绪与停止。退出期间连接可能先关闭。'],
    container: ['依赖注入', '仅在诊断页按组件和 span 查看配对，失败时检查逆序清理。'],
    config: ['配置快照', '仅显示配置是否变化，禁止推断凭据或回显配置。'],
    resource: ['外置资源', '按路径与字节数显示，缺失或验证失败可展开查看错误。'],
    prompt: ['模板', '用摘要比较版本，不从事件还原正文。'],
    environment: ['运行环境', '显示平台、架构和 Shell，环境变量不在协议中。'],
    project: ['项目与规则', '展开规则路径和当前工作目录，只有 change.finished 后切换目录。'],
    session: ['连接会话', '只更新当前连接的会话状态。断线清理可在服务端观察。'],
    agent: ['主回合及子任务', '用 agent 分组、parent 建树。公开文本按 sequence 追加，子任务摘要放入对应卡片。'],
    model: ['模型服务', '单次用量按 model.call 的 span 计一次，避免与回合总计重复累加。'],
    tool: ['工具调用', '显示工具名和结果预览。错误由模型读取，不要据此自动执行命令。'],
    exec: ['命令执行', '合并两个流时按 sequence 排序，分别着色。非零退出码仍是完成，截断后不要自行补跑。'],
    cluster: ['批量调度', '按 index 占位，分配后关联 child。不同子任务可交错，完成次序与输入次序独立。'],
    decision: ['离线建议', '并排展示 options 和 probabilities。不确定时保留空选择，让主模型决定是否向用户提问。'],
    context: ['上下文管理', '展示压缩前后大小和归档位置。rollback 表示未提交副本，已生成的归档可能保留。'],
    socket: ['传输与认证', '诊断页展示连接与请求状态。认证凭据不进入事件。'],
    subscription: ['订阅与回放', '保存 until 并分页，投递失败时将旧会话标记为中断。'],
};
const links: Record<string, string> = {
    'kernel.ready': 'kernel.start',
    'kernel.error': 'kernel.start',
    'config.changed': 'config.load',
    'project.rules': 'project.discover',
    'environment.changed': 'environment.observe',
    'agent.turn.progress': 'agent.turn',
    'agent.turn.cancelling': 'agent.turn',
    'agent.child.partial': 'agent.child',
    'agent.text.delta': 'agent.text',
    'model.cache': 'model.describe 或 socket.request',
    'model.usage': 'model.call',
    'tool.available': 'agent.turn 或 agent.child',
    'tool.validated': 'tool.call',
    'exec.output': 'exec.run',
    'exec.truncated': 'exec.run',
    'cluster.queued': 'cluster.run',
    'cluster.assigned': 'cluster.run',
    'decision.result': 'decision.infer',
    'context.estimate': 'agent.turn 或 agent.child',
    'context.capacity': 'context.compact',
    'context.calibration': 'agent.turn 或 agent.child',
    'context.summarizer': 'context.compact',
    'context.skipped': 'context.compact',
    'context.preview': 'context.compact',
    'context.batch': 'context.archive',
    'context.memory': 'context.compact',
    'context.stage': 'context.compact',
    'context.rollback': 'context.compact',
};
export function sample(entry: Entry, id: number) {
    const { name, fields, layer } = entry;
    const cancelled = name.endsWith('.cancelled'),
        failed = name.endsWith('.failed');
    const domain = name.split('.')[0]!;
    const global =
        ['kernel', 'container'].includes(domain) ||
        name.startsWith('socket.listen') ||
        name.startsWith('decision.unload');
    const data = Object.fromEntries(Object.keys(fields).map((k) => [k, values[k]]));
    if (typeof data.uncertain !== 'undefined' && fields.uncertain === 'n') data.uncertain = 0;
    if (cancelled) Object.assign(data, { code: 'CANCELLED', message: 'Cancelled' });
    if (name === 'model.metadata.started') data.kind = 'get';
    if (name === 'model.describe.finished') data.source = 'provider + config';
    if (name === 'exec.output') data.text = '/work\n';
    if (name === 'context.estimate') data.limit = 1000;
    if (name === 'context.capacity') data.bytes = 8005200;
    if (name === 'context.preview') data.bytes = 24000;

    const related = ['socket', 'subscription', 'session'].includes(domain)
        ? {}
        : { turn: ids.turn, agent: name.startsWith('agent.child') ? ids.child : ids.agent };
    return {
        version: protocol,
        id,
        at: 1798632000000 + id,
        name,
        level:
            failed || name.endsWith('.error') || name === 'subscription.delivery'
                ? 'error'
                : cancelled
                  ? 'warn'
                  : layer === 'diagnostic'
                    ? 'trace'
                    : 'info',
        layer,
        scope: global ? 'kernel' : 'session',
        ...(global
            ? {}
            : {
                  session: ids.session,
                  ...(['socket.connected', 'socket.closed'].includes(name)
                      ? {}
                      : { request: 'r1', ...related, parent: ids.parent }),
              }),
        span: ids.span,
        data,
    };
}
export function order(entry: Entry) {
    const { action, name } = entry;
    if (!action)
        return links[name]
            ? '发生在 ' + links[name] + ' 的执行期间，等待所属操作终态。'
            : '由连接或投递状态变化触发，可独立到达。';
    if (name.endsWith('.started')) return '操作建立时发送，后续同一 span 只接受一个 finished、failed 或 cancelled。';
    return (
        '前置事件为 ' +
        action +
        '.started。' +
        (name.endsWith('.failed')
            ? '操作失败，展示脱敏原因。'
            : name.endsWith('.cancelled')
              ? '外部取消生效，保留已发生的效果。'
              : '成功完成，提交展示结果。') +
        '该 span 不再追加业务进度。'
    );
}
const model = {
    protocol: 'openai',
    id: 'demo',
    displayName: 'Demo Flash',
    source: 'provider',
    contextWindow: 32768,
    maxInputTokens: null,
    maxOutputTokens: 4096,
    streaming: true,
    modalities: ['text', 'image'],
    outputModalities: ['text'],
};
type Rpc = [string, object, object, string, string];
export const rpc: Record<Method, Rpc> = {
    authenticate: [
        '建立连接会话',
        { token: startupExample.token },
        { authenticated: true, session: ids.session, instance: ids.instance },
        'AUTH_FAILED',
        '首个请求，成功后才发送其他请求。凭据错误关闭连接，重复认证返回 ALREADY_AUTHENTICATED。',
    ],
    'chat.start': [
        '启动模型回合',
        { text: '检查当前目录', images: [] },
        {
            turn: ids.turn,
            agent: ids.agent,
            cwd: '/work',
            text: '完成。',
            usage: { calls: 2, input: 120, output: 12, unknown: 0 },
        },
        'TURN_ACTIVE',
        '当前连接同一时间一个回合。请求内推送业务事件，主文本、命令及子任务可交错。chat.cancel 或断连取消，原请求返回 CANCELLED。资源、模型、输出上限或流中断可导致失败。',
    ],
    'chat.cancel': [
        '申请取消当前回合',
        {},
        { cancelled: true },
        'INVALID_PARAMS',
        '与 chat.start 并发调用。没有活动回合或已申请取消时返回 false。取消事件属于原回合，本请求成功不代表原请求已到终态。',
    ],
    'chat.reset': [
        '清空本连接历史并恢复启动目录',
        {},
        { reset: true },
        'TURN_ACTIVE',
        '回合内拒绝，空闲时立即生效。请求内收到 session.reset 的业务事件，不撤销外部效果。',
    ],
    'chat.history': [
        '获取已提交的公开文本历史',
        {},
        {
            cwd: '/work',
            messages: [
                { role: 'user', content: '你好' },
                { role: 'assistant', content: '你好！' },
            ],
        },
        'OUTPUT_LIMIT',
        '可与回合并发，仅读取上次提交的历史。省略工具、内部摘要和图片数据，已压缩的对话可能不再出现。',
    ],
    'model.describe': [
        '获取当前模型信息',
        {},
        {
            ...model,
            source: 'provider + config',
            maxOutputTokens: 2048,
            modalities: ['text'],
            declared: { maxOutputTokens: 4096, modalities: ['text', 'image'] },
        },
        'INTERNAL_ERROR',
        '可并发。优先使用显式协议、官方域名和元数据，不发生成探针。顶层为配置合并后的值。declared 仅列出被配置覆盖的字段及其供应商原值，原值未知为 null。未覆盖时省略 declared。用字段是否存在判断覆盖，两个值相同也算覆盖。名称仅用于展示，缺少时使用 id。',
    ],
    'models.list': [
        '查询供应商模型目录',
        {},
        { protocol: 'openai', source: 'provider', fetchedAt: '2026-12-30T00:00:00.000Z', models: [model] },
        'INTERNAL_ERROR',
        '可并发。元数据缓存有效期五分钟，列表过大返回 OUTPUT_LIMIT。',
    ],
    'models.get': [
        '按供应商标识查询单个模型',
        { id: 'demo' },
        model,
        'INTERNAL_ERROR',
        '可并发。单模型端点缺失时查询目录。响应不包含密钥或供应商原始正文。',
    ],
    'events.subscribe': [
        '注册实时订阅',
        { filter: { layers: ['business'] } },
        { subscription: ids.subscription, until: 88 },
        'SUBSCRIPTION_LIMIT',
        '可并发，最多 32 份。注册时固定 until。早到的 notify 必须先缓存，回放以相同 filter 补齐截止点。',
    ],
    'events.replay': [
        '读取有界历史页',
        { since: 0, until: 88, limit: 128, filter: { prefix: 'exec.' } },
        { events: [], cursor: 88, earliest: 1, until: 88, hasMore: false, gap: false },
        'INVALID_PARAMS',
        '可并发。since 排他，until 包含，缺省为读取时的游标。下一页复用 until 和过滤器，以 cursor 作为 since。gap 为真时提示缺失。',
    ],
    'events.unsubscribe': [
        '停止一份订阅',
        { subscription: ids.subscription },
        { removed: true },
        'INVALID_PARAMS',
        '可并发，重复删除或非本连接的标识返回 false。已发送的通知可能仍在途中。',
    ],
};
