<script setup lang="ts">
import { ref, onUnmounted } from 'vue'

const props = withDefaults(defineProps<{
  initialRatio?: number
  minRatio?: number
  maxRatio?: number
}>(), {
  initialRatio: 0.4,
  minRatio: 0.2,
  maxRatio: 0.8,
})

const containerRef = ref<HTMLDivElement>()
const ratio = ref(props.initialRatio)
const isDragging = ref(false)

function onMouseDown(e: MouseEvent) {
  e.preventDefault()
  isDragging.value = true
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

function onMouseMove(e: MouseEvent) {
  if (!isDragging.value || !containerRef.value) return
  const rect = containerRef.value.getBoundingClientRect()
  let newRatio = (e.clientX - rect.left) / rect.width
  newRatio = Math.max(props.minRatio, Math.min(props.maxRatio, newRatio))
  ratio.value = newRatio
}

function onMouseUp() {
  isDragging.value = false
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onMouseUp)
}

onUnmounted(() => {
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onMouseUp)
})
</script>

<template>
  <div ref="containerRef" class="flex h-full w-full overflow-hidden" :class="{ 'select-none': isDragging }">
    <!-- Left panel -->
    <div class="overflow-hidden" :style="{ width: `${ratio * 100}%` }">
      <slot name="left" />
    </div>

    <!-- Divider -->
    <div
      class="w-1 cursor-col-resize shrink-0 relative group"
      :class="[
        isDragging
          ? 'bg-blue-500'
          : 'bg-gray-200 dark:bg-gray-700 hover:bg-blue-400 dark:hover:bg-blue-500'
      ]"
      @mousedown="onMouseDown"
    >
      <div class="absolute inset-y-0 -left-1 -right-1"></div>
    </div>

    <!-- Right panel -->
    <div class="flex-1 overflow-hidden">
      <slot name="right" />
    </div>
  </div>
</template>
