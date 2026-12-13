import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { python } from '@codemirror/lang-python'
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { lintKeymap, openLintPanel, setDiagnostics } from '@codemirror/lint'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import {
  activateHover,
  closeHoverTooltips,
  drawSelection,
  EditorView,
  highlightActiveLine,
  hoverTooltip,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { createAnalyzer } from 'pywell/analysis'
import { createAssistance } from './assistance'

const syntax = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: 'oklch(37% 0.17 35)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'oklch(36% 0.1 150)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'oklch(38% 0.13 75)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'oklch(38% 0.13 280)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'oklch(36% 0.13 320)' },
  { tag: [tags.variableName, tags.propertyName], color: 'oklch(36% 0.09 235)' },
  { tag: tags.comment, color: 'oklch(45% 0.03 75)', fontStyle: 'italic' },
  { tag: tags.punctuation, color: 'oklch(42% 0.015 75)' },
])

interface EditorOptions {
  parent: HTMLElement
  checks: HTMLButtonElement
  position: HTMLElement
  source: string
  onRun(): void
  canInstall(requirement: string): boolean
  onInstall(requirement: string): void
}

export function createEditor(options: EditorOptions) {
  const { parent, checks, position, source, onRun, canInstall, onInstall } = options
  const analyzer = createAnalyzer({ previewStubs: true })
  const assistance = createAssistance(analyzer)
  let timer = 0
  let revision = 0
  let awake = false
  let installed: Record<string, string> = {}

  function status(label: string, state: 'checking' | 'ready' | 'issues' | 'failed', title: string) {
    checks.textContent = label
    checks.dataset.state = state
    checks.title = title
    checks.disabled = state === 'checking' || state === 'ready'
  }

  function queueCheck() {
    const request = ++revision
    clearTimeout(timer)
    status('Checking types…', 'checking', '')
    timer = window.setTimeout(async () => {
      try {
        const { doc } = view.state
        const diagnostics = await analyzer.check(doc.toString())
        if (revision !== request) return
        const fixable = diagnostics.map(({ actions, requirement, ...diagnostic }) => {
          const install =
            requirement && canInstall(requirement)
              ? [
                  {
                    name: `Install ${requirement}`,
                    apply(target: EditorView) {
                      if (revision === request && target.state.doc.eq(doc) && canInstall(requirement))
                        onInstall(requirement)
                    },
                  },
                ]
              : []
          const fixes = actions.map(({ title, edits }) => ({
            name: title,
            apply(target: EditorView) {
              // The panel can outlive the checked text until the next check finishes.
              if (target.state.doc.eq(doc)) target.dispatch({ changes: edits, userEvent: 'input.fix' })
            },
          }))
          return { ...diagnostic, actions: [...install, ...fixes] }
        })
        view.dispatch(setDiagnostics(view.state, fixable))
        checks.toggleAttribute(
          'data-error',
          diagnostics.some((diagnostic) => diagnostic.severity === 'error'),
        )
        const count = diagnostics.length
        if (count) {
          status(`${count} diagnostic${count === 1 ? '' : 's'}`, 'issues', 'Show diagnostics')
        } else {
          status('No issues', 'ready', '')
        }
      } catch (error) {
        if (revision !== request) return
        view.dispatch(setDiagnostics(view.state, []))
        status('Check failed · Retry', 'failed', String(error))
      }
    }, 250)
  }

  async function loadFiles() {
    const request = ++revision
    clearTimeout(timer)
    status('Checking types…', 'checking', '')
    view.dispatch({ effects: closeHoverTooltips })
    try {
      await analyzer.setFiles(installed)
      if (request === revision) queueCheck()
    } catch (error) {
      if (request === revision) status('Check failed · Retry', 'failed', String(error))
    }
  }

  /** Download and start ty on the first sign of use. */
  function wake() {
    if (awake) return
    awake = true
    void loadFiles()
  }

  const typeInfo = hoverTooltip(
    async (editor, offset, side) => {
      const word = editor.state.wordAt(offset)
      if (!word || (side < 0 && offset === word.from)) return null
      const request = revision
      const result = await analyzer.hover(editor.state.doc.toString(), word.from).catch(() => null)
      if (!result || request !== revision) return null
      return {
        pos: word.from,
        end: word.to,
        above: true,
        create() {
          const dom = document.createElement('pre')
          dom.className = 'type-info'
          dom.textContent = result
          return { dom }
        },
      }
    },
    { hideOnChange: true, hoverTime: 175 },
  )

  function inspect() {
    wake()
    view.focus()
    activateHover(view, view.state.selection.main.head, 1, {
      tooltip: typeInfo,
      until: (tr) => tr.docChanged || tr.selection !== undefined,
    })
    return true
  }

  function updatePosition(state: EditorState) {
    const cursor = state.selection.main.head
    const line = state.doc.lineAt(cursor)
    position.textContent = `Ln ${line.number}, Col ${cursor - line.from + 1}`
  }

  const extensions = [
    python(),
    syntaxHighlighting(syntax),
    history(),
    drawSelection(),
    lineNumbers(),
    EditorView.lineWrapping,
    highlightActiveLine(),
    highlightSelectionMatches(),
    indentOnInput(),
    indentUnit.of('    '),
    EditorState.tabSize.of(4),
    bracketMatching(),
    closeBrackets(),
    assistance.extension,
    typeInfo,
    EditorView.contentAttributes.of({
      'aria-label': 'Python source',
      'aria-keyshortcuts':
        'Control+Enter Meta+Enter Control+Shift+H Meta+Shift+H Control+Shift+Space Meta+Shift+Space F12',
      spellcheck: 'false',
    }),
    keymap.of([
      {
        key: 'Mod-Enter',
        run: () => {
          onRun()
          return true
        },
      },
      { key: 'Mod-Shift-h', run: inspect },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...lintKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) queueCheck()
      if (update.docChanged || update.selectionSet) updatePosition(update.state)
    }),
  ]
  const view: EditorView = new EditorView({ parent, doc: source, extensions })
  // Typing needs focus first, so these also cover key presses.
  for (const event of ['pointerover', 'focusin']) view.dom.addEventListener(event, wake, { once: true })
  checks.addEventListener('click', () => {
    if (!awake) wake()
    else if (checks.dataset.state === 'failed') void loadFiles()
    else openLintPanel(view)
  })
  updatePosition(view.state)

  return {
    inspect,
    source: () => view.state.doc.toString(),
    setSource(doc: string) {
      assistance.cancel()
      view.setState(EditorState.create({ doc, extensions }))
      updatePosition(view.state)
      wake()
      queueCheck()
    },
    setFiles(files: Record<string, string>) {
      installed = files
      if (awake) void loadFiles()
    },
    destroy() {
      revision++
      clearTimeout(timer)
      assistance.cancel()
      view.destroy()
      analyzer.close()
    },
  }
}
