<script setup lang="ts">
import { computed } from 'vue'
import type { DataValue } from '../../../transformers/dataFlowTypes'

const props = defineProps<{
  fieldName: string
  value: DataValue
  status?: 'kept' | 'removed' | 'added' | 'modified' | 'highlighted'
}>()

const formattedValue = computed(() => {
  const v = props.value
  if (v === null) return 'null'
  if (v === undefined) return 'undefined'
  if (typeof v === 'string') return `"${v}"`
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (Array.isArray(v)) return `[${v.length} items]`
  return String(v)
})

const isNull = computed(() => props.value === null)
</script>

<template>
  <span
    class="inline-flex items-baseline gap-1 text-xs font-mono leading-tight transition-all duration-300"
    :class="{
      'opacity-40 line-through': status === 'removed',
      'df-field-added': status === 'added',
      'df-field-modified': status === 'modified',
      'df-field-highlighted': status === 'highlighted',
    }"
  >
    <span class="text-gray-400 dark:text-gray-500">{{ fieldName }}:</span>
    <span
      :class="{
        'text-emerald-600 dark:text-emerald-400': typeof value === 'number',
        'text-amber-600 dark:text-amber-400': typeof value === 'string',
        'text-blue-500 dark:text-blue-400': typeof value === 'boolean',
        'italic text-gray-400 dark:text-gray-500': isNull,
        'text-purple-500 dark:text-purple-400': Array.isArray(value),
      }"
    >{{ formattedValue }}</span>
  </span>
</template>
