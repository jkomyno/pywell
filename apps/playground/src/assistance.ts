import {
  autocompletion,
  closeCompletion,
  pickedCompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { StateEffect, StateField } from '@codemirror/state'
import { EditorView, keymap, showTooltip, type Tooltip } from '@codemirror/view'
import type { Analyzer, Definition, SignatureHelp } from 'pywell/analysis'

// Names for the kinds that CodeMirror draws differently.
const icons: Record<string, string> = {
  constructor: 'function',
  enummember: 'enum',
  field: 'property',
  module: 'namespace',
  struct: 'variable',
  typeparameter: 'type',
}

interface Popup {
  tooltip: Tooltip
  /** Stay open while the cursor moves, because a newer reply will replace it. */
  follows: boolean
}

const setPopup = StateEffect.define<Popup | null>()
const popup = StateField.define<Popup | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setPopup)) return effect.value
    if (!value || (!tr.docChanged && !tr.selection)) return value
    if (!value.follows) return null
    return { ...value, tooltip: { ...value.tooltip, pos: tr.changes.mapPos(value.tooltip.pos) } }
  },
  provide: (field) => showTooltip.from(field, (value) => value && value.tooltip),
})

function element(tag: string, className: string, ...children: Array<Node | string>): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  node.append(...children)
  return node
}

function signatureView({ signatures, active }: SignatureHelp): HTMLElement {
  const { label, documentation, parameters, activeParameter } = signatures[active] ?? signatures[0]
  let start = 0
  let end = 0
  // Search in order, because one parameter's text can also occur inside another.
  for (const parameter of parameters.slice(0, (activeParameter ?? -1) + 1)) {
    start = label.indexOf(parameter.label, end)
    if (start < 0) break
    end = start + parameter.label.length
  }
  const dom = element('div', 'type-info signature-help')
  if (start < 0 || end === 0) dom.append(label)
  else dom.append(label.slice(0, start), element('mark', '', label.slice(start, end)), label.slice(end))
  if (signatures.length > 1) dom.append(element('p', '', `Overload ${active + 1} of ${signatures.length}`))
  if (documentation) dom.append(element('p', '', documentation.trim().split('\n\n')[0]))
  return dom
}

function definitionView({ path, preview }: Definition): HTMLElement {
  return element('div', 'type-info definition', element('p', '', path.replace('vendored://', '')), preview)
}

/** Completion, signature help and definition navigation. `cancel` drops replies for a replaced document. */
export function createAssistance(analyzer: Analyzer) {
  let request = 0
  let following = false

  async function complete(context: CompletionContext): Promise<CompletionResult | null> {
    const { state, pos, explicit } = context
    const from = context.matchBefore(/[\p{L}\p{N}_]*/u)?.from ?? pos
    if (!explicit && (context.tokenBefore(['Number']) || (from === pos && !context.matchBefore(/\./)))) return null
    const items = await analyzer.complete(state.doc.toString(), pos).catch(() => [])
    if (context.aborted || !items.length) return null
    // Without `validFor`, CodeMirror asks again after each edit, so import edits always match the document.
    return {
      from,
      options: items.map(({ label, insert, kind = '', detail, documentation, module, edits }, index) => ({
        label,
        type: icons[kind] ?? kind,
        detail: module,
        info: [detail, documentation].filter(Boolean).join('\n\n') || undefined,
        sortText: String(index).padStart(5, '0'),
        boost: edits.length ? -1 : 0,
        apply(view, completion, start, to) {
          const changes = view.state.changes([...edits, { from: start, to, insert }])
          view.dispatch({
            changes,
            selection: { anchor: changes.mapPos(to, 1) },
            annotations: pickedCompletion.of(completion),
            userEvent: 'input.complete',
            scrollIntoView: true,
          })
        },
      })),
    }
  }

  async function showSignature(view: EditorView) {
    const current = ++request
    following = true
    const { doc, selection } = view.state
    const pos = selection.main.head
    const help = await analyzer.signature(doc.toString(), pos).catch(() => null)
    if (current !== request) return
    following = help !== null
    const tooltip: Tooltip | null = help && { pos, above: true, create: () => ({ dom: signatureView(help) }) }
    view.dispatch({ effects: setPopup.of(tooltip && { tooltip, follows: true }) })
  }

  async function showDefinition(view: EditorView) {
    const current = ++request
    following = false
    // This also cancels a pending completion query, so its list cannot open over the definition.
    closeCompletion(view)
    const { doc, selection } = view.state
    const pos = selection.main.head
    const [target] = await analyzer.definition(doc.toString(), pos).catch(() => [])
    if (current !== request || !target) return
    if (target.path === 'main.py') {
      view.dispatch({
        selection: { anchor: target.from, head: target.to },
        effects: [setPopup.of(null), EditorView.scrollIntoView(target.from, { y: 'center' })],
      })
    } else {
      const tooltip: Tooltip = { pos, above: true, create: () => ({ dom: definitionView(target) }) }
      view.dispatch({ effects: setPopup.of({ tooltip, follows: false }) })
    }
  }

  function cancel() {
    request++
    following = false
  }

  return {
    cancel,
    extension: [
      autocompletion({ override: [complete] }),
      popup,
      keymap.of([
        { key: 'F12', run: (view) => (void showDefinition(view), true) },
        { key: 'Mod-Shift-Space', run: (view) => (void showSignature(view), true) },
        {
          key: 'Escape',
          run(view) {
            cancel()
            if (!view.state.field(popup)) return false
            view.dispatch({ effects: setPopup.of(null) })
            return true
          },
        },
      ]),
      EditorView.updateListener.of(({ docChanged, selectionSet, state, transactions, view }) => {
        if (!docChanged && !selectionSet) return
        request++
        const { head } = state.selection.main
        const typed = transactions.some((tr) => tr.docChanged && tr.isUserEvent('input.type'))
        if (following || (typed && /[(,]/.test(state.sliceDoc(Math.max(0, head - 1), head)))) void showSignature(view)
      }),
    ],
  }
}
