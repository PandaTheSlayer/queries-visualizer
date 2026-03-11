<script setup lang="ts">
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useVisualizationStore } from '../../../stores/visualizationStore'

const props = defineProps<{
  id: string
  data: {
    label: string
    astNodeType: string
    description?: string
    sourceRange?: { from: number; to: number }
  }
}>()

const vizStore = useVisualizationStore()
const isActive = computed(() => vizStore.selectedNodeId === props.id || vizStore.hoveredNodeId === props.id)
</script>

<template>
  <div
    class="px-4 py-2.5 rounded-full border-2 border-green-500 dark:border-green-400 text-xs font-bold transition-all duration-150 cursor-pointer text-center bg-green-50 dark:bg-green-950/30"
    :class="[
      isActive
        ? 'shadow-lg ring-2 ring-green-400/50 scale-105'
        : 'shadow-sm hover:shadow-md'
    ]"
    @click="vizStore.selectNode(id)"
    @mouseenter="vizStore.hoverNode(id)"
    @mouseleave="vizStore.hoverNode(null)"
  >
    <div class="text-green-700 dark:text-green-300">{{ data.label }}</div>
    <Handle type="target" :position="Position.Left" class="!w-2 !h-2 !bg-green-400 !border-0" />
  </div>
</template>
