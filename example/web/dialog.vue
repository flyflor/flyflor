<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { X, FolderOpen, Terminal, Network, Search, LogOut } from 'lucide-vue-next';
import { version, protocol } from '../../docs/protocol/types';
import type { Session, Panel } from './session';
import Copy from './copy.vue';
const props = defineProps<{ session: Session; sessions: Session[]; kind: Panel; theme: string }>();
const emit = defineEmits<{ close: []; select: [session: Session]; remove: []; theme: [value: string]; logout: [] }>();
const labels: Record<Panel, string> = {
    search: '搜索对话',
    image: '添加图片路径',
    permissions: '执行权限',
    model: '模型信息',
    tools: '可用工具',
    project: '工作目录',
    settings: '设置',
    context: '上下文用量',
    reset: '重置对话',
    delete: '删除对话',
    help: '键盘快捷键',
    rename: '重命名对话',
};
const limits = {
    contextWindow: '上下文窗口',
    maxInputTokens: '最大输入',
    maxOutputTokens: '最大输出',
    modalities: '输入类型',
} as const;
function display(value: number | string[] | null | undefined) {
    if (value == null) return '未知';
    if (typeof value === 'number') return value.toLocaleString('zh-CN');
    return value.map((item) => (item === 'text' ? '文本' : item === 'image' ? '图片' : item)).join('、');
}
const capabilities = computed(() => {
    const model = props.session.model;
    if (!model) return [];
    return (Object.keys(limits) as Array<keyof typeof limits>).map((key) => {
        const overridden = !!model.declared && Object.hasOwn(model.declared, key);
        return {
            label: limits[key],
            current: display(model[key]),
            overridden,
            declared: display(overridden ? model.declared?.[key] : model[key]),
        };
    });
});
const dialog = ref<HTMLDialogElement>();
const query = ref(props.kind === 'rename' ? props.session.title : '');
const matches = computed(() =>
    props.sessions.filter((s) =>
        [s.title, ...s.turns.map((t) => t.message + ' ' + (t.response?.text ?? ''))]
            .join(' ')
            .toLowerCase()
            .includes(query.value.trim().toLowerCase()),
    ),
);
const last = computed(() => props.session.gauge);
const stages = computed(() => props.session.context.changes);
const branches = computed(() =>
    props.session.workers.map((worker) => ({ worker, estimate: worker.reading?.estimate, usage: worker.usage })),
);
const labelsByState = {
    running: '运行中',
    queued: '排队中',
    finished: '已完成',
    failed: '失败',
    cancelled: '已取消',
    unknown: '记录不全',
};
function submit() {
    const text = query.value.trim();
    if (!text) return;
    if (props.kind === 'image' && props.session.images.length < 4 && !props.session.images.includes(text))
        props.session.images.push(text);
    if (props.kind === 'rename') props.session.title = text.slice(0, 80);
    emit('close');
}
onMounted(() => {
    dialog.value?.showModal();
    dialog.value?.querySelector('input')?.focus();
    if (props.kind === 'model' && props.session.status !== 'closed') void props.session.describe();
});
onBeforeUnmount(() => dialog.value?.close());
</script>
<template>
    <dialog ref="dialog" aria-labelledby="title" @cancel.prevent="emit('close')" @click.self="emit('close')">
        <section>
            <header>
                <strong id="title">{{ labels[kind] }}</strong><button
                    aria-label="关闭"
                    class="icon"
                    @click="emit('close')"
                >
                    <X />
                </button>
            </header>
            <template v-if="kind === 'search'">
                <div class="search">
                    <Search /><input
                        v-model="query"
                        placeholder="搜索消息或标题"
                        aria-label="搜索消息或标题"
                        @keydown.enter="matches[0] && emit('select', matches[0])"
                    />
                </div>
                <div class="choices">
                    <button v-for="s in matches" :key="s.key" @click="emit('select', s)">
                        <span class="crop">{{ s.title }}</span><small>{{ s.turns.length }} 轮</small>
                    </button>
                    <p v-if="!matches.length">没有匹配的对话</p>
                </div>
            </template>
            <template v-if="kind === 'project'"
                ><div class="path">
                    <FolderOpen /><code>{{ session.cwd }}</code
                    ><Copy :text="session.cwd" />
                </div>
                <p>
                    可以在消息里要求模型切换工作目录，切换后会重新加载项目规则。每个对话和子任务分别维护当前目录。
                </p></template
            >
            <form v-if="kind === 'image' || kind === 'rename'" @submit.prevent="submit">
                <p v-if="kind === 'image'">
                    请输入内核所在{{ session.remote ? '服务器隔离工作区' : '电脑' }}中的文件路径，每条消息最多 4
                    张图片。{{
                        session.model?.modalities && !session.model.modalities.includes('image')
                            ? '当前模型配置只接受文本。'
                            : ''
                    }}
                </p>
                <input
                    v-model="query"
                    :maxlength="kind === 'image' ? 4096 : 80"
                    required
                    :placeholder="kind === 'image' ? 'images/sample.png' : '对话名称'"
                    :aria-label="kind === 'image' ? '图片路径' : '对话名称'"
                />
                <button
                    class="primary"
                    :disabled="
                        !query.trim() ||
                        (kind === 'image' &&
                            (session.images.length >= 4 ||
                                session.images.includes(query.trim()) ||
                                !!(session.model?.modalities && !session.model.modalities.includes('image'))))
                    "
                >
                    {{ kind === 'image' ? '添加' : '保存' }}
                </button>
            </form>
            <template v-if="kind === 'permissions'"
                ><p>
                    {{
                        session.remote
                            ? '模型在服务器的隔离环境中执行命令，工作区文件可跨对话共享。'
                            : '模型可以使用当前用户权限在本机执行 Shell 命令。请只在信任的目录中工作。'
                    }}
                </p>
                <p>停止生成会取消当前回合。已经写入的文件和其他操作产生的效果不会自动撤销。</p></template
            >
            <template v-if="kind === 'model'">
                <p v-if="session.modelError" role="alert">{{ session.modelError }}</p>
                <div v-else-if="session.model" class="profile">
                    <strong dir="auto">{{ session.model.displayName ?? session.model.id }}</strong>
                    <div class="identity">
                        <code>{{ session.model.id }}</code><Copy :text="session.model.id" />
                        <span>{{ session.model.protocol === 'openai' ? 'OpenAI' : 'Anthropic' }} 兼容</span>
                    </div>
                    <table aria-label="模型能力与生效配置">
                        <thead>
                            <tr>
                                <th scope="col">能力</th>
                                <th scope="col">供应商</th>
                                <th scope="col">当前配置</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="row in capabilities" :key="row.label">
                                <th scope="row">{{ row.label }}</th>
                                <td>{{ row.declared }}</td>
                                <td :class="{ override: row.overridden }">
                                    {{ row.current }}<span v-if="row.overridden" aria-label="显式设置"> *</span>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <p>
                        窗口和限额以 token 计。<template v-if="session.model.declared"
                            >星号表示配置文件中显式设置的值。</template
                        >
                    </p>
                    <dl>
                        <div>
                            <dt>输出类型</dt>
                            <dd>{{ display(session.model.outputModalities) }}</dd>
                        </div>
                        <div>
                            <dt>供应商支持流式输出</dt>
                            <dd>
                                {{ session.model.streaming === null ? '未知' : session.model.streaming ? '是' : '否' }}
                            </dd>
                        </div>
                    </dl>
                    <p v-if="['config', 'unavailable'].includes(session.model.source)">
                        未取得供应商元数据，未知能力不作推断。
                    </p>
                </div>
                <p v-else>正在读取模型元数据…</p>
            </template>
            <template v-if="kind === 'tools'"
                ><h3><Terminal /> exec</h3>
                <p>在系统 Shell 中运行命令，或切换当前 Agent 的工作目录。</p>
                <h3><Network /> cluster</h3>
                <p>把独立任务交给并行子 Agent，或批量执行本地 ONNX 判断。子任务只能使用 exec。</p></template
            >
            <template v-if="kind === 'settings'">
                <div class="setting">
                    外观<select
                        :value="theme"
                        aria-label="外观"
                        @change="emit('theme', ($event.target as HTMLSelectElement).value)"
                    >
                        <option value="system">跟随系统</option>
                        <option value="light">浅色</option>
                        <option value="dark">深色</option>
                    </select>
                </div>
                <div class="setting">
                    运行环境<span>{{ session.demo ? '隔离演示' : session.remote ? '远程工作区' : '本机内核' }}</span>
                </div>
                <div class="setting">
                    Flyflor<span>{{ version }} · v{{ protocol }}</span>
                </div>
                <p>每个对话使用独立连接。刷新或退出后会话会清空，进行中的任务会停止。</p>
                <button class="logout" @click="emit('logout')"><LogOut />退出登录</button>
            </template>
            <template v-if="kind === 'context'">
                <p v-if="last">
                    最近一次主模型请求预计使用 {{ last.tokens.toLocaleString() }} /
                    {{ last.limit.toLocaleString() }} tokens
                </p>
                <p v-else-if="session.turns.length">尚无可用的主模型输入估算。</p>
                <p v-else>发出第一条消息后，这里会显示上下文用量。</p>
                <p v-if="session.gap || session.turns.some((t) => t.gap)">部分历史已移出缓冲区，压缩明细可能不完整。</p>
                <progress v-if="last" :value="last.tokens" :max="last.limit" />
                <p v-if="last?.observed != null">供应商上报输入 {{ last.observed.toLocaleString() }} tokens</p>
                <template v-if="branches.length">
                    <h3><Network />最近一批子任务</h3>
                    <div v-for="{ worker, estimate, usage } in branches" :key="worker.span" class="budget">
                        <div>
                            <strong class="crop" :title="worker.task">{{ worker.index + 1 }}. {{ worker.task }}</strong>
                            <small>{{ labelsByState[worker.state] }}</small>
                        </div>
                        <template v-if="estimate">
                            <progress
                                :value="estimate.tokens"
                                :max="estimate.limit"
                                :aria-label="'子任务 ' + (worker.index + 1) + ' 上下文'"
                            />
                            <small
                                >估算 {{ display(estimate.tokens) }} / {{ display(estimate.limit)
                                }}<template v-if="estimate.observed != null">
                                    · 实际输入 {{ display(estimate.observed) }}</template
                                ></small
                            >
                        </template>
                        <small v-if="usage"
                            >共 {{ usage.calls }} 次调用 · {{ display(usage.input + usage.output) }} tokens{{
                                usage.unknown ? '（部分用量未知）' : ''
                            }}</small
                        >
                    </div>
                </template>
                <h3>上下文压缩</h3>
                <div v-for="s in stages" :key="s.event.id" class="budget stage">
                    <div>
                        <strong>
                            {{
                                s.branch
                                    ? '子任务 ' + (s.branch.index + 1)
                                    : s.child === undefined
                                      ? '来源未知'
                                      : s.child
                                        ? '子任务'
                                        : '主对话'
                            }}
                            · {{ s.event.data.stage.toUpperCase() }}
                            {{
                                { pending: '处理中', discarded: '已回滚', unknown: '记录不全', committed: '' }[s.state]
                            }}
                        </strong>
                        <span>{{ display(s.event.data.before) }} → {{ display(s.event.data.after) }} tokens</span>
                    </div>
                    <small v-if="s.branch" class="crop" :title="s.branch.task">{{ s.branch.task }}</small>
                    <small v-if="s.skipped?.oversized">保留 {{ s.skipped.oversized }} 组超出摘要窗口的原文</small>
                    <small v-if="s.skipped?.unchanged">保留 {{ s.skipped.unchanged }} 组未能缩短的原文</small>
                </div>
                <p v-if="!stages.length">当前记录中没有压缩阶段。</p>
            </template>
            <template v-if="kind === 'reset' || kind === 'delete'">
                <p>
                    {{
                        kind === 'reset'
                            ? '清空当前会话的历史并返回初始工作目录。'
                            : '关闭这个对话并停止正在进行的任务。'
                    }}
                    已执行的操作不会回滚。
                </p>
                <button
                    class="primary danger"
                    :disabled="kind === 'reset' && session.status !== 'ready'"
                    @click="kind === 'delete' ? emit('remove') : (session.reset(), emit('close'))"
                >
                    {{ labels[kind] }}
                </button>
                <p v-if="kind === 'reset' && session.busy">请先停止生成。</p>
            </template>
            <template v-if="kind === 'help'">
                <div
                    v-for="(v, k) in {
                        新建对话: '⌘ / Ctrl + Shift + O',
                        搜索对话: '⌘ / Ctrl + K',
                        切换侧栏: '⌘ / Ctrl + B',
                        换行: 'Shift + Enter',
                        停止生成: 'Esc',
                        命令菜单: '/',
                        选择命令: '↑ / ↓ · Enter',
                    }"
                    :key="k"
                    class="setting"
                >
                    {{ k }}<kbd>{{ v }}</kbd>
                </div>
            </template>
        </section>
    </dialog>
