<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { useQueryStore } from '../../../stores/queryStore'
import { useVisualizationStore } from '../../../stores/visualizationStore'
import { astToDataFlow } from '../../../transformers/astToDataFlow'
import StepperControls from './StepperControls.vue'
import DataFlowStep from './DataFlowStep.vue'
import CustomDataModal from './CustomDataModal.vue'
import type { DataRecord } from '../../../transformers/dataFlowTypes'

const queryStore = useQueryStore()
const vizStore = useVisualizationStore()

// Stepper state
const currentStepIndex = ref(0)
const isPlaying = ref(false)
const customData = ref<DataRecord[] | null>(null)
const showCustomDataModal = ref(false)

// Play timer
let playTimer: ReturnType<typeof setInterval> | null = null

// Compute data flow result
const dataFlowResult = computed(() => {
  if (!queryStore.parseResult?.ast) return null
  return astToDataFlow(queryStore.parseResult.ast, queryStore.query, customData.value)
})

const steps = computed(() => dataFlowResult.value?.steps ?? [])
const totalSteps = computed(() => steps.value.length)

const currentStep = computed(() => {
  if (steps.value.length === 0) return null
  const idx = Math.min(currentStepIndex.value, steps.value.length - 1)
  return steps.value[idx]
})

// Bidirectional highlight: select node when step changes
watch(currentStep, (step) => {
  if (step) {
    vizStore.selectNode(step.nodeId)
  }
})

// Reset stepper when query or mode changes
watch(
  () => queryStore.query,
  () => {
    currentStepIndex.value = 0
    stopPlaying()
  },
)

watch(
  () => vizStore.mode,
  () => {
    currentStepIndex.value = 0
    stopPlaying()
  },
)

// Navigation
function prevStep() {
  if (currentStepIndex.value > 0) currentStepIndex.value--
}

function nextStep() {
  if (currentStepIndex.value < totalSteps.value - 1) {
    currentStepIndex.value++
  } else {
    stopPlaying()
  }
}

function goToStep(n: number) {
  currentStepIndex.value = n - 1
}

function startPlaying() {
  isPlaying.value = true
  playTimer = setInterval(() => {
    if (currentStepIndex.value < totalSteps.value - 1) {
      currentStepIndex.value++
    } else {
      stopPlaying()
    }
  }, 1500)
}

function stopPlaying() {
  isPlaying.value = false
  if (playTimer) {
    clearInterval(playTimer)
    playTimer = null
  }
}

function handleCustomData(data: DataRecord[] | null) {
  customData.value = data
  currentStepIndex.value = 0
}

onUnmounted(() => {
  stopPlaying()
})
</script>

<template>
  <div class="h-full overflow-y-auto bg-gray-50 dark:bg-gray-900/50">
    <div v-if="steps.length > 0" class="p-4 max-w-4xl mx-auto">
      <!-- Header bar -->
      <div class="flex items-center justify-between mb-4">
        <h2 class="text-sm font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
          Data Flow
        </h2>
        <div class="flex items-center gap-3">
          <button
            class="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            @click="showCustomDataModal = true"
          >
            Custom Data
          </button>
          <StepperControls
            :current-step="currentStepIndex + 1"
            :total-steps="totalSteps"
            :is-playing="isPlaying"
            @prev="prevStep"
            @next="nextStep"
            @play="startPlaying"
            @pause="stopPlaying"
            @go-to="goToStep"
          />
        </div>
      </div>

      <!-- Current step -->
      <Transition name="df-step-transition" mode="out-in">
        <DataFlowStep
          v-if="currentStep"
          :key="currentStep.stepNumber"
          :step="currentStep"
          :dialect="queryStore.dialect"
        />
      </Transition>
    </div>

    <!-- Empty state -->
    <div v-else class="h-full flex items-center justify-center text-gray-400 dark:text-gray-500">
      <p>Enter a query to see data flow visualization</p>
    </div>

    <!-- Custom data modal -->
    <CustomDataModal
      :visible="showCustomDataModal"
      :current-data="customData"
      @close="showCustomDataModal = false"
      @apply="handleCustomData"
    />
  </div>
</template>
