<script setup lang="ts">
import { ref } from 'vue'

defineProps<{
  text: string
}>()

const show = ref(false)
</script>

<template>
  <div class="relative inline-block" @mouseenter="show = true" @mouseleave="show = false">
    <slot />
    <div
      v-if="show && text"
      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1.5 text-xs text-white bg-gray-800 dark:bg-gray-200 dark:text-gray-800 rounded-md shadow-lg whitespace-nowrap z-50 pointer-events-none"
    >
      {{ text }}
      <div class="absolute top-full left-1/2 -translate-x-1/2 w-2 h-2 bg-gray-800 dark:bg-gray-200 rotate-45 -mt-1"></div>
    </div>
  </div>
</template>
