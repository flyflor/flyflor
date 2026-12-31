<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import {
    Plus,
    ChevronDown,
    ArrowUp,
    Square,
    Image,
    ShieldCheck,
    Monitor,
    Paperclip,
    FolderOpen,
    X,
    Activity,
    Check,
    Terminal,
    RotateCcw,
    Cloud,
    Keyboard,
    LoaderCircle,
} from 'lucide-vue-next';
import type { Panel, Session } from './session';
const props = defineProps<{ session: Session }>();
const emit = defineEmits<{ panel: [name: Panel]; scroll: []; reconnect: [] }>();
const selected = ref(0),
    dismiss = ref(false),
    menu = ref(false),
    input = ref<HTMLTextAreaElement>(),
    anchor = ref<HTMLElement>();
const commands = [
    { name: 'image', label: '添加图片路径', icon: Image },
    { name: 'tools', label: '查看工具', icon: Terminal },
    { name: 'context', label: '上下文用量', icon: Activity },
    { name: 'reset', label: '重置对话', icon: RotateCcw },
    { name: 'help', label: '键盘快捷键', icon: Keyboard },
] as const;
const model = computed(() =>
    props.session.demo
        ? '演示模型'
        : (props.session.model?.displayName ??
          props.session.model?.id ??
          props.session.last?.events.find((e) => e.name === 'model.call.started')?.data.model ??
          '当前模型'),
);
const action = computed(() => {
    if (props.session.status === 'checking') return '取消检测';
    return props.session.busy ? '停止生成' : '发送';
});
const status = computed(() => {
    const session = props.session;
    switch (session.status) {
        case 'closed':
            return '已断开';
        case 'connecting':
            return '连接中';
        case 'checking':
            return '检测中';
        case 'resetting':
            return '重置中';
        case 'ready':
            if (!session.configured) return '模型未连接';
            return session.demo ? '演示环境' : '已连接';
        default:
            return '处理中';
    }
});
const percent = computed(() => {
    const d = props.session.gauge;
    return d ? Math.min(100, Math.ceil((100 * d.tokens) / d.limit)) : 0;
});
const matches = computed(() => commands.filter((c) => menu.value || ('/' + c.name).startsWith(props.session.draft)));
const visible = computed(
    () => menu.value || (!dismiss.value && props.session.draft.startsWith('/') && matches.value.length > 0),
);
watch([matches, menu], () => (selected.value = 0));
function toggle() {
    const open = !visible.value;
    dismiss.value = !open;
    menu.value = open;
    focus();
}
function focus() {
    input.value?.focus();
}
function resize() {
    const el = input.value;
    if (!el) return;
    el.style.height = 'auto';
    if (el.value) el.style.height = Math.min(180, el.scrollHeight) + 'px';
}
function choose(name: Panel) {
    if (props.session.draft.startsWith('/') && matches.value.length) props.session.draft = '';
    menu.value = false;
    emit('panel', name);
}
function submit() {
    const session = props.session;
    if (session.busy || session.status === 'checking') {
        void session.cancel();
        return;
    }
    if (session.status !== 'ready' || !session.draft.trim()) return;
    const command = commands.find((c) => session.draft.trim() === '/' + c.name);
    if (command) {
        choose(command.name);
        return;
    }
    menu.value = false;
    void session.send();
    emit('scroll');
    focus();
}
function outside(e: PointerEvent) {
    if (!anchor.value?.contains(e.target as Node) && e.target !== input.value) {
        menu.value = false;
        dismiss.value = true;
    }
}
function key(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (visible.value) {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            menu.value = false;
            dismiss.value = true;
            if (props.session.draft === '/') props.session.draft = '';
            return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const count = matches.value.length;
            selected.value = (selected.value + (e.key === 'ArrowDown' ? 1 : count - 1)) % count;
            return;
        }
        if (e.key === 'Enter' && !e.shiftKey && matches.value[selected.value]) {
            e.preventDefault();
            choose(matches.value[selected.value]!.name);
            return;
        }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (props.session.status === 'ready') submit();
    }
}
let observer: ResizeObserver | undefined;
onMounted(() => {
    document.addEventListener('pointerdown', outside);
    // A narrower column wraps existing drafts even when the text has not changed.
    let width = 0;
    observer = new ResizeObserver(([entry]) => {
        if (entry && entry.contentRect.width !== width) {
            width = entry.contentRect.width;
            resize();
        }
    });
    if (input.value?.parentElement) observer.observe(input.value.parentElement);
    resize();
    if (matchMedia('(min-width:761px)').matches) focus();
});
onBeforeUnmount(() => {
    observer?.disconnect();
    document.removeEventListener('pointerdown', outside);
});
watch(
    () => props.session.draft,
    () => {
        dismiss.value = false;
        void nextTick(resize);
    },
);
defineExpose({ focus });
</script>
<template>
    <div class="composer" :class="{ follow: session.turns.length }">
        <div v-if="session.error" class="error" role="alert">
            {{ session.error }}
            <a v-if="session.expired" href="/" target="_blank" rel="noopener noreferrer">重新登录</a>
            <button v-if="session.status === 'closed'" @click="emit('reconnect')">重新连接</button>
        </div>
        <div
            v-if="!session.configured && (session.status === 'ready' || session.status === 'checking')"
            class="error"
            role="status"
        >
            {{ session.modelError }}<span v-if="session.draft.trim()">草稿已保留。</span>
            <button :disabled="session.status === 'checking'" @click="session.recheck()">
                {{ session.status === 'checking' ? '检测中…' : '重新检测' }}
            </button>
        </div>
        <div class="box" @click.self="focus">
            <div v-if="session.images.length" class="files">
                <button
                    v-for="(file, index) in session.images"
                    :key="file"
                    :title="file"
                    @click="session.images.splice(index, 1)"
                >
                    <Paperclip />{{ file.split(/[\\/]/).at(-1) }}<X />
                </button>
            </div>
            <textarea
                ref="input"
                v-model="session.draft"
                aria-label="消息"
                aria-autocomplete="list"
                :aria-controls="visible ? 'commands' : undefined"
                :aria-activedescendant="visible ? 'command-' + selected : undefined"
                rows="1"
                maxlength="262144"
                :placeholder="session.turns.length ? '询问后续问题' : '向 Flyflor 提问，输入 / 使用命令'"
                @keydown="key"
            ></textarea>
            <div class="bar">
                <div ref="anchor" class="menu">
                    <button
                        class="icon"
                        title="添加内容"
                        aria-label="添加内容"
                        :aria-expanded="visible"
                        @click="toggle"
                    >
                        <Plus />
                    </button>
                    <div v-if="visible" id="commands" class="popup" role="listbox" aria-label="命令">
                        <button
                            v-for="(item, i) in matches"
                            :key="item.name"
                            :id="'command-' + i"
                            role="option"
                            :aria-selected="i === selected"
                            @pointermove="selected = i"
                            @click="choose(item.name)"
                        >
                            <component :is="item.icon" />{{ item.label }}<small>/{{ item.name }}</small>
                        </button>
                    </div>
                </div>
                <button class="permission" v-if="session.turns.length" @click="emit('panel', 'permissions')">
                    <ShieldCheck />{{ session.remote ? '隔离环境' : '完全访问权限' }}<ChevronDown />
                </button>
                <button class="model" title="模型信息" @click="emit('panel', 'model')">
                    <span class="crop">{{ model }}</span><ChevronDown />
                </button>
                <div class="space" />
                <button
                    class="icon ring"
                    aria-label="上下文用量"
                    :title="'上下文 ' + percent + '%'"
                    @click="emit('panel', 'context')"
                >
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7">
                        <circle cx="10" cy="10" r="7.3" opacity=".33" />
                        <circle
                            cx="10"
                            cy="10"
                            r="7.3"
                            pathLength="100"
                            :stroke-dasharray="percent + ' 100'"
                            transform="rotate(-90 10 10)"
                        />
                    </svg>
                </button>
                <button class="icon tool" title="查看工具" aria-label="查看工具" @click="emit('panel', 'tools')">
                    <Terminal />
                </button>
                <button
                    class="send"
                    :aria-label="action"
                    :title="action"
                    :disabled="
                        session.status === 'cancelling' ||
                        (!session.busy &&
                            session.status !== 'checking' &&
                            (!session.draft.trim() || session.status !== 'ready'))
                    "
                    @click="submit"
                >
                    <LoaderCircle
                        class="spin"
                        v-if="session.status === 'cancelling' || session.status === 'checking'"
                    /><Square v-else-if="session.busy" fill="currentColor" /><ArrowUp v-else />
                </button>
            </div>
        </div>
        <div class="footer">
            <button @click="emit('panel', 'project')">
                <component :is="session.remote ? Cloud : Monitor" />{{ session.remote ? '远程工作区' : '本地'
                }}<ChevronDown />
            </button>
            <button class="access" @click="emit('panel', 'permissions')">
                <ShieldCheck />{{ session.remote ? '隔离环境' : '完全访问权限' }}<ChevronDown />
            </button>
            <button class="folder" v-if="session.turns.length" @click="emit('panel', 'project')" :title="session.cwd">
                <FolderOpen /><span class="crop" dir="auto">{{ session.project }}</span
                ><ChevronDown />
            </button>
            <div class="space" />
            <button class="status" @click="emit('panel', 'settings')">
                <Check v-if="session.status === 'ready' && session.configured" /><LoaderCircle
                    v-else-if="session.status !== 'closed' && session.status !== 'ready'"
                    class="spin"
                />{{ status }}
            </button>
        </div>
    </div>
