<script setup lang="ts">
import { computed, ref } from 'vue';
import {
    Ban,
    Bot,
    CheckCircle2,
    ChevronRight,
    Circle,
    CircleAlert,
    CircleHelp,
    ListChecks,
    LoaderCircle,
    Maximize2,
    Minimize2,
    Square,
} from 'lucide-vue-next';
import { progress, type Batch, type Member } from './workspace';

const props = defineProps<{ batch?: Batch; turn?: string; cancelling: boolean }>();
const emit = defineEmits<{ inspect: [worker: Member]; cancel: [] }>();
const summary = computed(() => progress(props.batch, props.turn));
const expanded = ref(true);
const heading = ref<HTMLButtonElement>();
const states = {
    running: { icon: LoaderCircle, label: '运行中' },
    queued: { icon: Circle, label: '排队中' },
    finished: { icon: CheckCircle2, label: '已完成' },
    cancelled: { icon: Ban, label: '已取消' },
    failed: { icon: CircleAlert, label: '失败' },
    unknown: { icon: CircleHelp, label: '记录不全' },
};
function collapse() {
    expanded.value = false;
    heading.value?.focus();
}
function inspect() {
    const jobs = summary.value?.jobs;
    const current = jobs?.find((w) => w.state === 'running') ?? jobs?.[0];
    if (current) emit('inspect', current);
}
</script>
<template>
    <section v-if="summary && batch" aria-label="活动子任务" @keydown.esc.stop="collapse">
        <button
            ref="heading"
            class="heading"
            :aria-expanded="expanded"
            :title="expanded ? '收起任务清单' : '展开任务清单'"
            @click="expanded = !expanded"
        >
            <ListChecks />
            <span class="crop" aria-live="polite">
                已完成 {{ summary.finished
                }}<template v-if="summary.total"> / {{ summary.total }}</template> 项任务<template
                    v-if="summary.failed"
                >
                    · {{ summary.failed }} 项失败</template
                ><template v-if="summary.cancelled"> · {{ summary.cancelled }} 项取消</template>
            </span>
            <div class="space" />
            <component :is="expanded ? Minimize2 : Maximize2" />
        </button>
        <div v-if="expanded" class="jobs">
            <button
                v-for="worker in batch.workers"
                :key="worker.span"
                :class="worker.state"
                :title="worker.task + ' · ' + states[worker.state].label"
                @click="emit('inspect', worker)"
            >
                <component :is="states[worker.state].icon" :class="{ spin: worker.state === 'running' }" />
                <span class="number">{{ worker.index + 1 }}.</span>
                <span class="task crop" dir="auto">{{ worker.task }}</span>
                <small>{{ states[worker.state].label }}</small>
            </button>
        </div>
        <div class="footer">
            <button class="status" title="查看活动子任务的时间线" @click="inspect">
                <Bot />
                <span class="crop" aria-live="polite">
                    <template v-if="cancelling">正在停止 {{ summary.jobs.length }} 个子任务</template>
                    <template v-else>
                        {{ summary.running }} <span class="unit">个子任务</span>运行中<template v-if="summary.queued">
                            · {{ summary.queued }} <span class="unit">个</span>排队中</template
                        >
                    </template>
                </span>
                <div class="space" />
                <ChevronRight />
            </button>
            <button
                class="icon stop"
                aria-label="停止整个回合"
                title="停止整个回合，包括所有活动子任务"
                :disabled="cancelling"
                @click="emit('cancel')"
            >
                <Square fill="currentColor" />
            </button>
        </div>
    </section>
</template>
<style lang="scss" scoped>
section {
    margin: 0 20px -16px;
    padding-bottom: 16px;
    color: var(--sub);
    background: var(--shelf);
    border: 1px solid var(--edge);
    border-bottom: none;
    border-radius: 17px 17px 0 0;
    font-size: 13px;
    overflow: hidden;
}
button {
    padding: 0 12px;
    width: 100%;
    text-align: left;
    justify-content: flex-start;
    border-radius: 0;
    &:hover {
        color: var(--ink);
    }
    &:focus-visible {
        outline-offset: -2px;
    }
    svg {
        width: 14px;
        height: 14px;
    }
}
.heading {
    height: 34px;
    gap: 5px;
    svg:last-child {
        width: 12px;
    }
}
.jobs {
    max-height: min(24dvh, 152px);
    padding: 3px 0;
    overflow: auto;
    background: var(--list);
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--focus) transparent;
    button {
        height: 24px;
        gap: 6px;
        color: var(--ink);
        svg {
            width: 11px;
            height: 11px;
            color: var(--sub);
        }
    }
    small {
        flex-shrink: 0;
        margin-left: auto;
        color: var(--sub);
        font-size: 12px;
    }
    .number {
        font-variant-numeric: tabular-nums;
    }
    .finished .task {
        text-decoration: line-through;
    }
    .queued,
    .cancelled,
    .unknown {
        color: var(--sub);
    }
    .failed,
    .failed svg,
    .failed small {
        color: var(--warn);
    }
}
.footer {
    display: flex;
    align-items: center;
    position: relative;
}
.status {
    height: 42px;
    gap: 7px;
    .space {
        min-width: 30px;
    }
    svg:last-child {
        width: 13px;
    }
}
button.stop {
    width: 28px;
    height: 28px;
    padding: 0;
    position: absolute;
    right: 33px;
    justify-content: center;
    border-radius: 7px;
    svg {
        width: 10px;
        height: 10px;
    }
}
@media (min-width: 761px) and (max-height: 610px) {
    section {
        margin-inline: 16px;
        border-radius: 14px 14px 0 0;
    }
    .heading {
        height: 28px;
    }
    .jobs {
        padding: 3px 0;
        button {
            height: 20px;
            gap: 5px;
        }
        button svg {
            width: 9px;
            height: 9px;
        }
    }
    .status {
        height: 36px;
    }
}
@media (max-width: 760px) {
    section {
        margin-inline: 8px;
    }
    .jobs button {
        height: 34px;
    }
    .heading {
        height: 38px;
    }
    button.stop {
        width: 34px;
        height: 34px;
        right: 25px;
    }
}
@media (max-width: 360px) {
    .unit {
        display: none;
    }
    .status {
        gap: 4px;
        padding-inline: 9px;
    }
    .heading {
        font-size: 12px;
    }
}
@media (max-height: 420px) {
    .jobs {
        max-height: 18dvh;
    }
    .heading,
    .status {
        height: 32px;
    }
}
</style>