</template>
<style lang="scss" scoped>
dialog {
    border: 1px solid var(--line);
    border-radius: 21px;
    padding: 0;
    color: var(--ink);
    background: var(--paper);
    box-shadow: var(--shadow);
    width: min(445px, 92vw);
    max-height: 85dvh;
    font-size: 14px;
    &::backdrop {
        background: #11182245;
        backdrop-filter: blur(3px);
    }
}
section {
    padding: 19px 22px;
}
header,
.setting,
.path,
h3,
dl > div,
.search {
    display: flex;
    align-items: center;
    gap: 8px;
}
header {
    justify-content: space-between;
    margin-bottom: 14px;
    strong {
        font-size: 16px;
        font-weight: 600;
    }
}
.setting,
dl > div {
    justify-content: space-between;
    padding: 11px 0;
    border-bottom: 1px solid var(--line);
}
dd,
.setting span,
kbd,
p {
    color: var(--sub);
}
dd {
    text-align: right;
    max-width: 64%;
    margin: 0;
    overflow-wrap: anywhere;
}
p {
    line-height: 1.7;
}
h3 {
    font-size: 14px;
    margin: 18px 0 6px;
}
.search,
form input,
select {
    border: 1px solid var(--line);
    border-radius: 11px;
    padding: 10px;
    font: inherit;
    color: var(--ink);
    background: var(--paper);
}
.search input {
    flex: 1;
    border: 0;
    font: inherit;
    outline: none;
    background: none;
    color: inherit;
}
form input,
progress {
    width: 100%;
}
progress {
    accent-color: var(--ink);
}
.stage {
    > div {
        flex-wrap: wrap;
        row-gap: 3px;
        margin-bottom: 2px;
    }
    span {
        font-size: 13px;
        color: var(--sub);
    }
    small {
        max-width: 100%;
    }
}
select {
    padding: 6px 9px;
    font-size: 13px;
}
.path {
    background: var(--soft);
    padding: 10px;
    border-radius: 12px;
    overflow-wrap: anywhere;
    code {
        flex: 1;
    }
}
.budget {
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
    > div {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    strong {
        font-weight: 500;
    }
    small {
        flex-shrink: 0;
        display: block;
        color: var(--sub);
        font-size: 12px;
        line-height: 1.7;
    }
    progress {
        display: block;
        accent-color: var(--ink);
        height: 6px;
        margin: 8px 0;
    }
}
.profile {
    overflow-wrap: anywhere;
    strong {
        font-size: 18px;
        font-weight: 550;
    }
    .identity {
        display: flex;
        align-items: center;
        gap: 5px;
        color: var(--sub);
        margin: 1px 0 14px;
        span {
            margin-left: auto;
            white-space: nowrap;
            font-size: 12px;
        }
    }
    table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
        font-variant-numeric: tabular-nums;
        text-align: right;
    }
    th,
    td {
        padding: 10px 0;
        border-bottom: 1px solid var(--line);
        font-weight: 400;
    }
    th:first-child {
        text-align: left;
    }
    thead,
    td {
        color: var(--sub);
    }
    td:last-child {
        color: var(--ink);
    }
    td.override {
        font-weight: 550;
    }
    p {
        font-size: 12px;
        margin: 8px 0;
    }
    dl {
        font-size: 13px;
        margin: 0;
        > div:last-child {
            border-bottom: 0;
            padding-bottom: 0;
        }
    }
    @media (max-width: 375px) {
        table {
            font-size: 12px;
        }
    }
}
.choices {
    overflow: auto;
    max-height: 48vh;
    margin-top: 7px;
    button {
        width: 100%;
        justify-content: space-between;
        padding: 10px 8px;
    }
    small {
        white-space: nowrap;
        color: var(--sub);
    }
}
.primary {
    margin: 16px 0 0 auto;
    padding: 9px 16px;
    background: var(--ink);
    color: var(--paper);
    &.danger {
        background: #c1433b;
        color: white;
    }
    &:disabled {
        opacity: 0.5;
    }
}
.logout {
    color: var(--warn);
    margin-left: -6px;
}
</style>
