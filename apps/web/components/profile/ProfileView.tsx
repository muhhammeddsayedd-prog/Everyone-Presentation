'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { api, ApiError, errorMessage, mutation, type Actor } from '../api';
import { ErrorNotice, Loading } from '../Feedback';
import { Icon, type IconName } from '../Icon';
import { RevealItem, RevealList } from '../motion/Reveal';
import { glide, seconds, ease } from '../motion/presets';
import { useToast } from '../ui/Toast';
import { StudioDateTime } from '../StudioTimeZone';
import { ThemeChoice } from '../theme/ThemeChoice';

/* Profile (owner request 2026-12-06): the signed-in person's own details. Before the first save it is filled from the
   Google sign-in (name, email, picture); everything stays editable and the photo can be changed or removed. The same
   operations exist in the API and MCP (get_my_profile, update_my_profile, set_my_profile_photo).
   Motion stays subtle and inside components/motion/README.md: cards rise in, the photo crossfades, the save bar glides up
   only while there are unsaved changes. */

export type UserProfile = {
  display_name: string | null; full_name: string | null; job_title: string | null; department: string | null; phone: string | null; location: string | null; bio: string | null;
  email: string | null; provider: string | null; last_sign_in_at: string | null; google_picture_url: string | null; has_photo: boolean; photo_updated_at: string | null;
  is_prefilled: boolean; row_version: number; updated_at: string | null;
};
const FIELDS = ['display_name', 'full_name', 'job_title', 'department', 'phone', 'location', 'bio'] as const;
type Field = typeof FIELDS[number];
type Draft = Record<Field, string>;
const LIMITS: Record<Field, number> = { display_name: 80, full_name: 120, job_title: 80, department: 80, phone: 40, location: 80, bio: 600 };
const MAX_UPLOAD = 2 * 1024 * 1024;
const toDraft = (profile: UserProfile): Draft => Object.fromEntries(FIELDS.map(field => [field, profile[field] ?? ''])) as Draft;
export const profilePhotoUrl = (profile: Pick<UserProfile, 'has_photo' | 'photo_updated_at' | 'google_picture_url'>) =>
  profile.has_photo ? `/api/v1/me/profile/photo?v=${encodeURIComponent(profile.photo_updated_at ?? '')}` : profile.google_picture_url ? '/api/v1/me/profile/photo?v=google' : null;
const initials = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';

function readAsBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/u, ''));
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(file);
  });
}

