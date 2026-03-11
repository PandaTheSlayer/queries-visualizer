<script setup lang="ts">
import { useQueryStore } from '../../stores/queryStore'

const queryStore = useQueryStore()
</script>

<template>
  <div
    v-if="queryStore.errors.length > 0"
    class="border-t border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-4 py-2 max-h-24 overflow-auto"
  >
    <div
      v-for="(error, i) in queryStore.errors"
      :key="i"
      class="flex items-start gap-2 text-sm text-red-700 dark:text-red-400"
    >
      <span class="shrink-0 mt-0.5">&#9888;</span>
      <span>{{ error.message }}</span>
      <span v-if="error.line" class="text-red-500 dark:text-red-500 text-xs">(line {{ error.line }})</span>
    </div>
  </div>
</template>
