const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]!)
}

/** Renders the small subset of Markdown used by caniuse texts: links and `code` */
export function inlineMarkdown(text: string): string {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\n/g, '<br>')
}

export function percent(value: number, total: number): string {
  if (!total) return '–'
  const p = (value / total) * 100
  // Never round a partial share up to 100% (or down to 0%), it would look like full support.
  if (p >= 99.95) return value < total - 1e-9 ? '>99.9%' : '100%'
  if (p > 0 && p < 0.05) return '<0.1%'
  return `${p === 0 ? '0' : p.toFixed(1)}%`
}
