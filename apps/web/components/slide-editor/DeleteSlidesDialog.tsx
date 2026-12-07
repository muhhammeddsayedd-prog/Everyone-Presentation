'use client';

import { useState } from 'react';
import { Modal } from '../ui/Overlay';
import type { SlideDeletion } from './slide-plans';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const names = (items: readonly string[]) => items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export interface DeleteRequest {
  /** What was chosen, for the title: "this slide", "3 slides" or the copy's name. */
  slideCount: number;
  /** A copy (slide group) was chosen: offer Ungroup next to deleting the group with its slides. */
  copy?: { name: string } | null;
  /** The plan for either answer to "delete roles left without slides?". */
  plan: (removeEmptyRoles: boolean) => SlideDeletion | { kind: 'none'; reason: string };
}

/** The one confirmation for deleting slides (work package E, item 20): counts first, then the choices that change what
 * is removed. People always stay in the project and the cast library; the Undo toast lasts ten seconds. */
export function DeleteSlidesDialog({ request, onDelete, onUngroup, onCancel }: {
  request: DeleteRequest; onDelete: (plan: SlideDeletion, removeEmptyRoles: boolean) => void; onUngroup?: () => void; onCancel: () => void;
}) {
  const [removeRoles, setRemoveRoles] = useState(true);
  const plan = request.plan(removeRoles); const options = request.plan(!removeRoles);
  const blocked = 'kind' in plan ? plan.reason : null;
  const emptied = !('kind' in plan) ? plan.emptied : !('kind' in options) ? options.emptied : [];
  const what = request.copy ? `${request.copy.name} and its ${plural(request.slideCount, 'slide')}` : request.slideCount === 1 ? 'this slide' : plural(request.slideCount, 'slide');
  const title = request.copy ? `Delete ${request.copy.name}?` : `Delete ${what}?`;
  const nothing = !('kind' in plan) && plan.slides === 0;
  const effect = 'kind' in plan ? '' : plan.slides === 0 ? 'Nothing will be deleted: each role keeps its only slide.'
    : `This removes ${plural(plan.choices, 'casting choice')} from ${plan.slides === 1 ? 'this slide' : `these ${plural(plan.slides, 'slide')}`}. People stay in the cast library.`;
  return <Modal inline title={title} role="alertdialog" onClose={onCancel}
    description={request.copy ? 'Ungroup keeps the slides and removes only the group title slide. Deleting removes the slides too.' : undefined}
    footer={<div className="button-row button-row-end">
      <button type="button" className="button" onClick={onCancel}>Cancel</button>
      {request.copy && onUngroup && <button type="button" className="button" onClick={onUngroup}>Ungroup</button>}
      <button type="button" className="button button-danger" disabled={Boolean(blocked) || nothing} onClick={() => { if (!('kind' in plan)) onDelete(plan, removeRoles); }}>
        {request.copy ? 'Delete group and slides' : request.slideCount === 1 ? 'Delete slide' : `Delete ${plural(request.slideCount, 'slide')}`}</button>
    </div>}>
    <div className="delete-slides" data-testid="delete-slides-dialog">
      {blocked ? <p role="alert">{blocked}</p> : <p role="status" className="delete-slides-effect">{effect}</p>}
      {emptied.length > 0 && <fieldset className="delete-slides-roles">
        <legend>{emptied.length === 1 ? `This is the last slide of ${emptied[0].name || 'its role'}.` : `${names(emptied.map(role => role.name || 'a role'))} lose their last slide.`}</legend>
        <label className="radio-row"><input type="radio" name="delete-roles" checked={removeRoles} onChange={() => setRemoveRoles(true)} />
          <span>Delete {emptied.length === 1 ? 'the role' : 'those roles'} too</span></label>
        <label className="radio-row"><input type="radio" name="delete-roles" checked={!removeRoles} onChange={() => setRemoveRoles(false)} />
          <span>Keep {emptied.length === 1 ? 'the role' : 'each role'} and {emptied.length === 1 ? 'its' : 'their'} first slide</span></label>
      </fieldset>}
      <p className="small muted">You can undo this for 10 seconds, also after reloading the page.</p>
    </div>
  </Modal>;
}
