<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DataRecord } from '../../../transformers/dataFlowTypes'

const props = defineProps<{
  visible: boolean
  currentData: DataRecord[] | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', data: DataRecord[] | null): void
}>()

const jsonText = ref('')
const error = ref('')

watch(
  () => props.visible,
  (v) => {
    if (v) {
      jsonText.value = props.currentData
        ? JSON.stringify(props.currentData, null, 2)
        : ''
      error.value = ''
    }
  },
)

function apply() {
  if (!jsonText.value.trim()) {
    emit('apply', null)
    emit('close')
    return
  }

  try {
    const parsed = JSON.parse(jsonText.value)
    if (!Array.isArray(parsed)) {
      error.value = 'JSON must be an array of objects'
      return
    }
    if (parsed.length === 0) {
      error.value = 'Array must not be empty'
      return
    }
    if (typeof parsed[0] !== 'object' || parsed[0] === null) {
      error.value = 'Each element must be a plain object'
      return
    }
    error.value = ''
    emit('apply', parsed as DataRecord[])
    emit('close')
  } catch (e) {
    error.value = `Invalid JSON: ${(e as Error).message}`
  }
}

function reset() {
  jsonText.value = ''
  error.value = ''
  emit('apply', null)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      @click.self="emit('close')"
    >
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg mx-4 overflow-hidden">
        <!-- Header -->
        <div class="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <h2 class="text-sm font-semibold text-gray-800 dark:text-gray-200">Custom Sample Data</h2>
          <button
            class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
            @click="emit('close')"
          >
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
            </svg>
          </button>
        </div>

        <!-- Body -->
        <div class="px-4 py-3 space-y-3">
          <p class="text-xs text-gray-500 dark:text-gray-400">
            Paste a JSON array of objects to use as initial data. Leave empty to use auto-generated data.
          </p>

          <textarea
            v-model="jsonText"
            class="w-full h-48 px-3 py-2 text-xs font-mono rounded-md border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            placeholder='[
  { "id": 1, "name": "Alice", "status": "active" },
  { "id": 2, "name": "Bob", "status": "inactive" }
]'
          />

          <p v-if="error" class="text-xs text-red-500">{{ error }}</p>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between px-4 py-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
          <button
            class="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            @click="reset"
          >
            Reset to auto-generated
          </button>
          <div class="flex gap-2">
            <button
              class="px-3 py-1.5 text-xs rounded-md border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
              @click="emit('close')"
            >
              Cancel
            </button>
            <button
              class="px-3 py-1.5 text-xs rounded-md bg-blue-500 text-white hover:bg-blue-600"
              @click="apply"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
