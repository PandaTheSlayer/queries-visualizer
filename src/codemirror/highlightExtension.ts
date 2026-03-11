import { StateField, StateEffect } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'

export const setHighlight = StateEffect.define<{ from: number; to: number } | null>()

const highlightField = StateField.define<DecorationSet>({
  create() { return Decoration.none },
  update(decorations, tr) {
    for (const e of tr.effects) {
      if (e.is(setHighlight)) {
        if (e.value) {
          const mark = Decoration.mark({ class: 'cm-highlight-mark' })
          return Decoration.set([mark.range(e.value.from, e.value.to)])
        }
        return Decoration.none
      }
    }
    return decorations.map(tr.changes)
  },
  provide: f => EditorView.decorations.from(f),
})

export const highlightExtension = highlightField
