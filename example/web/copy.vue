<script setup lang="ts">
import { ref } from 'vue';
import { Check, Copy, CircleAlert } from 'lucide-vue-next';
const props = defineProps<{ text: string }>();
const state = ref('复制');
async function copy() {
    try {
        await navigator.clipboard.writeText(props.text);
        state.value = '已复制';
    } catch {
        state.value = '无法复制';
    }
}
</script>
<template>
    <button class="icon copy" :aria-label="state" :title="state" @blur="state = '复制'" @click="copy">
        <Copy v-if="state === '复制'" /><Check v-else-if="state === '已复制'" /><CircleAlert v-else />
    </button>
</template>
<style lang="scss" scoped>
.copy {
    color: var(--sub);
    svg {
        width: 15px;
        height: 15px;
    }
}
</style>
