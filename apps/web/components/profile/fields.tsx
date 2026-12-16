'use client';

import { useRef, useState } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { Icon } from '../Icon';
import { seconds, ease } from '../motion/presets';

/* The profile's field pieces, shared by the Profile page and the welcome guide's "You" step (c18). */

export const MAX_UPLOAD = 2 * 1024 * 1024;
export const initials = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';

export function readAsBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/u, ''));
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(file);
  });
}

export function TextField({ id, label, value, onChange, max, hint, placeholder, type = 'text', multiline, autoComplete, required, idPrefix = 'profile' }: { id: string; label: string; value: string; max: number; hint?: string; placeholder?: string; type?: string; multiline?: boolean; autoComplete?: string; required?: boolean; idPrefix?: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void }) {
  const inputId = `${idPrefix}-${id}`; const hintId = `${inputId}-hint`;
  const length = [...value].length; const over = length > max;
  const near = length > max * 0.8;
  return <div className={`field${multiline ? ' field-wide' : ''}`} data-invalid={over || undefined}>
    <label htmlFor={inputId}>{label}{required && <span className="field-required" aria-hidden="true"> *</span>}</label>
    {multiline ? <textarea id={inputId} name={id} rows={4} value={value} onChange={onChange} aria-describedby={hintId} aria-invalid={over || undefined} dir="auto" />
      : <input id={inputId} name={id} type={type} value={value} onChange={onChange} placeholder={placeholder} aria-describedby={hint || near ? hintId : undefined} aria-invalid={over || undefined} aria-required={required || undefined} autoComplete={autoComplete} dir="auto" />}
    {(hint || near || multiline) && <span id={hintId} className="field-hint profile-hint">{hint && <span>{hint}</span>}{(near || multiline) && <span className="profile-count" data-over={over || undefined}>{length}/{max}</span>}</span>}
  </div>;
}

/** The large round photo. Hovering shows "Change photo"; a picked or dropped image uploads at once and crossfades in. */
export function PhotoPicker({ name, url, busy, hasOwnPhoto, onPick, onRemove }: { name: string; url: string | null; busy: boolean; hasOwnPhoto: boolean; onPick: (file: File) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const reduce = useReducedMotion();
  const src = url && failed !== url ? url : null;
  function pick(files: FileList | null) { const file = files?.[0]; if (file) onPick(file); if (input.current) input.current.value = ''; }
  return <div className="profile-photo-wrap">
    <button type="button" className="profile-photo" data-over={over || undefined} aria-busy={busy || undefined} disabled={busy} onClick={() => input.current?.click()}
      onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={event => { event.preventDefault(); setOver(false); pick(event.dataTransfer.files); }}>
      <AnimatePresence initial={false}>
        {src ? <motion.img key={src} src={src} alt="" width={240} height={240} onError={() => setFailed(src)}
          initial={reduce ? false : { opacity: 0, scale: 1.04 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: seconds.slow, ease: ease.enter }} />
          : <motion.span key="initials" className="profile-photo-initials" aria-hidden="true" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{initials(name)}</motion.span>}
      </AnimatePresence>
      <span className="profile-photo-cover"><Icon name={busy ? 'refresh' : 'camera'} className={busy ? 'spin' : undefined} /><span>{busy ? 'Saving…' : src ? 'Change photo' : 'Add photo'}</span></span>
    </button>
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={event => pick(event.target.files)} />
    {hasOwnPhoto && <button type="button" className="text-button small profile-photo-remove" disabled={busy} onClick={onRemove}>Remove photo</button>}
  </div>;
}
