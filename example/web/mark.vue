<script setup lang="ts">
import { Badge, Terminal } from 'lucide-vue-next';
</script>
<template>
    <span aria-hidden="true" class="mark"><Badge :stroke-width="1.5" /><Terminal :stroke-width="3.25" /></span>
</template>
<style scoped lang="scss">
.mark {
    width: 52px;
    height: 52px;
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    svg {
        width: 100%;
        height: 100%;
        grid-area: 1 / 1;
        &:last-child {
            width: 46%;
            height: 46%;
        }
    }
}
</style>
