<script setup lang="ts">
import { computed } from 'vue'
import DataFieldCell from './DataFieldCell.vue'
import type { DataRow } from '../../../transformers/dataFlowTypes'

const GROUP_COLORS = [
  '#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6',
  '#06b6d4', '#ec4899', '#f97316',
]

const props = defineProps<{
  row: DataRow
  groupColorIndex?: number
}>()

const borderColor = computed(() => {
  if (props.row.groupKey != null && props.groupColorIndex != null) {
    return GROUP_COLORS[props.groupColorIndex % GROUP_COLORS.length]
  }
  return undefined
})

const fields = computed(() => {
  return Object.entries(props.row.fields).map(([key, value]) => ({
    key,
    value,
    status: props.row.fieldStatus?.[key],
  }))
})
</script>

<template>
  <div
    class="df-row-card rounded-md border px-2.5 py-1.5 font-mono text-xs transition-all duration-300"
    :class="{
      'df-row-excluded': row.rowStatus === 'excluded',
      'df-row-new': row.rowStatus === 'new',
      'df-row-merged': row.rowStatus === 'merged',
      'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800': !row.rowStatus || row.rowStatus === 'included',
    }"
    :style="borderColor ? { borderLeftColor: borderColor, borderLeftWidth: '3px' } : undefined"
  >
    <div class="flex flex-wrap gap-x-3 gap-y-0.5">
      <DataFieldCell
        v-for="field in fields"
        :key="field.key"
        :field-name="field.key"
        :value="field.value"
        :status="field.status"
      />
    </div>
  </div>
</template>
