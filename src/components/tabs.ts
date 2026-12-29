import { esc } from '../util/html'

export interface Tab<Id extends string = string> {
  id: Id
  label: string
  /** HTML of the panel */
  html: string
  /** Small text after the label */
  count?: string
  bad?: boolean
  /** Shows a warning sign, explained by this text */
  warning?: string
}

export const TAB_STYLES = `
    .tabs { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border); overflow-x: auto; }
    .tabs button { flex: none; border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; color: var(--muted); font-weight: 600; font-size: 0.9rem; padding: 0.5rem 0.75rem; }
    .tabs button:hover { color: var(--text); }
    .tabs button[aria-selected=true] { color: var(--accent); border-bottom-color: var(--accent); }
    .tabs button:focus-visible { outline-offset: -2px; }
    .tabs .count { font-size: 0.75rem; background: var(--surface-2); color: var(--muted); border-radius: 999px; padding: 0 0.5em; }
    .tabs .count.bad { background: var(--n-soft); color: var(--n); }
    .tabs .warning { color: var(--a); }
    @media (max-width: 640px) { .tabs { flex-wrap: wrap; } .tabs button { padding: 0.4rem 0.6rem; } }
    .panel { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
`

/** Tabs and the panel of the current one (the first by default); see Component.onTab() */
export function renderTabs(group: string, label: string, tabs: Tab[], currentId?: string): string {
  const current = tabs.find(t => t.id === currentId) ?? tabs[0]!
  return `
        <div class="tabs" role="tablist" aria-label="${esc(label)}">${tabs
          .map(
            t =>
              `<button role="tab" id="tab-${t.id}" data-tab="${t.id}" data-group="${group}" aria-selected="${t === current}" aria-controls="panel-${group}" ${t === current ? '' : 'tabindex="-1"'}>${t.warning ? `<span class="warning" role="img" aria-label="Warning" title="${esc(t.warning)}">⚠</span> ` : ''}${esc(t.label)}${t.count ? ` <span class="count ${t.bad ? 'bad' : ''}">${esc(t.count)}</span>` : ''}</button>`,
          )
          .join('')}</div>
        <div role="tabpanel" id="panel-${group}" class="panel" aria-labelledby="tab-${current.id}">${current.html}</div>`
}
