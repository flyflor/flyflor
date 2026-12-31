<script setup lang="ts">
import { reactive, ref, computed, watch } from 'vue';
import { X, Search } from 'lucide-vue-next';
import { agents, selectEvents } from './filter';
import type { Focus } from './workspace';
import type { Session } from './session';
const props = defineProps<{ session: Session; focus?: Focus }>();
const emit = defineEmits<{ close: []; selection: [target: Focus | undefined] }>();
const filter = reactive({
    diagnostic: false,
    query: '',
    turn: props.focus?.turn ?? '',
    agent: props.focus?.agent ?? '',
    level: '',
});
watch(
    () => [filter.turn, filter.agent],
    () => emit('selection', filter.agent ? { turn: filter.turn, agent: filter.agent } : undefined),
);
const count = ref(100);
const entries = computed(() => props.session.turns.flatMap((t) => t.events));
const choices = computed(() => {
    const list = agents(entries.value, filter.turn);
    for (const row of props.session.workers) {
        if (!filter.turn || filter.turn === row.turn)
            list.set(row.agent, '子任务 ' + (row.index + 1) + ' · ' + row.task.slice(0, 48));
    }
    return list;
});
const items = computed(() => selectEvents(entries.value, filter));
watch(filter, () => (count.value = 100));
watch(
    () => filter.turn,
    () => (filter.agent = ''),
);
watch(choices, (values) => {
    if (filter.agent && !values.has(filter.agent)) filter.agent = '';
});
watch(
    () => props.session.turns[0]?.id,
    () => {
        if (filter.turn && !props.session.turns.some((turn) => turn.id === filter.turn)) filter.turn = '';
    },
);
</script>
<template>
    <aside>
        <header>
            事件时间线 <span>{{ items.length }}</span><button
                class="icon"
                aria-label="关闭时间线"
                @click="$emit('close')"
            >
                <X />
            </button>
        </header>
        <div class="search">
            <Search /><input v-model="filter.query" placeholder="事件名或 span" aria-label="筛选事件名" />
        </div>
        <div class="filters">
            <select v-model="filter.turn" aria-label="筛选回合">
                <option value="">全部回合</option>
                <option v-for="(turn, i) in session.turns" :key="turn.id" :value="turn.id">
                    第 {{ i + 1 }} 轮 · {{ turn.message.slice(0, 36) }}
                </option>
            </select>
            <select v-model="filter.agent" aria-label="筛选 Agent">
                <option value="">全部 Agent</option>
                <option v-for="[id, name] in choices" :key="id" :value="id">{{ name }}</option>
            </select>
            <select v-model="filter.level" aria-label="筛选级别">
                <option value="">全部级别</option>
                <option v-if="filter.diagnostic" value="trace">trace</option>
                <option v-for="level in ['info', 'warn', 'error']" :key="level" :value="level">{{ level }}</option>
            </select>
            <label
                ><input
                    type="checkbox"
                    v-model="filter.diagnostic"
                    @change="filter.level === 'trace' && (filter.level = '')"
                />
                包含诊断事件</label
            >
        </div>
        <section>
            <p v-if="!items.length">没有匹配的事件</p>
            <details v-for="item in items.slice(0, count)" :key="item.id">
                <summary>
                    <small>#{{ item.id }}</small> {{ item.name }}
                </summary>
                <pre>{{ JSON.stringify(item, null, 2) }}</pre>
            </details>
            <button v-if="items.length > count" @click="count += 100">加载更早的事件</button>
            <small v-if="session.gap || session.turns.some((t) => t.gap)">部分历史已移出缓冲区</small>
        </section>
    </aside>
</template>
<style lang="scss" scoped>
aside {
    background: var(--paper);
    width: clamp(292px, 29vw, 440px);
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    border-left: 1px solid var(--line);
    font-size: 13px;
    z-index: 8;
    padding: 0 13px;
}
header,
.search,
label {
    display: flex;
    align-items: center;
    gap: 6px;
}
header {
    font-weight: 560;
    height: 46px;
    font-size: 14px;
    span {
        font-size: 12px;
        color: var(--sub);
    }
    button {
        margin-left: auto;
    }
}
.search {
    padding: 8px;
    border-radius: 10px;
    background: var(--soft);
    color: var(--sub);
    input {
        min-width: 0;
        flex: 1;
        font: inherit;
        color: var(--ink);
        outline: none;
        border: 0;
        background: none;
    }
}
.filters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    margin: 8px 0 12px;
    select {
        background: var(--paper);
        border: 1px solid var(--line);
        border-radius: 8px;
        padding: 6px;
        min-width: 0;
        color: var(--sub);
        font: inherit;
        font-size: 12px;
        text-overflow: ellipsis;
    }
}
label {
    font-size: 12px;
    color: var(--sub);
    padding: 4px 0;
    cursor: pointer;
}
section {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px 0 12px;
    small,
    p {
        color: var(--sub);
    }
}
details {
    padding: 7px 4px;
    border-top: 1px solid var(--line);
    summary {
        cursor: pointer;
        overflow-wrap: anywhere;
    }
    pre {
        font-size: 12px;
        line-height: 1.6;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        background: var(--soft);
        padding: 10px;
        border-radius: 12px;
        max-height: 350px;
        overflow: auto;
    }
}
@media (max-width: 1040px) {
    aside {
        position: absolute;
        inset: 0 0 0 auto;
        width: min(420px, 95vw);
        box-shadow: var(--shadow);
    }
}
</style>