const noop = () => {};
export function ProfileView({ actor, onDirtyChange = noop, onSaved = noop }: { actor: Actor; onDirtyChange?: (dirty: boolean) => void; onSaved?: () => void }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);
  const [refresh, setRefresh] = useState(0);
  const toast = useToast();
  useEffect(() => {
    let current = true;
    api<UserProfile>('/api/v1/me/profile').then(result => { if (current) { setProfile(result.data); setDraft(toDraft(result.data)); setError(''); setStale(false); setSaveError(''); } })
      .catch(reason => { if (current) setError(errorMessage(reason)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [refresh]);
  const saved = useMemo(() => profile ? toDraft(profile) : null, [profile]);
  const changed = useMemo(() => draft && saved ? FIELDS.filter(field => draft[field].trim() !== saved[field]) : [], [draft, saved]);
  const dirty = changed.length > 0;
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const failed = useCallback((reason: unknown) => {
    if (reason instanceof ApiError && reason.code === 'STALE_RESOURCE_VERSION') { setStale(true); setSaveError(''); return; }
    setSaveError(errorMessage(reason));
  }, []);
  async function save(event?: React.FormEvent) {
    event?.preventDefault();
    if (!profile || !draft || !dirty || saving) return;
    setSaving(true); setSaveError('');
    try {
      const patch: Record<string, unknown> = { row_version: profile.row_version };
      for (const field of changed) patch[field] = draft[field].trim() || null;
      const result = await api<UserProfile>('/api/v1/me/profile', mutation('PATCH', patch));
      setProfile(result.data); setDraft(toDraft(result.data)); setJustSaved(true); window.clearTimeout(savedTimer.current); savedTimer.current = window.setTimeout(() => setJustSaved(false), 2200); onSaved();
    } catch (reason) { failed(reason); }
    finally { setSaving(false); }
  }
  function discard() { if (saved) setDraft(saved); setSaveError(''); }
  async function upload(file: File) {
    if (!profile || photoBusy) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast({ message: 'Choose a PNG, JPEG or WebP image.', tone: 'error' }); return; }
    if (file.size > MAX_UPLOAD) { toast({ message: 'Choose an image up to 2 MB.', tone: 'error' }); return; }
    setPhotoBusy(true); setSaveError('');
    try {
      const result = await api<UserProfile>('/api/v1/me/profile/photo', mutation('PUT', { row_version: profile.row_version, image_base64: await readAsBase64(file) }));
      // Unsaved field edits stay in the draft; only the stored record (and its revision) moves on.
      setProfile(result.data); setDraft(value => value ?? toDraft(result.data)); onSaved(); toast({ message: 'Profile photo updated.' });
    } catch (reason) { failed(reason); }
    finally { setPhotoBusy(false); }
  }
  async function removePhoto() {
    if (!profile || photoBusy) return;
    setPhotoBusy(true); setSaveError('');
    try {
      const result = await api<UserProfile>('/api/v1/me/profile', mutation('PATCH', { row_version: profile.row_version, remove_photo: true }));
      setProfile(result.data); onSaved(); toast({ message: profile.google_picture_url ? 'Photo removed. Your Google picture shows instead.' : 'Photo removed.' });
    } catch (reason) { failed(reason); }
    finally { setPhotoBusy(false); }
  }

  if (loading && !profile) return <Loading label="Opening your profile…" />;
  if (error || !profile || !draft) return <div className="profile-page"><header className="page-heading"><div><h1>Profile</h1></div></header><ErrorNotice message={error || 'Your profile is not available yet.'} retry={() => setRefresh(value => value + 1)} /></div>;
  const shownName = draft.display_name.trim() || profile.display_name || profile.email || actor.name;
  const set = (field: Field) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(value => value ? { ...value, [field]: event.target.value } : value);
  const guest = actor.kind === 'external';
  return <form className="profile-page" onSubmit={save} noValidate>
    <header className="page-heading"><div><h1>Profile</h1><p>How you appear to your team across the Studio. Only you can change it.</p></div></header>
    <RevealList as="div" className="profile-cards">
      <RevealItem as="div"><section className="profile-hero" aria-label="Your photo and name">
        <PhotoPicker name={shownName} url={profilePhotoUrl(profile)} busy={photoBusy} hasOwnPhoto={profile.has_photo} onPick={upload} onRemove={removePhoto} />
        <div className="profile-hero-who">
          <h2 dir="auto">{shownName}</h2>
          {profile.email && <p dir="auto">{profile.email}</p>}
          <ul className="profile-tags" aria-label="Account">
            {profile.provider === 'google' && <li><Icon name="check" />Signed in with Google</li>}
            <li>{guest ? 'Guest' : 'Everyone team'}</li>
          </ul>
        </div>
      </section></RevealItem>
      {profile.is_prefilled && <RevealItem as="div"><p className="profile-note"><Icon name="sparkle" /><span>Filled from your Google account. Edit anything and save.</span></p></RevealItem>}
      <RevealItem as="div"><ProfileCard icon="user" title="About you" body="Your name as the team sees it, and what you do.">
        <div className="form-grid">
          <TextField id="display_name" label="Display name" hint="Shown in the top bar, on comments and in member lists." value={draft.display_name} max={LIMITS.display_name} onChange={set('display_name')} autoComplete="nickname" />
          <TextField id="full_name" label="Full name" value={draft.full_name} max={LIMITS.full_name} onChange={set('full_name')} autoComplete="name" />
          <TextField id="job_title" label="Job title" placeholder="Casting producer" value={draft.job_title} max={LIMITS.job_title} onChange={set('job_title')} autoComplete="organization-title" />
          <TextField id="department" label="Department" placeholder="Casting" value={draft.department} max={LIMITS.department} onChange={set('department')} />
        </div>
      </ProfileCard></RevealItem>
      <RevealItem as="div"><ProfileCard icon="comment" title="Contact" body="How the team can reach you.">
        <div className="form-grid">
          <div className="field profile-readonly"><span className="profile-readonly-label" id="profile-email-label">Email</span>
            <p aria-labelledby="profile-email-label"><Icon name="lock" /><span dir="auto">{profile.email ?? 'Not provided'}</span></p><span className="field-hint">From your sign-in account.</span></div>
          <TextField id="phone" label="Phone" type="tel" placeholder="+20 100 000 0000" value={draft.phone} max={LIMITS.phone} onChange={set('phone')} autoComplete="tel" />
          <TextField id="location" label="Location" placeholder="Cairo" value={draft.location} max={LIMITS.location} onChange={set('location')} autoComplete="address-level2" />
        </div>
      </ProfileCard></RevealItem>
      <RevealItem as="div"><ProfileCard icon="edit" title="Bio" body="A line or two about you.">
        <TextField id="bio" label="Bio" multiline value={draft.bio} max={LIMITS.bio} onChange={set('bio')} />
      </ProfileCard></RevealItem>
      <RevealItem as="div"><ProfileCard icon="sun" title="Appearance" body="Dark or light. Saved for you on every device; the sun and moon in the top bar switch it too.">
        <ThemeChoice />
      </ProfileCard></RevealItem>
      <RevealItem as="div"><ProfileCard icon="lock" title="Sign-in"body="Your account is managed by your sign-in provider.">
        <dl className="profile-facts">
          <div><dt>Provider</dt><dd>{profile.provider === 'google' ? 'Google' : profile.provider ?? 'Not provided'}</dd></div>
          <div><dt>Last sign-in</dt><dd><When at={profile.last_sign_in_at} /></dd></div>
          <div><dt>Profile saved</dt><dd><When at={profile.updated_at} empty="Not yet" /></dd></div>
        </dl>
      </ProfileCard></RevealItem>
    </RevealList>
    <SaveBar dirty={dirty} saving={saving} count={changed.length} error={saveError} stale={stale} justSaved={justSaved} onDiscard={discard} onReload={() => setRefresh(value => value + 1)} />
  </form>;
}

function When({ at, empty = 'Not provided' }: { at: string | null; empty?: string }) {
  return at ? <StudioDateTime value={at} /> : <>{empty}</>;
}

function ProfileCard({ icon, title, body, children }: { icon: IconName; title: string; body: string; children: React.ReactNode }) {
  const id = useId();
  return <section className="editor-section profile-section" aria-labelledby={id}>
    <div className="section-heading"><span className="section-icon" aria-hidden="true"><Icon name={icon} /></span><div><h2 id={id}>{title}</h2><p>{body}</p></div></div>
    {children}
  </section>;
}

function TextField({ id, label, value, onChange, max, hint, placeholder, type = 'text', multiline, autoComplete }: { id: string; label: string; value: string; max: number; hint?: string; placeholder?: string; type?: string; multiline?: boolean; autoComplete?: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void }) {
  const inputId = `profile-${id}`; const hintId = `${inputId}-hint`;
  const length = [...value].length; const over = length > max;
  const near = length > max * 0.8;
  return <div className={`field${multiline ? ' field-wide' : ''}`} data-invalid={over || undefined}>
    <label htmlFor={inputId}>{label}</label>
    {multiline ? <textarea id={inputId} name={id} rows={4} value={value} onChange={onChange} aria-describedby={hintId} aria-invalid={over || undefined} dir="auto" />
      : <input id={inputId} name={id} type={type} value={value} onChange={onChange} placeholder={placeholder} aria-describedby={hint || near ? hintId : undefined} aria-invalid={over || undefined} autoComplete={autoComplete} dir="auto" />}
    {(hint || near || multiline) && <span id={hintId} className="field-hint profile-hint">{hint && <span>{hint}</span>}{(near || multiline) && <span className="profile-count" data-over={over || undefined}>{length}/{max}</span>}</span>}
  </div>;
}

/** The large round photo. Hovering shows "Change photo"; a picked or dropped image uploads at once and crossfades in. */
function PhotoPicker({ name, url, busy, hasOwnPhoto, onPick, onRemove }: { name: string; url: string | null; busy: boolean; hasOwnPhoto: boolean; onPick: (file: File) => void; onRemove: () => void }) {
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

/** Appears only while there are unsaved changes; glides up from the bottom edge. */
function SaveBar({ dirty, saving, count, error, stale, justSaved, onDiscard, onReload }: { dirty: boolean; saving: boolean; count: number; error: string; stale: boolean; justSaved: boolean;
  onDiscard: () => void; onReload: () => void }) {
  const reduce = useReducedMotion();
  const show = dirty || stale || justSaved;
  return <AnimatePresence>
    {show && <motion.div className="profile-savebar" role="region" aria-label="Unsaved profile changes" data-state={stale ? 'stale' : dirty ? 'dirty' : 'saved'}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }} transition={glide}>
      {stale ? <><Icon name="alert" /><p>Your profile changed in another tab. Reload it, then make your changes again.</p><button type="button" className="button button-small" onClick={onReload}>Reload profile</button></>
        : dirty ? <><span className="profile-savebar-dot" aria-hidden="true" /><p>{error || `${count} unsaved ${count === 1 ? 'change' : 'changes'}`}</p>
          <button type="button" className="button button-small button-quiet" onClick={onDiscard} disabled={saving}>Discard</button>
          <button type="submit" className="button button-small button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></>
        : <><motion.span className="profile-savebar-check" initial={reduce ? false : { scale: .6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={glide}><Icon name="check" /></motion.span><p role="status">Profile saved</p></>}
    </motion.div>}
  </AnimatePresence>;
}
