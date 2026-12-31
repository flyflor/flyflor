<script setup lang="ts">
import { computed, ref, shallowRef, shallowReactive, watch, onMounted, onBeforeUnmount } from 'vue';
import {
    PanelLeft,
    PanelRight,
    SquarePen,
    Search,
    Blocks,
    Settings,
    FolderOpen,
    FileText,
    Workflow,
    ScanSearch,
    ListFilter,
    ChartPie,
    ArrowDown,
    ChevronDown,
    ArrowLeft,
    ArrowRight,
    Ellipsis,
    Trash2,
    RotateCcw,
    Keyboard,
    LoaderCircle,
    FileCode2,
    BookOpen,
    GitBranch,
    Terminal,
    SquareTerminal,
    ArrowDownToLine,
    Pencil,
    Plus,
    X,
} from 'lucide-vue-next';
import { useFeed } from './feed';
import { useSession, type Session, type Panel } from './session';
import Composer from './composer.vue';
import Threads from './threads.vue';
import Activity from './activity.vue';
import type { Member, Focus } from './workspace';
import Mark from './mark.vue';
import Exchange from './exchange.vue';
import Inspector from './inspector.vue';
import Modal from './dialog.vue';
const mobile = matchMedia('(max-width:760px)');
const sessions = shallowReactive<Session[]>([]),
    session = shallowRef<Session>(useSession());
const theme = ref(localStorage.getItem('flyflor.theme') ?? 'light'),
    panel = ref<Panel>(),
    side = ref(!mobile.matches),
    inspecting = ref(false);
const suggestions = ref(true),
    options = ref(false),
    reverse = ref(false),
    more = ref(false);
const selectedWorker = shallowRef<Focus>();
const target = ref(0);
function inspect(item: Session, worker: Member) {
    if (session.value !== item) select(item);
    if (innerWidth < 1080) side.value = false;
    selectedWorker.value = { agent: worker.agent, turn: worker.turn };
    target.value++;
    inspecting.value = true;
}
function toggleInspector() {
    selectedWorker.value = undefined;
    inspecting.value = !inspecting.value;
    if (inspecting.value && innerWidth < 1080) side.value = false;
}
const composer = ref<InstanceType<typeof Composer>>(),
    popover = ref<HTMLElement>();
const selected = ref(0),
    recent = shallowReactive<Session[]>([]);
