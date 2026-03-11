import { type Diagnostic, setDiagnostics } from '@codemirror/lint'
// Re-export for use
export { setDiagnostics }
export type { Diagnostic }

import type { ParseError } from '../parsers/types'

export function parseErrorsToDiagnostics(errors: ParseError[], docLength: number): Diagnostic[] {
  return errors.map(err => {
    const from = err.offset ?? 0
    const to = Math.min(from + 1, docLength)
    return {
      from,
      to,
      severity: 'error' as const,
      message: err.message,
    }
  })
}
