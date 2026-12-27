import sharedCss from '../styles/shared.css?inline'
import { store, type Decision } from '../state/store'

const sharedSheet = new CSSStyleSheet()
sharedSheet.replaceSync(sharedCss)

/**
 * Base class for the app's custom elements: open shadow root with the shared
 * stylesheet plus the component's own styles, and re-rendering on store changes.
 */
export abstract class Component extends HTMLElement {
  /** Component-specific CSS */
  static styles = ''
  /** Store change kinds that trigger a re-render */
  protected listensTo: ('projects' | 'ui')[] = ['projects', 'ui']

  protected readonly root: ShadowRoot
  private onStoreChange = (e: Event) => {
    if (this.listensTo.includes((e as CustomEvent).detail)) this.update((e as CustomEvent).detail)
  }

  constructor() {
    super()
    this.root = this.attachShadow({ mode: 'open' })
    const ctor = this.constructor as typeof Component
    const sheets = [sharedSheet]
    if (ctor.styles) {
      const own = new CSSStyleSheet()
      own.replaceSync(ctor.styles)
      sheets.push(own)
    }
    this.root.adoptedStyleSheets = sheets
  }

  private wired = false

  connectedCallback() {
    store.addEventListener('change', this.onStoreChange)
    this.render()
    if (!this.wired) {
      this.wired = true
      this.on('change', '[data-decision]', (_e, el) => store.decide(el.dataset.decision!, (el as HTMLSelectElement).value as Decision))
      this.wire()
    }
  }

  /** Sets up (delegated) event listeners, once per element */
  protected wire() {}

  disconnectedCallback() {
    store.removeEventListener('change', this.onStoreChange)
  }

  /** Called on store changes; re-renders everything by default */
  protected update(_what: 'projects' | 'ui') {
    this.renderKeepingFocus()
  }

  /** Re-renders while keeping focus and caret in the element that had it (matched by id) */
  protected renderKeepingFocus() {
    const active = this.root.activeElement as HTMLInputElement | null
    const id = active?.id
    const selection = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : undefined
    this.render()
    if (!id) return
    const again = this.root.getElementById(id) as HTMLInputElement | null
    if (!again) return
    again.focus()
    const [start, end] = selection ?? []
    if (start != null) {
      try {
        again.setSelectionRange(start, end ?? start)
      } catch {
        // Not a text input (select, checkbox…)
      }
    }
  }

  protected abstract render(): void

  protected $<T extends Element = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!
  }

  /** Handles clicks and arrow keys on the tabs of renderTabs(); `select` must render the tab with this id */
  protected onTab(select: (tab: string, group: string) => void) {
    this.on('click', '[role=tab]', (_e, el) => select(el.dataset.tab!, el.dataset.group!))
    this.on('keydown', '[role=tab]', (e, el) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
      if (!step) return
      e.preventDefault()
      const tabs = [...el.parentElement!.querySelectorAll<HTMLElement>('[role=tab]')]
      const next = tabs[(tabs.indexOf(el) + step + tabs.length) % tabs.length]!
      select(next.dataset.tab!, next.dataset.group!)
      this.$(`#${next.id}`).focus()
    })
  }

  /** Delegated event listener on elements matching a selector inside the shadow root */
  protected on<K extends keyof HTMLElementEventMap>(
    type: K,
    selector: string,
    handler: (event: HTMLElementEventMap[K], target: HTMLElement) => void,
  ) {
    this.root.addEventListener(type, e => {
      const target = (e.target as Element).closest?.(selector)
      if (target && this.root.contains(target)) handler(e as HTMLElementEventMap[K], target as HTMLElement)
    })
  }
}