</template>
<style lang="scss" scoped>
.composer {
    position: relative;
    padding-bottom: env(safe-area-inset-bottom);
    width: 100%;
    color: var(--sub);
}
.box {
    border: 1px solid var(--edge);
    border-radius: 20px;
    box-shadow:
        0 2px 5px #0000000b,
        0 5px 13px #00000004;
    background: var(--field);
    padding: 12px 8px 7px;
    cursor: text;
    &:focus-within {
        border-color: var(--focus);
        box-shadow:
            0 2px 6px #0000000c,
            0 4px 22px #00000004;
    }
}
textarea {
    display: block;
    resize: none;
    width: 100%;
    font: inherit;
    color: var(--ink);
    font-size: 14px;
    line-height: 22px;
    min-height: 44px;
    max-height: min(180px, 24dvh);
    padding: 0 4px;
    outline: none;
    border: 0;
    background: transparent;
    &::placeholder {
        color: var(--dim);
    }
}
.bar,
.files,
.footer {
    display: flex;
    align-items: center;
    gap: 4px;
}
.files {
    flex-wrap: wrap;
    padding: 0 5px 10px;
    button {
        font-size: 12px;
        background: var(--hover);
        max-width: 100%;
        overflow: hidden;
    }
}
.menu {
    position: relative;
}
.popup {
    position: absolute;
    bottom: calc(100% + 9px);
    left: -4px;
    width: 235px;
    padding: 6px;
    z-index: 5;
    background: var(--paper);
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
    border-radius: 15px;
    button {
        width: 100%;
        justify-content: flex-start;
        gap: 9px;
        font-size: 13px;
        color: var(--ink);
        padding: 9px;
    }
    button[aria-selected='true'] {
        background: var(--soft);
    }
    small {
        margin-left: auto;
        color: var(--sub);
    }
}
.model {
    font-size: 13px;
    color: var(--sub);
    max-width: min(58%, 310px);
    min-width: 0;
    font-weight: 400;
    padding-inline: 5px;
    gap: 4px;
    svg {
        width: 14px;
        color: var(--sub);
    }
}
.send {
    border-radius: 50%;
    padding: 0;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    background: var(--ink);
    color: var(--paper);
    margin-left: 2px;
    &:hover {
        background: var(--ink);
        opacity: 0.8;
    }
    &:disabled {
        opacity: 0.45;
    }
    svg {
        width: 21px;
        height: 21px;
        stroke-width: 2;
    }
    &[aria-label='停止生成'] svg {
        width: 13px;
        height: 13px;
    }
}
.footer {
    height: 34px;
    padding: 3px 4px 0;
    gap: 2px;
    button {
        color: var(--sub);
        gap: 5px;
        font-size: 12px;
        svg {
            width: 15px;
            &:last-child {
                width: 12px;
            }
        }
    }
}
.error {
    color: var(--warn);
    font-size: 13px;
    padding: 8px;
    a,
    button {
        color: inherit;
        text-decoration: underline;
        display: inline-flex;
    }
}