const { feed, pinned, position, follow } = useFeed(() => session.value.revision);
const cards = [
    { icon: ScanSearch, label: '梳理项目结构，找到程序入口和核心模块', color: '#6388c5' },
    { icon: Workflow, label: '并行检查项目结构、测试覆盖和开发文档', color: '#aa7e3a' },
    { icon: FileText, label: '根据当前代码，整理一份项目快速上手指南', color: '#4a9479' },
    { icon: GitBranch, label: '总结最近的代码改动和待验证的问题', color: '#986db3' },
    { icon: FileCode2, label: '找出重复代码，给出小步重构方案', color: '#528eb8' },
    { icon: BookOpen, label: '解释当前项目的运行方式和依赖关系', color: '#ad7550' },
];
const examples = [
    { icon: Workflow, label: '并行压缩测试', color: '#6388c5' },
    { icon: GitBranch, label: '并行进度测试', color: '#aa7e3a' },
    { icon: FileText, label: '失败测试', color: '#4a9479' },
];
const choices = computed(() =>
    session.value.demo && !more.value ? examples : cards.slice(more.value ? 3 : 0, more.value ? 6 : 3),
);
const threads = computed(() => [...sessions].sort((a, b) => (reverse.value ? 1 : -1) * (a.updated - b.updated)));
function select(item: Session, record = true) {
    if (selectedWorker.value || item !== session.value) {
        selectedWorker.value = undefined;
        inspecting.value = false;
    }
    session.value = item;
    if (record && recent[selected.value] !== item) {
        recent.splice(selected.value + 1, Infinity, item);
        if (recent.length > 100) recent.shift();
        selected.value = recent.length - 1;
    }
    options.value = false;
    panel.value = undefined;
    if (mobile.matches) side.value = false;
    follow();
}
function move(offset: number) {
    const target = recent[selected.value + offset];
    if (target) {
        selected.value += offset;
        select(target, false);
    }
}
function create() {
    createSession();
}
function reconnect() {
    const previous = session.value;
    if (previous.status === 'closed') createSession(previous);
}
function createSession(previous?: Session) {
    const replace = previous && !previous.turns.length;
    if (!replace && sessions.length >= 16) {
        session.value.error = '最多同时打开 16 个对话，请先删除一个。';
        return;
    }
    const item = sessions.length ? useSession() : session.value;
    if (previous) {
        item.draft = previous.draft;
        item.images = [...previous.images];
        previous.draft = '';
        previous.images = [];
        if (replace) {
            sessions.splice(sessions.indexOf(previous), 1, item);
            for (let i = 0; i < recent.length; i++) if (recent[i] === previous) recent[i] = item;
        }
        void previous.dispose();
    }
    if (!replace) sessions.push(item);
    select(item);
    void item.open();
}
function checkVisible() {
    const item = session.value;
    if (!document.hidden && !item.configured && item.status === 'ready') void item.recheck();
}
async function remove() {
    const item = session.value;
    panel.value = undefined;
    sessions.splice(sessions.indexOf(item), 1);
    for (let i = recent.length - 1; i >= 0; i--) if (recent[i] === item) recent.splice(i, 1);
    selected.value = Math.max(0, recent.length - 1);
    if (sessions.length) select(threads.value[0]!);
    else {
        session.value = useSession();
        create();
    }
    await item.dispose();
}
function open(name: Panel) {
    options.value = false;
    panel.value = name;
}
function pick(text: string) {
    session.value.draft = text;
    composer.value?.focus();
}
function size() {
    side.value = !mobile.matches;
}
function shortcut(e: KeyboardEvent) {
    if (panel.value || e.isComposing) return;
    if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === 'k') open('search');
        else if (key === 'o' && e.shiftKey) create();
        else if (key === 'b') side.value = !side.value;
        else return;
        e.preventDefault();
    }
    if (e.key === 'Escape') {
        if (options.value) options.value = false;
        else if (inspecting.value) inspecting.value = false;
        else if (mobile.matches && side.value) side.value = false;
        else if (session.value.busy || session.value.status === 'checking') void session.value.cancel();
    }
}
function outside(e: PointerEvent) {
    if (!popover.value?.contains(e.target as Node)) options.value = false;
}
async function logout() {
    try {
        const result = await fetch('/logout', { method: 'POST', headers: { 'X-Flyflor': 'web' } });
        if (!result.ok && result.status !== 401) throw new Error();
        location.replace('/');
    } catch {
        panel.value = undefined;
        session.value.error = '未能退出登录，请检查网络并重试。';
    }
}
function exportChat() {
    const text = session.value.turns
        .map((t) => ['## 用户', t.message, '## Flyflor', t.response?.text ?? t.error ?? ''].join('\n\n'))
        .join('\n\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flyflor.md';
    a.click();
    URL.revokeObjectURL(url);
    options.value = false;
}
function stop() {
    for (const item of sessions) void item.dispose();
}
watch(
    () => session.value.title,
    (title) => {
        document.title = title + ' · Flyflor';
    },
    { immediate: true },
);
watch(theme, (value) => localStorage.setItem('flyflor.theme', value));
onMounted(() => {
    create();
    mobile.addEventListener('change', size);
    document.addEventListener('keydown', shortcut);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('pagehide', stop);
    window.addEventListener('online', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
});
onBeforeUnmount(() => {
    stop();
    mobile.removeEventListener('change', size);
    document.removeEventListener('keydown', shortcut);
    document.removeEventListener('pointerdown', outside);
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('online', checkVisible);
    document.removeEventListener('visibilitychange', checkVisible);
});
</script>
<template>
    <div class="app" :data-theme="theme">
        <button v-if="side" class="shade" aria-label="收起导航" @click="side = false"></button>
        <aside v-if="side" class="sidebar">
            <div class="navigation">
                <button class="icon" aria-label="收起侧栏" title="收起侧栏" @click="side = false"><PanelLeft /></button>
                <button class="icon" :disabled="selected <= 0" aria-label="上一个对话" @click="move(-1)">
                    <ArrowLeft />
                </button>
                <button class="icon" :disabled="selected >= recent.length - 1" aria-label="下一个对话" @click="move(1)">
                    <ArrowRight />
                </button>
            </div>
            <nav>
                <button @click="create"><SquarePen />新建对话</button>
                <button @click="open('search')"><Search />搜索对话<kbd>⌘ K</kbd></button>
                <button @click="open('tools')"><Blocks />工具</button>
                <button @click="open('context')"><ChartPie />上下文</button>
            </nav>
            <div class="caption">
                项目
                <div class="space" />
                <button
                    class="icon"
                    :title="reverse ? '按最近更新排序' : '按最早更新排序'"
                    aria-label="切换排序"
                    :aria-pressed="reverse"
                    @click="reverse = !reverse"
                >
                    <ListFilter />
                </button>
                <button class="icon" title="新建对话" aria-label="在项目中新建对话" @click="create"><Plus /></button>
            </div>
            <Threads
                :threads="threads"
                :current="session"
                :selected="inspecting ? selectedWorker?.agent : undefined"
                @select="select"
                @inspect="inspect"
            />
            <div class="space" />
            <div class="bottom">
                <button @click="open('settings')"><Settings />设置</button
                ><button class="icon" title="快捷键" aria-label="快捷键" @click="open('help')"><Keyboard /></button>
            </div>
        </aside>
        <main>
            <header>
                <button v-if="!side" class="icon" aria-label="展开侧栏" title="展开侧栏" @click="side = true">
                    <PanelLeft />
                </button>
                <strong class="crop" :title="session.title">{{ session.title }}</strong>
                <div ref="popover" class="menu">
                    <button
                        class="icon"
                        title="更多选项"
                        aria-label="更多选项"
                        :aria-expanded="options"
                        @click="options = !options"
                    >
                        <Ellipsis />
                    </button>
                    <div v-if="options" class="options">
                        <button @click="open('rename')"><Pencil />重命名</button>
                        <button :disabled="!session.turns.length || session.busy" @click="exportChat">
                            <ArrowDownToLine />导出对话
                        </button>
                        <button @click="open('reset')"><RotateCcw />重置对话</button>
                        <button
                            v-if="!suggestions"
                            @click="
                                suggestions = true;
                                options = false;
                            "
                        >
                            <FileText />显示建议
                        </button>
                        <button @click="open('settings')"><Settings />设置</button>
                        <button class="danger" @click="open('delete')"><Trash2 />删除对话</button>
                    </div>
                </div>
                <div class="space" />
                <button class="pill project" title="查看工作目录" @click="open('project')">
                    <FolderOpen />工作目录<ChevronDown />
                </button>
                <i />
                <button class="icon" aria-label="查看命令和工具" title="工具" @click="open('tools')">
                    <SquareTerminal />
                </button>
                <button
                    class="icon"
                    aria-label="事件时间线"
                    title="事件时间线"
                    :aria-pressed="inspecting"
                    @click="toggleInspector"
                >
                    <PanelRight />
                </button>
            </header>
            <div v-if="!session.turns.length" class="intro">
                <Mark class="brand" />
                <h1>一起构建</h1>
                <button class="workspace" :title="session.cwd" @click="open('project')">
                    <span class="crop">{{ session.project }}</span><ChevronDown />
                </button>
            </div>
            <div v-else ref="feed" @scroll.passive="position" class="feed">
                <section class="column">
                    <small v-if="session.gap">页面显示最近 128 轮消息。</small>
                    <Exchange v-for="turn in session.turns" :key="turn.id" :turn="turn" />
                </section>
            </div>
            <div class="column dock">
                <button
                    v-if="!pinned && session.turns.length"
                    class="icon down"
                    title="回到底部"
                    aria-label="回到底部"
                    @click="follow"
                >
                    <ArrowDown />
                </button>
                <div
                    v-if="suggestions && !session.turns.length && !session.draft && !session.images.length"
                    class="ideas"
                >
                    <div class="more">
                        <button @click="more = !more" title="换一组建议">换一组</button
                        ><button title="隐藏建议" aria-label="隐藏建议" @click="suggestions = false"><X /></button>
                    </div>
                    <div class="cards">
                        <button v-for="card in choices" :key="card.label" @click="pick(card.label)">
                            <component :is="card.icon" :color="card.color" />{{ card.label }}
                        </button>
                    </div>
                </div>
                <Activity
                    v-if="session.busy"
                    :key="session.batch?.span"
                    :batch="session.batch"
                    :turn="session.last?.id"
                    :cancelling="session.status === 'cancelling'"
                    @inspect="inspect(session, $event)"
                    @cancel="session.cancel"
                />
                <Composer
                    ref="composer"
                    :key="session.key"
                    :session="session"
                    @panel="open"
                    @scroll="follow"
                    @reconnect="reconnect"
                />
            </div>
        </main>
        <Inspector
            v-if="inspecting"
            :key="session.key + target"
            :session="session"
            :focus="selectedWorker"
            @selection="selectedWorker = $event"
            @close="inspecting = false"
        />
        <Modal
            v-if="panel"
            :key="panel"
            :kind="panel"
            :session="session"
            :sessions="threads"
            :theme="theme"
            @close="panel = undefined"
            @select="select"
            @remove="remove"
            @theme="theme = $event"
            @logout="logout"
        />
    </div>
</template>
<style lang="scss" scoped>
:global(body) {
    margin: 0;
    overflow: hidden;
}
@mixin night {
    color-scheme: dark;
    --ink: #ededed;
    --sub: #a7a8aa;
    --dim: #88898e;
    --soft: #242424;
    --paper: #111;
    --field: #272727;
    --list: #262626;
    --shelf: #202020;
    --permission: #ff9c56;
    --line: #ffffff1c;
    --edge: #ffffff17;
    --focus: #ffffff38;
    --hover: #ffffff0d;
    --shadow: 0 10px 40px #0004;
    --rail: #0e0e0e;
    --active: #ffffff12;
    --warn: #ff9898;
    --link: #96c6fd;
}
.app {
    color-scheme: light;
    --ink: #222326;
    --sub: #727479;
    --dim: #999ca1;
    --soft: #f4f4f5;
    --paper: #fff;
    --field: #fff;
    --list: #fafafa;
    --shelf: #f3f3f3;
    --permission: #ae5418;
    --line: #1018281a;
    --edge: #1018280c;
    --focus: #10182818;
    --hover: #1118200b;
    --shadow: 0 12px 40px #0c14291c, 0 1px 4px #10121b0a;
    --warn: #b84035;
    --link: #265bb9;
    --rail: #f0f0f1;
    --active: #0000000b;
    &[data-theme='dark'] {
        @include night;
    }
    @media (prefers-color-scheme: dark) {
        &[data-theme='system'] {
            @include night;
        }
    }
    height: 100dvh;
    display: flex;
    color: var(--ink);
    background: var(--rail);
    font:
        15px/1.45 -apple-system,
        BlinkMacSystemFont,
        'Segoe UI',
        'PingFang SC',
        'Microsoft Yahei',
        system-ui,
        sans-serif;
    -webkit-font-smoothing: antialiased;
    @layer reset {
        &,
        :deep(*) {
            box-sizing: border-box;
        }
        :deep(button) {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            background: transparent;
            border: 0;
            border-radius: 9px;
            color: inherit;
            cursor: pointer;
            font: inherit;
            line-height: 1.35;
            padding: 7px 8px;
            transition: background-color 0.12s;
            &:hover:not(:disabled) {
                background-color: var(--hover);
            }
            &:disabled {
                opacity: 0.4;
                cursor: default;
            }
            &:focus-visible {
                outline: 2px solid var(--link);
                outline-offset: 1px;
            }
        }
        :deep(button.icon) {
            height: 31px;
            width: 31px;
            padding: 0;
            flex-shrink: 0;
        }
        :deep(button svg),
        :deep(.search svg),
        :deep(h3 svg),
        :deep(.path svg),
        :deep(small svg) {
            flex-shrink: 0;
            width: 17px;
            height: 17px;
            stroke-width: 1.65;
        }
        :deep(.space) {
            flex: 1 0 0;
        }
        :deep(.crop) {
            min-width: 0;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
        }
        :deep(code),
        :deep(pre),
        :deep(kbd) {
            font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        }
        :deep(.spin) {
            animation: spin 1.2s linear infinite;
        }
    }
}
@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}
.shade {
    display: none !important;
}
.sidebar {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    width: clamp(240px, 21vw, 296px);
    background: var(--rail);
    padding: 0 9px max(9px, env(safe-area-inset-bottom));
    user-select: none;
    font-size: 14px;
}
.navigation,
.caption,
.bottom,
header {
    display: flex;
    align-items: center;
    gap: 3px;
}
.navigation {
    height: 46px;
    color: var(--sub);
    padding: 0 2px;
    gap: 1px;
}
nav {
    display: grid;
    gap: 0;
}
nav button,
.bottom button:first-child {
    justify-content: flex-start;
    width: 100%;
    gap: 9px;
    padding: 7px 8px;
    text-align: left;
    kbd {
        margin-left: auto;
        color: var(--sub);
        font-family: inherit;
        font-size: 11px;
    }
}
.caption {
    margin-top: 14px;
    padding-left: 9px;
    color: var(--sub);
    font-size: 13px;
    button.icon {
        width: 25px;
        svg {
            width: 14px;
        }
    }
}
.bottom button:first-child {
    flex: 1;
    white-space: nowrap;
}
.bottom button.icon {
    width: 31px;
    justify-content: center;
    color: var(--sub);
}
@media (min-width: 761px) {
    .sidebar + main {
        border-left: 1px solid var(--line);
        border-radius: 14px 0 0 14px;
    }
}
main {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--paper);
    overflow: hidden;
}
header {
    height: 46px;
    flex-shrink: 0;
    padding: 0 12px 0 16px;
    font-size: 14px;
    gap: 5px;
    strong {
        font-weight: 570;
    }
    button {
        font-size: 13px;
    }
    button.icon {
        color: var(--sub);
    }
    button[aria-pressed='true'] {
        background: var(--soft);
        color: var(--ink);
    }
    i {
        width: 1px;
        height: 19px;
        background: var(--line);
    }
}
.pill {
    border: 1px solid var(--line);
    padding: 5px 11px;
    border-radius: 12px;
    white-space: nowrap;
    svg:last-child {
        width: 13px;
        color: var(--sub);
    }
}
.menu {
    position: relative;
    .options {
        position: absolute;
        z-index: 7;
        top: 36px;
        left: -4px;
        width: 172px;
        max-height: calc(100dvh - 60px);
        overflow: auto;
        background: var(--paper);
        border: 1px solid var(--line);
        box-shadow: var(--shadow);
        padding: 6px;
        border-radius: 15px;
        button {
            justify-content: flex-start;
            width: 100%;
            gap: 9px;
            padding: 9px;
        }
        & .danger {
            color: var(--warn);
        }
    }
}
.intro {
    display: flex;
    flex: 1;
    min-height: 0;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    padding-top: clamp(0px, calc(15vh + 13px), 145px);
    .brand {
        margin-bottom: 23px;
        transform: translateY(1px);
        width: 44px;
        height: 44px;
    }
    h1,
    .workspace {
        font-size: clamp(24px, 3vw, 28px);
        letter-spacing: -0.35px;
        line-height: 1.19;
        font-weight: 400;
        margin: 0;
    }
    .workspace {
        padding: 0 9px;
        max-width: 90%;
        color: color-mix(in srgb, var(--sub) 80%, var(--paper));
        transform: translateY(-2px);
        svg {
            width: 20px;
            height: 20px;
        }
    }
}
.column {
    width: min(calc(100% - 72px), 732px);
    margin-inline: auto;
}
.dock {
    position: relative;
    flex-shrink: 0;
}
.feed {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
    overscroll-behavior: contain;
    scrollbar-gutter: stable both-edges;
    .column {
        padding-top: 20px;
    }
}
button.down {
    position: absolute;
    top: -44px;
    left: calc(50% - 16px);
    border: 1px solid var(--line);
    border-radius: 50%;
    background: var(--paper);
    box-shadow: var(--shadow);
}
.ideas {
    margin-bottom: 7px;
    @media (hover: hover) {
        &:not(:hover, :focus-within) .more button:first-child {
            opacity: 0;
        }
    }
}
.more {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    margin-bottom: 6px;
    gap: 2px;
    button {
        font-size: 12px;
        color: var(--sub);
        height: 26px;
        padding: 5px;
        svg {
            width: 14px;
            height: 14px;
        }
    }
}
.cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    button {
        flex-direction: column;
        align-items: flex-start;
        justify-content: flex-start;
        text-align: left;
        gap: 9px;
        padding: 12px 15px;
        min-height: 96px;
        border: 1px solid var(--edge);
        border-radius: 22px;
        font-size: 13px;
        line-height: 1.5;
        svg {
            width: 21px;
            height: 21px;
        }
    }
}
@media (max-width: 1140px) {
    .column {
        width: min(90%, 732px);
    }
    .cards button {
        font-size: 13px;
        padding: 13px;
    }
}
@media (max-width: 760px) {
    .app .shade {
        display: block !important;
        position: absolute;
        inset: 0;
        z-index: 9;
        background: #14151a42;
        border-radius: 0;
    }
    .sidebar {
        position: absolute;
        inset: 0 auto 0 0;
        width: min(300px, 88vw);
        z-index: 10;
        box-shadow: var(--shadow);
    }
    .column {
        width: calc(100% - 28px);
    }
    header {
        height: 52px;
        gap: 5px;
        padding-inline: 11px;
    }
    header .project,
    header i {
        display: none;
    }
    header strong {
        max-width: calc(100% - 210px);
    }
    .intro {
        padding-top: 0;
        .brand {
            margin-bottom: 14px;
        }
    }
    .ideas {
        margin-bottom: 16px;
    }
    .cards {
        display: flex;
        overflow: auto;
        scrollbar-width: none;
        scroll-snap-type: x proximity;
        gap: 8px;
        button {
            flex: 0 0 min(210px, 58vw);
            scroll-snap-align: start;
            gap: 7px;
            min-height: 90px;
            border-radius: 17px;
            svg {
                width: 18px;
                height: 18px;
            }
        }
    }
}
@media (min-width: 761px) and (max-height: 610px) {
    .sidebar {
        width: 250px;
        font-size: 13px;
        padding-inline: 7px 17px;

        padding-bottom: 6px;
    }
    .navigation,
    header {
        height: 38px;
        gap: 0;
        font-size: 13px;
        button.icon {
            width: 27px;
            height: 27px;
        }
        button svg {
            width: 14px;
            height: 14px;
        }
    }
    header {
        padding-left: 13px;
        gap: 4px;
    }
    .pill {
        padding: 3px 8px;
        border-radius: 9px;
    }
    nav button,
    .bottom button:first-child {
        height: 28px;
        gap: 7px;
        padding-inline: 7px;
        svg {
            width: 13px;
            height: 13px;
        }
    }
    .caption {
        margin-top: 9px;
        padding-left: 7px;
    }
    .column {
        max-width: 616px;
    }
}
@media (max-height: 610px) {
    .ideas {
        display: none;
    }
    .intro {
        padding-top: 0;
    }
}
@media (max-height: 420px) {
    .intro {
        visibility: hidden;
    }
}
@media (prefers-reduced-motion: reduce) {
    .app :deep(.spin) {
        animation: none;
    }
}
</style>
