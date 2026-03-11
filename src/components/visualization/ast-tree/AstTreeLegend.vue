<script setup lang="ts">
const legendItems = [
  { label: 'SELECT', color: 'var(--node-select)' },
  { label: 'TABLE', color: 'var(--node-table)' },
  { label: 'JOIN', color: 'var(--node-join)' },
  { label: 'WHERE', color: 'var(--node-where)' },
  { label: 'GROUP', color: 'var(--node-group)' },
  { label: 'ORDER', color: 'var(--node-order)' },
  { label: 'STAGE', color: 'var(--node-stage)' },
  { label: 'OUTPUT', color: 'var(--node-output)' },
]
</script>

<template>
  <div class="flex flex-wrap gap-3 px-3 py-2 text-[11px]">
    <div v-for="item in legendItems" :key="item.label" class="flex items-center gap-1.5">
      <span class="w-2.5 h-2.5 rounded-sm" :style="{ backgroundColor: item.color }"></span>
      <span class="text-gray-600 dark:text-gray-400">{{ item.label }}</span>
    </div>
  </div>
</template>
