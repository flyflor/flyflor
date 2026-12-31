<script setup lang="ts">
import { ref } from 'vue';
import { ArrowRight, LoaderCircle, LockKeyhole, Eye, EyeOff } from 'lucide-vue-next';
import Mark from './mark.vue';
const pending = ref(false),
    error = ref(''),
    visible = ref(false),
    password = ref('');
async function login() {
    if (!password.value || pending.value) return;
    error.value = '';
    pending.value = true;
    try {
        const result = await fetch('/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Flyflor': 'web' },
            body: JSON.stringify({ password: password.value }),
        });
        if (result.ok) {
            location.replace('/');
            return;
        }
        error.value = result.status === 429 ? '尝试次数过多，请稍后再试。' : '访问密码不正确，请重新输入。';
    } catch {
        error.value = '连接失败，请检查网络。';
    } finally {
        password.value = '';
        pending.value = false;
    }
}
</script>
<template>
    <main>
        <form @submit.prevent="login">
            <Mark />
            <h1>Flyflor</h1>
            <label for="password">访问密码</label>
            <div class="field">
                <LockKeyhole :size="17" />
                <input
                    v-model="password"
                    id="password"
                    :type="visible ? 'text' : 'password'"
                    placeholder="请输入访问密码"
                    required
                    maxlength="256"
                    autocomplete="current-password"
                    autofocus
                />
                <button type="button" :aria-label="visible ? '隐藏密码' : '显示密码'" @click="visible = !visible">
                    <component :is="visible ? EyeOff : Eye" :size="18" />
                </button>
            </div>
            <p v-if="error" role="alert">{{ error }}</p>
            <button class="submit" :disabled="pending || !password" type="submit">
                进入工作区 <LoaderCircle v-if="pending" :size="16" /><ArrowRight v-else :size="17" />
            </button>
        </form>
    </main>
</template>
<style lang="scss" scoped>
:global(body) {
    margin: 0;
}
main {
    font:
        14px system-ui,
        sans-serif;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    color: #202127;
    background:
        radial-gradient(ellipse at 8% 15%, #ceeeff, transparent 55%),
        radial-gradient(ellipse at 100% 95%, #dce4ff, transparent 50%), #f9fafc;
}
form {
    width: min(328px, 78vw);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 48px clamp(20px, 5vw, 44px);
    border: 1px solid #ffffffb3;
    border-radius: 30px;
    box-shadow: 0 14px 60px #1d355014;
    background: #ffffffd6;
}
h1 {
    font-size: 30px;
    letter-spacing: -1px;
    font-weight: 620;
    margin: 12px 0 34px;
}
label {
    align-self: flex-start;
    margin: 0 2px 9px;
    font-size: 13px;
    font-weight: 540;
}
.field,
button {
    display: flex;
    align-items: center;
    justify-content: center;
}
.field {
    box-sizing: border-box;
    width: 100%;
    border: 1px solid #dde0e6;
    border-radius: 14px;
    color: #747b88;
    padding: 0 8px 0 14px;
    gap: 9px;
    height: 49px;
    &:focus-within {
        box-shadow: 0 0 0 3px #819dcd25;
        border-color: #93a7c6;
    }
}
button,
input {
    background: transparent;
    color: inherit;
    border: none;
    font: inherit;
}
input {
    flex: 1;
    min-width: 0;
    color: #212124;
    font-size: 16px;
    outline: 0;
}
button {
    cursor: pointer;
    padding: 8px;
}
.submit {
    margin-top: 18px;
    width: 100%;
    height: 46px;
    border-radius: 14px;
    gap: 7px;
    background: #1d1d20;
    color: white;
    font-weight: 550;
    &:disabled {
        opacity: 0.58;
        cursor: default;
    }
}
p {
    margin: 12px 0 0;
    color: #aa3a36;
    align-self: flex-start;
}
@media (prefers-color-scheme: dark) {
    main {
        background: radial-gradient(ellipse at 20% 10%, #233e54, transparent 60%), #161719;
        color: #f4f5f7;
    }
    form {
        background: #202329e3;
        border-color: #ffffff12;
    }
    .field {
        border-color: #555963;
    }
    input {
        color: white;
    }
    .submit {
        background: #f3f3f4;
        color: #212124;
    }
    p {
        color: #fea798;
    }
}
</style>
