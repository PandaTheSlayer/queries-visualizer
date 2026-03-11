import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Dialect, ParseResult, ParseError } from '../parsers/types'
import { demoQueries } from '../utils/demoQueries'
import { createParser } from '../parsers/parserFactory'
import { debounce } from '../utils/debounce'

export const useQueryStore = defineStore('query', () => {
  const dialect = ref<Dialect>('mysql')
  const query = ref(demoQueries.mysql)
  const parseResult = ref<ParseResult | null>(null)
  const errors = ref<ParseError[]>([])
  const isParsing = ref(false)

  function parseQuery() {
    isParsing.value = true
    try {
      const parser = createParser(dialect.value)
      const result = parser.parse(query.value)
      parseResult.value = result
      errors.value = result.errors
    } catch (e: any) {
      errors.value = [{ message: e.message || 'Unknown parse error' }]
      parseResult.value = null
    } finally {
      isParsing.value = false
    }
  }

  const debouncedParse = debounce(parseQuery, 300)

  function setDialect(d: Dialect) {
    dialect.value = d
    query.value = demoQueries[d]
    parseQuery()
  }

  function setQuery(q: string) {
    query.value = q
    debouncedParse()
  }

  // Initial parse
  parseQuery()

  return {
    dialect,
    query,
    parseResult,
    errors,
    isParsing,
    setDialect,
    setQuery,
    parseQuery,
  }
})
