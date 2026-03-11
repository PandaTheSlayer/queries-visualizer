import { computed } from 'vue'
import { useQueryStore } from '../stores/queryStore'

export function useParser() {
  const queryStore = useQueryStore()

  // Expose a way to trigger re-parse
  function reParse() {
    queryStore.parseQuery()
  }

  return {
    dialect: computed(() => queryStore.dialect),
    query: computed(() => queryStore.query),
    parseResult: computed(() => queryStore.parseResult),
    errors: computed(() => queryStore.errors),
    isParsing: computed(() => queryStore.isParsing),
    setDialect: queryStore.setDialect,
    setQuery: queryStore.setQuery,
    reParse,
  }
}
