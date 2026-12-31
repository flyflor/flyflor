<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import {
    ChevronDown,
    ChevronRight,
    Folder,
    FolderOpen,
    LoaderCircle,
    Check,
    Clock3,
    CircleAlert,
    Ban,
    CircleHelp,
} from 'lucide-vue-next';
import type { Session } from './session';
import { workspaces, type Member } from './workspace';
const props = defineProps<{ threads: Session[]; current: Session; selected?: string }>();
const emit = defineEmits<{ select: [session: Session]; inspect: [session: Session, worker: Member] }>();
const groups = computed(() => workspaces(props.threads));
const closed = reactive(new Set<string>()),
    hidden = reactive(new Set<string>());
const states = {
    queued: { label: '排队中', icon: Clock3 },
    running: { label: '运行中', icon: LoaderCircle },
    finished: { label: '已完成', icon: Check },
    cancelled: { label: '已取消', icon: Ban },
    failed: { label: '失败', icon: CircleAlert },
    unknown: { label: '记录不全', icon: CircleHelp },
} as const;
function toggle(set: Set<string>, key: string) {
    if (set.has(key)) set.delete(key);
    else set.add(key);
}
watch(
    () => [props.current.key, props.current.cwd],
    () => closed.delete(props.current.cwd),
);
watch(
    () => props.current.workers[0]?.span,
    () => hidden.delete(props.current.key),
);
watch(groups, (next) => {
    for (const path of closed) if (!next.some((group) => group.directory === path)) closed.delete(path);
    for (const id of hidden) if (!props.threads.some((s) => s.key === id)) hidden.delete(id);
});
</script>
<template>
    <div class="projects">
        <section v-for="group in groups" :key="group.directory" :aria-label="group.label">
            <button
                class="folder"
                :title="group.directory"
                :aria-expanded="!closed.has(group.directory)"
                @click="toggle(closed, group.directory)"
            >
                <component :is="closed.has(group.directory) ? Folder : FolderOpen" />
                <span class="crop" dir="auto">{{ group.label }}</span>
                <component :is="closed.has(group.directory) ? ChevronRight : ChevronDown" />
            </button>
            <template v-if="!closed.has(group.directory)">
                <div class="thread" v-for="item in group.threads" :key="item.key">
                    <div class="row" :class="{ current: item === current }">
                        <button
                            class="choose"
                            :aria-current="item === current ? 'page' : undefined"
                            :title="item.title"
                            @click="emit('select', item)"
                        >
                            <LoaderCircle v-if="item.busy" class="spin" />
                            <span class="crop" dir="auto">{{ item.title }}</span>
                            <small v-if="!item.workers.length && item.turns.length">{{
                                new Date(item.updated).toLocaleTimeString('zh-CN', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                })
                            }}</small>
                        </button>
                        <button
                            v-if="item.workers.length"
                            class="expand"
                            :aria-label="(hidden.has(item.key) ? '展开' : '收起') + item.workers.length + ' 个子任务'"
                            :aria-expanded="!hidden.has(item.key)"
                            @click="toggle(hidden, item.key)"
                        >
                            <component :is="hidden.has(item.key) ? ChevronRight : ChevronDown" />
                        </button>
                    </div>
                    <div v-if="!hidden.has(item.key) && item.workers.length" class="workers">
                        <button
                            v-for="worker in item.workers"
                            :key="worker.span"
                            :class="['worker', worker.state]"
                            :aria-pressed="worker.agent === selected"
                            :title="worker.task + ' · ' + states[worker.state].label"
                            @click="emit('inspect', item, worker)"
                        >
                            <component :is="states[worker.state].icon" :class="{ spin: worker.state === 'running' }" />
                            <span class="crop" dir="auto">{{ worker.task }}</span>
                            <small>{{ states[worker.state].label }}</small>
                        </button>
                    </div>
                </div>
            </template>
        </section>
    </div>
</template>
<style lang="scss" scoped>
.projects {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    user-select: none;
    margin: 0 -4px;
    padding: 0 4px 4px;
}
section + section {
    margin-top: 5px;
}
button {
    width: 100%;
    min-width: 0;
    justify-content: flex-start;
    gap: 8px;
    text-align: left;
    font-size: 13px;
    line-height: 18px;
    height: 32px;
    padding: 0 9px;
}
.folder {
    color: var(--sub);
    gap: 9px;
    svg {
        width: 16px;
        height: 16px;
    }
    svg:last-child {
        margin-left: auto;
        width: 13px;
        opacity: 0;
    }
    &:hover svg:last-child,
    &:focus-visible svg:last-child,
    &[aria-expanded='false'] svg:last-child {
        opacity: 1;
    }
}
.row {
    display: flex;
    align-items: center;
    border-radius: 8px;
    &.current {
        background: var(--active);
    }
    &:hover {
        background: var(--hover);
    }
    .choose:hover {
        background: none;
    }
}
.choose {
    flex: 1;
    padding-left: 30px;
    svg {
        margin-left: -22px;
    }
}
.expand {
    width: 29px;
    padding: 0;
    justify-content: center;
}
.worker {
    padding-left: 8px;
    gap: 6px;
    height: 29px;
    font-size: 12.5px;
    color: var(--sub);
    &[aria-pressed='true'] {
        background: var(--active);
        color: var(--ink);
    }
    &.failed {
        color: var(--warn);
    }
    &.running {
        color: var(--ink);
        small {
            color: var(--link);
        }
    }
    small {
        color: inherit;
    }
}
.choose svg,
.worker svg,
.expand svg {
    height: 14px;
    width: 14px;
    color: var(--sub);
}
.workers {
    margin: 1px 0 4px 19px;
    border-left: 1px solid var(--line);
    padding-left: 3px;
}
small {
    flex-shrink: 0;
    margin-left: auto;
    color: var(--sub);
    font-size: 11px;
}
@media (min-width: 761px) and (max-height: 610px) {
    button,
    .worker {
        height: 26px;
    }
    button {
        padding-inline: 7px;
        gap: 7px;
    }
    .folder {
        gap: 6px;
    }
    .folder svg {
        width: 13px;
        height: 13px;
    }
    .choose {
        padding-left: 26px;
    }
    .choose svg {
        margin-left: -18px;
    }
    .worker svg,
    .choose svg {
        width: 11px;
        height: 11px;
    }
    .workers {
        margin-left: 12px;
    }
}
</style>
