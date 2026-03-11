<script setup lang="ts">
defineProps<{
  currentStep: number
  totalSteps: number
  isPlaying: boolean
}>()

const emit = defineEmits<{
  (e: 'prev'): void
  (e: 'next'): void
  (e: 'play'): void
  (e: 'pause'): void
  (e: 'goTo', step: number): void
}>()
</script>

<template>
  <div class="flex items-center gap-2 select-none">
    <!-- Prev -->
    <button
      class="df-stepper-btn"
      :disabled="currentStep <= 1"
      @click="emit('prev')"
      title="Previous step"
    >
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/>
      </svg>
    </button>

    <!-- Play/Pause -->
    <button
      class="df-stepper-btn"
      :disabled="totalSteps <= 1"
      @click="isPlaying ? emit('pause') : emit('play')"
      :title="isPlaying ? 'Pause' : 'Play'"
    >
      <!-- Play icon -->
      <svg v-if="!isPlaying" class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
        <path d="M8 5v14l11-7z"/>
      </svg>
      <!-- Pause icon -->
      <svg v-else class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
        <rect x="6" y="4" width="4" height="16" rx="1"/>
        <rect x="14" y="4" width="4" height="16" rx="1"/>
      </svg>
    </button>

    <!-- Next -->
    <button
      class="df-stepper-btn"
      :disabled="currentStep >= totalSteps"
      @click="emit('next')"
      title="Next step"
    >
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/>
      </svg>
    </button>

    <!-- Step counter -->
    <span class="text-xs font-medium text-gray-500 dark:text-gray-400 tabular-nums min-w-[3rem] text-center">
      {{ currentStep }} / {{ totalSteps }}
    </span>

    <!-- Step dots -->
    <div v-if="totalSteps <= 15" class="flex gap-1 ml-1">
      <button
        v-for="n in totalSteps"
        :key="n"
        class="w-2 h-2 rounded-full transition-all duration-200"
        :class="n === currentStep
          ? 'bg-blue-500 dark:bg-blue-400 scale-125'
          : n < currentStep
            ? 'bg-blue-300 dark:bg-blue-600'
            : 'bg-gray-300 dark:bg-gray-600'"
        @click="emit('goTo', n)"
        :title="`Step ${n}`"
      />
    </div>
  </div>
</template>
