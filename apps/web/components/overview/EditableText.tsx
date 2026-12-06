'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { errorMessage } from '../api';
import { Icon } from '../Icon';

/* Text that edits in place (owner 2026-12-06: the project title is renamed by clicking it). Click or Enter starts
 * editing; Enter or leaving the field saves; Escape cancels. Empty values are never saved. The saved value is the
 * server's answer, so a rejected or changed save shows the record as it is. */
export function EditableText({ value, label, onSave, onDirtyChange, disabled = false, disabledReason, as: Tag = 'span', className, placeholder, maxLength = 200, stop = false }: {
  value: string; /** "Project name": used in the accessible labels. */ label: string; onSave: (next: string) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void; disabled?: boolean; disabledReason?: string; as?: 'h1' | 'span' | 'p'; className?: string; placeholder?: string; maxLength?: number; /** The brand's green full stop after the text (hidden from assistive tech). */ stop?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const dirty = editing && draft.trim() !== value;
  useEffect(() => { onDirtyChange?.(dirty || saving); }, [dirty, saving, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);
  useEffect(() => { if (!editing && restoreFocus.current) { restoreFocus.current = false; trigger.current?.focus(); } }, [editing]);

  function start() { if (disabled) return; setDraft(value); setError(''); setEditing(true); }
  function cancel() { restoreFocus.current = true; setDraft(value); setError(''); setEditing(false); }
  async function commit(keepFocus: boolean) {
    if (saving) return;
    const next = draft.trim();
    if (!next) { setError(`Enter a ${label.toLowerCase()} to save.`); return; }
    if (next === value) { restoreFocus.current = keepFocus; setEditing(false); return; }
    setSaving(true); setError('');
    try { await onSave(next); restoreFocus.current = keepFocus; setEditing(false); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setSaving(false); }
  }
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') { event.preventDefault(); void commit(true); }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  }

  if (editing) return <span className={`editable editable-editing ${className ?? ''}`} data-saving={saving || undefined}>
    <Tag className="editable-text editable-shell">
      <input ref={input} className="editable-input" value={draft} maxLength={maxLength} dir="auto" aria-label={label} aria-invalid={Boolean(error) || undefined}
        placeholder={placeholder} disabled={saving} onChange={event => { setDraft(event.target.value); setError(''); }} onKeyDown={keys} onBlur={() => { if (!error) void commit(false); }} />
    </Tag>
    <span className="editable-hint" role="status" aria-live="polite">{saving ? 'Saving…' : error ? <span className="field-error">{error}</span> : 'Enter to save · Esc to cancel'}</span>
  </span>;
  const text = value || <span className="editable-placeholder">{placeholder}</span>;
  // Clicking the text edits it: a button lies over the text, so the heading keeps its plain name for assistive tech.
  return <span className={`editable ${className ?? ''}`} data-editable={!disabled || undefined}>
    <Tag className="editable-text" dir="auto"><span className="editable-value">{text}</span>{stop && value && <span className="brand-stop" aria-hidden="true">.</span>}
      {disabled ? disabledReason && <span className="editable-locked" title={disabledReason}><Icon name="lock" /><span className="sr-only">{disabledReason}</span></span>
        : <span className="editable-pen" aria-hidden="true"><Icon name="edit" /></span>}</Tag>
    {!disabled && <button ref={trigger} type="button" className="editable-trigger" onClick={start} aria-label={`Edit ${label.toLowerCase()}`} />}
  </span>;
}