.permission,
.folder {
    display: none;
}
.composer {
    container-type: inline-size;
}
@container (min-width: 510px) {
    .follow .bar {
        .permission {
            display: flex;
            color: var(--permission);
            font-size: 13px;
            white-space: nowrap;
            gap: 5px;
            svg {
                width: 15px;
            }
            svg:last-child {
                width: 12px;
            }
        }
        .model {
            order: 2;
            max-width: 42%;
        }
        .ring {
            order: 1;
        }
        .tool,
        .send {
            order: 3;
        }
    }
    .follow .footer {
        .access {
            display: none;
        }
        .folder {
            display: flex;
            max-width: 40%;
        }
    }
}
@media (min-width: 761px) and (max-height: 610px) {
    .box {
        padding: 9px 6px 5px;
        border-radius: 16px;
    }
    .bar {
        height: 26px;
        gap: 3px;
    }
    .bar button.icon {
        height: 25px;
        width: 25px;
    }
    .bar button svg {
        width: 14px;
        height: 14px;
    }
    .bar .model {
        font-size: 12px;
    }
    button.send {
        width: 24px;
        height: 24px;
    }
    .footer {
        height: 37px;
        padding-top: 0;
    }
    textarea {
        min-height: 38px;
        font-size: 13px;
        line-height: 19px;
    }
    .follow .bar .permission {
        font-size: 12px;
    }
}
@media (max-width: 600px) {
    .footer {
        padding-inline: 0;
        button {
            padding-inline: 5px;
        }
    }
    .tool {
        display: none;
    }
    textarea {
        font-size: 16px;
        min-height: 37px;
    }
    .box {
        border-radius: 21px;
    }
    .bar {
        gap: 1px;
    }
}
@media (max-width: 405px) {
    .footer .status {
        display: none;
    }
}
</style>
