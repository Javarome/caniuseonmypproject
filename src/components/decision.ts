import { store, type Decision } from '../state/store'
import { esc } from '../util/html'

/** What each choice means, as a sentence */
export function describeDecision(id: string): string {
  const name = store.project.name
  switch (store.decision(id)) {
    case 'unused':
      return `You marked this as a false positive: ${name} is not checked against it.`
    case 'used':
      return `You added it: ${name} is checked against it${store.project.audit ? ', though the audit did not detect it' : ''}.`
    case 'handled':
      return `You marked it as handled: where it is missing, the code of ${name} works without it. It no longer counts as breaking.`
    case 'accepted':
      return `You accepted that it does not work where it is missing. It no longer counts as breaking.`
    case 'auto':
      return store.isDetected(id)
        ? ''
        : `Not used by ${name}, as far as ${store.project.audit ? 'the audit' : 'its inventory'} can tell: this support is what it would get by using it.`
  }
}

/** Lets the user correct the audit about a feature, or settle its gaps */
export function renderDecision(id: string): string {
  const detected = store.isDetected(id)
  const audited = !!store.project.audit
  const choices: [Decision, string][] = [
    ['auto', detected ? 'Used (detected)' : audited ? 'Not used (not detected)' : 'Not used'],
    detected ? ['unused', 'Not used: false positive'] : ['used', audited ? 'Used: missed by the audit' : 'Used'],
    ['handled', 'Used, handled where missing'],
    ['accepted', 'Used, accepted where missing'],
  ]
  const current = store.decision(id)
  return `<select class="decision" id="decision-${esc(id)}" data-decision="${esc(id)}" aria-label="${esc(`${store.db.features[id]?.title ?? id} in ${store.project.name}`)}" title="Correct the audit, or settle where this feature is missing">${choices
    .map(([d, label]) => `<option value="${d}" ${d === current ? 'selected' : ''}>${esc(label)}</option>`)
    .join('')}</select>`
}
