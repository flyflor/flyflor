<script setup lang="ts">
import { computed, ref } from 'vue';
import { LoaderCircle, ChevronRight, Paperclip } from 'lucide-vue-next';
import { format } from './markdown';
import { reply } from './buffer';
import Branch from './branch.vue';
import Copy from './copy.vue';
import { branches } from './tree';
import type { Turn } from './session';
const props = defineProps<{ turn: Turn }>();
const show = ref(false);
const done = computed(() => !!(props.turn.error || props.turn.response));
const tree = computed(() => branches(props.turn.events));
const summary = computed(() => {
    const { commands, children, ms } = props.turn.display ?? {};
    const seconds = ms === undefined ? '' : (ms / 1000).toFixed(1) + ' 秒';
    let title = done.value
        ? props.turn.error
            ? '本次执行已中止'
            : seconds
              ? '已处理 ' + seconds
              : '执行过程'
        : '正在处理';
    if (children) title += ' · ' + children + ' 个子任务';
    if (commands) title += ' · ' + commands + ' 条命令';
    const { text: body, clipped } = reply(props.turn, props.turn.response?.text);
    return { title, body, clipped, html: format(body) };
});
</script>
<template>
    <article>
        <div class="user">
            <div>
                {{ turn.message }}<small v-for="file in turn.images" :key="file"><Paperclip />{{ file }}</small>
            </div>
        </div>
        <button class="progress" :aria-expanded="show" @click="show = !show">
            <LoaderCircle v-if="!done" class="spin" />{{ summary.title }}<ChevronRight :class="{ expanded: show }" />
        </button>
        <div v-if="show" class="steps">
            <small v-if="turn.gap">早期事件已移出本页缓冲区，执行树可能不完整。</small>
            <Branch v-for="item in tree" :key="item.first.span" :node="item" :done="done" />
        </div>
        <div v-if="summary.body" class="content" v-html="summary.html"></div>
        <small v-if="summary.clipped" class="error">本轮公开文本超过 1 MiB，部分内容未显示。</small>
        <p v-if="turn.error" class="error" role="alert">{{ turn.error }}</p>
        <div v-if="done" class="actions">
            <Copy v-if="summary.body" :text="summary.body" />
            <span v-if="turn.response"
                >{{ turn.response.usage.calls }} 次调用 ·
                {{ turn.response.usage.input + turn.response.usage.output }} tokens
                {{ turn.response.usage.unknown ? '（部分用量未知）' : '' }}</span
            >
        </div>
    </article>
</template>
<style lang="scss" scoped>
article {
    padding: 10px 0 20px;
    overflow-wrap: anywhere;
}
.user {
    display: flex;
    justify-content: flex-end;
    padding: 8px 0 24px;
    > div {
        max-width: 85%;
        white-space: pre-wrap;
        background: var(--soft);
        border-radius: 19px;
        padding: 11px 17px;
        line-height: 1.6;
    }
    small {
        display: flex;
        align-items: center;
        gap: 5px;
        color: var(--sub);
    }
}
.progress {
    color: var(--sub);
    font-size: 13px;
    padding: 5px 0;
    gap: 4px;
    svg {
        width: 15px;
        transition: transform 0.15s;
    }
    &:hover {
        color: var(--ink);
        background: none;
    }
}
.expanded {
    transform: rotate(90deg);
}
.steps {
    margin: 6px 0 12px;
    padding: 4px 0;
    small {
        color: var(--warn);
    }
}
.content {
    font-size: 15px;
    line-height: 1.75;
    :deep(p) {
        margin: 0.8em 0;
    }
    :deep(a) {
        color: var(--link);
        text-underline-offset: 3px;
    }
    :deep(code) {
        font-size: 0.9em;
        border-radius: 5px;
        padding: 0.16em 0.35em;
        background: var(--soft);
    }
    :deep(pre) {
        overflow: auto;
        max-height: 500px;
        border: 1px solid var(--line);
        padding: 15px;
        border-radius: 14px;
        background: var(--soft);
    }
    :deep(pre code) {
        padding: 0;
    }
    :deep(blockquote) {
        margin: 8px 0;
        padding: 0 16px;
        border-left: 3px solid var(--line);
        color: var(--sub);
    }
    :deep(table) {
        display: block;
        border-collapse: collapse;
        overflow: auto;
        white-space: nowrap;
    }
    :deep(th),
    :deep(td) {
        border-bottom: 1px solid var(--line);
        padding: 7px 20px 7px 0;
        text-align: left;
    }
    :deep(h1),
    :deep(h2),
    :deep(h3) {
        font-size: 1.15em;
        margin: 1em 0 0.5em;
        line-height: 1.5;
    }
    :deep(ul),
    :deep(ol) {
        padding-left: 1.6em;
    }
}
.error {
    color: var(--warn);
    font-size: 14px;
}
.actions {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--sub);
    font-size: 12px;
    margin: 4px 0 0 -6px;
}
</style>
