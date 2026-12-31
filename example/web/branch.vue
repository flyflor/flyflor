<script setup lang="ts">
import { computed, ref } from 'vue';
import {
    ChevronRight,
    Terminal,
    Layers,
    Network,
    Bot,
    CircleAlert,
    LoaderCircle,
    FileText,
    ArrowDownToLine,
    Brain,
    CheckCheck,
} from 'lucide-vue-next';
import type { Branch } from './tree';
import Copy from './copy.vue';
const props = defineProps<{ node: Branch; done: boolean }>();
const expanded = ref(props.node.first.name === 'cluster.run.started' && props.node.first.data.kind === 'tasks');
const terminal = computed(() => props.node.items.find((item) => /[.](finished|failed|cancelled)$/.test(item.name)));
const failure = computed(() => {
    const e = terminal.value;
    return e && 'message' in e.data ? e.data.message : '';
});
const abnormal = computed(
    () => !!failure.value || (terminal.value?.name === 'exec.run.finished' && terminal.value.data.exitCode !== 0),
);
const output = computed(() => props.node.items.filter((e) => e.name === 'exec.output'));
const detail = computed(() => {
    const first = props.node.first;
    switch (first.name) {
        case 'model.call.started':
            return {
                title:
                    first.data.role === 'summary'
                        ? '生成摘要'
                        : first.data.role === 'child'
                          ? '子任务推理'
                          : '模型调用',
                icon: Brain,
                content: first.data.model + ' · ' + first.data.messages + ' 条消息',
            };
        case 'agent.child.started':
            return {
                title: '子任务 ' + (first.data.index + 1) + ' · ' + first.data.task,
                icon: Bot,
                content: first.data.cwd,
            };
        case 'exec.run.started':
            return { title: first.data.command, icon: Terminal, content: first.data.cwd };
        case 'project.discover.started':
            return { title: '读取项目规则', icon: FileText, content: first.data.cwd };
        case 'project.change.started':
            return { title: '切换工作目录', icon: FileText, content: first.data.cwd };
        case 'cluster.run.started':
            return {
                title:
                    first.data.kind === 'tasks'
                        ? '并行执行 ' + first.data.count + ' 个子任务'
                        : '本地判断 ' + first.data.count + ' 项',
                icon: Network,
            };
        case 'decision.infer.started':
            return { title: '本地模型推理', icon: CheckCheck };
        case 'context.compact.started':
            return { title: '压缩上下文', icon: Layers };
        case 'context.exchange.started':
            return { title: '合并工具交换', icon: Layers };
        case 'context.archive.started':
            return { title: '归档工具输出', icon: ArrowDownToLine };
        case 'tool.call.started':
            return failure.value ? { title: first.data.tool, icon: CircleAlert } : undefined;
        case 'resource.image.started':
            return { title: '读取图片', icon: FileText, content: first.data.path };
        default:
            return undefined;
    }
});
</script>
<template>
    <div v-if="detail" class="step">
        <button
            class="summary"
            :class="{ warning: abnormal }"
            :aria-expanded="expanded"
            :title="detail.title"
            @click="expanded = !expanded"
        >
            <ChevronRight :class="{ expanded }" /><component :is="detail.icon" /><span class="crop">{{
                detail.title
            }}</span>
            <small v-if="node.queued && !done">排队中</small>
            <small v-else-if="!terminal && !done" class="running"><LoaderCircle class="spin" />执行中</small>
            <small v-else-if="terminal && 'ms' in terminal.data">
                {{
                    terminal.name.endsWith('.cancelled')
                        ? '已取消 · '
                        : terminal.name.endsWith('.failed')
                          ? '失败 · '
                          : node.first.name === 'agent.child.started'
                            ? '已完成 · '
                            : ''
                }}{{ terminal.data.ms }} ms
            </small>
            <small v-else>未记录终态</small>
        </button>
        <div v-if="expanded" class="details">
            <code v-if="detail.content">{{ detail.content }}</code>
            <div v-if="failure" class="warning">{{ failure }}</div>
            <template v-if="node.first.name === 'exec.run.started'">
                <div class="shell">
                    <code>{{ node.first.data.command }}</code><Copy :text="node.first.data.command" />
                </div>
                <pre
                    v-if="output.length"
                ><span v-for="e in output" :key="e.id" :class="e.data.stream">{{e.data.text}}</span></pre>
            </template>
            <template v-for="e in node.items" :key="e.id">
                <div v-if="e.name === 'context.capacity'">
                    消息和工具共 {{ e.data.bytes.toLocaleString() }} 字节，超过
                    {{ e.data.byteLimit.toLocaleString() }} 字节上限
                </div>
                <div v-if="e.name === 'model.usage'">
                    {{
                        e.data.known
                            ? '输入 ' + e.data.input + ' · 输出 ' + e.data.output + ' tokens'
                            : '供应商未上报用量'
                    }}
                </div>
                <div v-else-if="e.name === 'model.call.finished'">停止原因 {{ e.data.stop || '未知' }}</div>
                <div v-else-if="e.name === 'agent.child.finished'">
                    {{ e.data.summary }}
                    <div v-if="e.data.truncated">子任务摘要已截断</div>
                    <div>
                        {{ e.data.calls }} 次调用 · {{ e.data.input + e.data.output }} tokens{{
                            e.data.unknown ? '（部分用量未知）' : ''
                        }}
                    </div>
                </div>
                <div v-else-if="e.name === 'agent.child.partial'">
                    已记录 {{ e.data.calls }} 次调用 · {{ e.data.input + e.data.output }} tokens{{
                        e.data.unknown ? '（部分用量未知）' : ''
                    }}
                </div>
                <div v-else-if="e.name === 'project.rules'">
                    {{ e.data.files.length ? e.data.files.join('\n') : '此目录没有项目规则' }}
                </div>
                <div v-else-if="e.name === 'exec.truncated'">输出已截断，保留前 {{ e.data.limit }} 字节</div>
                <div v-else-if="e.name === 'exec.run.finished'">
                    退出码 {{ e.data.exitCode ?? e.data.signal }} · {{ e.data.bytes }} 字节
                </div>
                <div v-else-if="e.name === 'context.preview'">
                    工具预览 · {{ e.data.bytes.toLocaleString() }} → {{ e.data.visible.toLocaleString() }} 字节{{
                        e.data.retained ? ' · 暂存原文' : ''
                    }}
                </div>
                <div v-else-if="e.name === 'context.memory'">
                    {{ e.data.folded ? '折叠摘要' : '生成摘要' }} · 保留 {{ e.data.count }} 条原文片段 ·
                    {{ e.data.bytes }} 字节
                </div>
                <div v-else-if="e.name === 'context.skipped'">
                    保留原文 · {{ e.data.oversized }} 组超过摘要窗口 · {{ e.data.unchanged }} 组摘要未缩短
                </div>
                <div v-else-if="e.name === 'context.stage'">
                    {{ e.data.stage.toUpperCase() }} · {{ e.data.before }} → {{ e.data.after }} tokens
                </div>
                <div v-else-if="e.name === 'context.batch'">
                    已保留 {{ e.data.count }} 项子任务预览 · {{ e.data.errors }} 项失败 · {{ e.data.previewBytes }} 字节
                </div>
                <div v-else-if="e.name === 'context.archive.finished'">{{ e.data.artifact }}</div>
                <div v-else-if="e.name === 'context.rollback'">已回滚压缩</div>
                <div v-else-if="e.name === 'decision.result'">
                    {{ e.data.uncertain ? '不确定' : e.data.choice }}
                    <div v-for="(label, i) in e.data.options" :key="i">
                        {{ label }} · {{ ((e.data.probabilities[i] ?? 0) * 100).toFixed(1) }}%
                    </div>
                </div>
            </template>
            <Branch v-for="child in node.children" :key="child.first.span" :node="child" :done="done" />
        </div>
    </div>
    <template v-else
        ><Branch v-for="child in node.children" :key="child.first.span" :node="child" :done="done"
    /></template>
</template>
<style lang="scss" scoped>
.step {
    max-width: 100%;
    font-size: 13px;
    color: var(--sub);
    line-height: 1.7;
}
.summary {
    width: 100%;
    gap: 6px;
    justify-content: flex-start;
    text-align: left;
    padding: 6px 4px;
    svg {
        width: 15px;
        height: 15px;
        transition: transform 0.15s;
    }
    &:hover {
        color: var(--ink);
    }
    small {
        margin-left: auto;
        white-space: nowrap;
    }
}
.running {
    display: flex;
    align-items: center;
    gap: 4px;
}
.expanded {
    transform: rotate(90deg);
}
.details {
    margin: 0 0 6px 11px;
    border-left: 1px solid var(--line);
    padding: 4px 0 4px 14px;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
.shell {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--ink);
}
pre {
    max-height: 310px;
    overflow: auto;
    white-space: pre-wrap;
    background: var(--soft);
    color: var(--ink);
    padding: 12px;
    border-radius: 10px;
    margin: 6px 0;
}
.warning,
.stderr {
    color: var(--warn);
}
</style>
