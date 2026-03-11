<script setup lang="ts">
import { useQueryStore } from '../../stores/queryStore'
import type { Dialect } from '../../parsers/types'

const queryStore = useQueryStore()

const dialects: { value: Dialect; label: string }[] = [
  { value: 'mysql', label: 'MySQL' },
  { value: 'clickhouse', label: 'ClickHouse' },
  { value: 'mongodb', label: 'MongoDB' },
]
</script>

<template>
  <div class="flex gap-1 p-1 bg-gray-100 dark:bg-gray-800 rounded-lg">
    <button
      v-for="d in dialects"
      :key="d.value"
      @click="queryStore.setDialect(d.value)"
      class="px-3 py-1.5 text-sm font-medium rounded-md transition-all duration-200"
      :class="[
        queryStore.dialect === d.value
          ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
          : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
      ]"
    >
      {{ d.label }}
    </button>
  </div>
</template>
