import { store, type Decision } from '../state/store'
import { esc } from '../util/html'

/** Label of the status when the user decided nothing */
const automatic = (id: string) => (store.isDetected(id) ? 'Used (detected)' : store.project.audit ? 'Not used (not detected)' : 'Not used')

/** What the current status means and how to change it, as a sentence */
export function describeDecision(id: string): string {
  const name = store.project.name
  const undo = ` Choose “${automatic(id)}” to undo.`
  switch (store.decision(id)) {
    case 'unused':
      return `You marked this as a false positive: ${name} is not checked against it.${undo}`
    case 'used':
      return `You added it: ${name} is checked against it${store.project.audit ? ', though the audit did not detect it' : ''}.${undo}`
    case 'handled':
      return `You marked it as handled: where it is missing, the code of ${name} works without it. It counts as acknowledged, no longer as not supported.${undo}`
    case 'accepted':
      return `You accepted that it does not work where it is missing. It counts as acknowledged, no longer as not supported.${undo}`
    case 'auto':
      return store.isDetected(id)
        ? `The audit found it in ${name}. Change the status if that is wrong, or if you already deal with the browsers that miss it.`
        : `Not used by ${name}, as far as ${store.project.audit ? 'the audit' : 'its inventory'} can tell: this support is what it would get by using it. Change the status if it is used.`
  }
}

/** Shows the status of a feature, and lets the user correct the audit or settle its gaps */
export function renderDecision(id: string): string {
  const detected = store.isDetected(id)
  const audited = !!store.project.audit
  const groups: [string, [Decision, string][]][] = [
    [audited ? 'From the audit' : 'Default', [['auto', automatic(id)]]],
    [
      audited ? 'Correct the audit' : 'Change to',
      [detected ? ['unused', 'Not used: false positive'] : ['used', audited ? 'Used: missed by the audit' : 'Used']],
    ],
    ['Acknowledged', [['handled', 'Used, handled where missing'], ['accepted', 'Used, accepted where missing']]],
  ]
  const current = store.decision(id)
  const title = store.db.features[id]?.title ?? id
  return `<select class="decision ${current === 'auto' ? '' : 'decided'}" id="decision-${esc(id)}" data-decision="${esc(id)}" aria-label="${esc(`Status of ${title} in ${store.project.name}`)}" title="${current === 'auto' ? 'Current status: change it to correct the audit' : 'Status you chose: change it at any time'}">${groups
    .map(([label, choices]) => `<optgroup label="${esc(label)}">${choices.map(([d, text]) => `<option value="${d}" ${d === current ? 'selected' : ''}>${esc(text)}</option>`).join('')}</optgroup>`)
    .join('')}</select>`
}
