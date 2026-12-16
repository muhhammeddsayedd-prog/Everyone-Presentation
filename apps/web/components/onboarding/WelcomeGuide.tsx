'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { m as motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Icon, type IconName } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { ease, seconds } from '../motion/presets';
import { ClaudeMark } from '../claude/ClaudeMark';
import { ConnectClaudeGuide } from '../claude/ConnectClaudeGuide';
import { useClaudeConnection } from '../claude/useClaudeConnection';
import { profilePhotoUrl, type UserProfile } from '../profile/ProfileView';
import { MAX_UPLOAD, PhotoPicker, readAsBase64, TextField } from '../profile/fields';
import { useToast } from '../ui/Toast';
import { useOnboarding } from './useOnboarding';
import { rememberProfile, useWelcomeFacts } from './useWelcomeFacts';
import { CLAUDE_LATER_TIP, profileComplete, REQUIRED_PROFILE_FIELDS, welcomePlan, type ConnectionFacts, type WelcomeStep } from './welcome-plan';

/* The welcome guide (owner 2026-12-16): setup first, then the tour.
   1. You: confirm the profile (filled from Google; display name, full name, job title and department are required).
      There is no Skip here and Escape does not close it until the profile is saved.
   2. Connect Claude (staff): the connector steps with a status that ticks itself (m81), or Later.
   3. The short tour of the app (four slides), skippable.
   Later visits open it only for what is missing (welcome-plan.ts); Help → Welcome guide replays everything. */

const FLOW: { icon: IconName; label: string; text: string }[] = [
  { icon: 'projects', label: 'Project', text: 'Open a central project' },
  { icon: 'file', label: 'Brief', text: 'Specs become roles and slots' },
  { icon: 'people', label: 'Cast', text: 'Upload or pick people' },
  { icon: 'slides', label: 'Presentation', text: 'Generate a saved version' },
  { icon: 'share', label: 'Share', text: 'Send a guest review link' },
];

function StepWelcome({ name }: { name: string }) {
  return <div className="wg-visual wg-visual-welcome" aria-hidden="true">
    <div className="wg-cover"><img src="/brand/everyone-wordmark-black.png" alt="" /><strong>{name}&rsquo;s first presentation.</strong><span>Casting · Shortlist</span></div>
    <div className="wg-cover wg-cover-back" /><div className="wg-cover wg-cover-back wg-cover-back-2" />
  </div>;
}

function StepFlow() {
  return <ol className="wg-flow">{FLOW.map((item, index) => <li key={item.label} style={{ '--i': index } as CSSProperties}>
    <span className="wg-flow-icon" aria-hidden="true"><Icon name={item.icon} /></span><strong>{item.label}</strong><span>{item.text}</span>
  </li>)}</ol>;
}

function StepLanes() {
  return <div className="wg-lanes" aria-hidden="true">
    <div className="wg-lane wg-lane-shortlist"><span>Selection</span>
      <div className="wg-lane wg-lane-selection"><span>Shortlist</span>
        <div className="wg-lane wg-lane-final"><span>Final</span></div>
      </div>
    </div>
  </div>;
}

function StepClaude() {
  return <div className="wg-visual wg-visual-claude" aria-hidden="true">
    <span className="wg-node">You</span><span className="wg-wire" /><span className="wg-node wg-node-studio">Studio</span><span className="wg-wire" />
    <span className="wg-node wg-node-claude"><ClaudeMark size={30} /><span>Claude</span></span>
  </div>;
}

type Field = 'display_name' | 'full_name' | 'job_title' | 'department' | 'phone' | 'location' | 'bio';
type Draft = Record<Field, string>;
const LIMITS: Record<Field, number> = { display_name: 80, full_name: 120, job_title: 80, department: 80, phone: 40, location: 80, bio: 600 };
const OPTIONAL = ['phone', 'location', 'bio'] as const;
const toDraft = (profile: UserProfile): Draft => ({ display_name: profile.display_name ?? '', full_name: profile.full_name ?? '', job_title: profile.job_title ?? '',
  department: profile.department ?? '', phone: profile.phone ?? '', location: profile.location ?? '', bio: profile.bio ?? '' });

/** Step 1: confirm who you are. Saving is what moves the guide on. */
function YouStep({ profile, draft, onChange, onPhoto, photoBusy, error, guest }: { profile: UserProfile; draft: Draft; onChange: (field: Field, value: string) => void;
  onPhoto: (file: File) => void; photoBusy: boolean; error: string; guest: boolean }) {
  const set = (field: Field) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(field, event.target.value);
  const shown = draft.display_name.trim() || profile.email || 'You';
  const optionalFilled = OPTIONAL.some(field => draft[field].trim());
  return <div className="wg-you">
    <div className="wg-you-who">
      <PhotoPicker name={shown} url={profilePhotoUrl(profile)} busy={photoBusy} hasOwnPhoto={false} onPick={onPhoto} onRemove={() => undefined} />
      <div className="wg-you-id"><strong dir="auto">{shown}</strong>
        <p className="wg-you-email"><Icon name="lock" /><span dir="auto">{profile.email ?? 'Not provided'}</span></p>
        {profile.is_prefilled && <p className="wg-you-note"><Icon name="sparkle" />Filled from your Google account. Check it and add what is missing.</p>}</div>
    </div>
    <div className="form-grid">
      <TextField idPrefix="wg" id="display_name" label="Display name" required hint="Shown in the top bar, on comments and in member lists." value={draft.display_name} max={LIMITS.display_name} onChange={set('display_name')} autoComplete="nickname" />
      <TextField idPrefix="wg" id="full_name" label="Full name" required value={draft.full_name} max={LIMITS.full_name} onChange={set('full_name')} autoComplete="name" />
      <TextField idPrefix="wg" id="job_title" label="Job title" required placeholder={guest ? 'Brand manager' : 'Casting producer'} value={draft.job_title} max={LIMITS.job_title} onChange={set('job_title')} autoComplete="organization-title" />
      <TextField idPrefix="wg" id="department" label="Department" required placeholder={guest ? 'Marketing' : 'Casting'} value={draft.department} max={LIMITS.department} onChange={set('department')} />
    </div>
    <details className="wg-you-more" open={optionalFilled || undefined}>
      <summary>More about you <span>(optional)</span></summary>
      <div className="form-grid">
        <TextField idPrefix="wg" id="phone" label="Phone" type="tel" placeholder="+20 100 000 0000" value={draft.phone} max={LIMITS.phone} onChange={set('phone')} autoComplete="tel" />
        <TextField idPrefix="wg" id="location" label="Location" placeholder="Cairo" value={draft.location} max={LIMITS.location} onChange={set('location')} autoComplete="address-level2" />
        <TextField idPrefix="wg" id="bio" label="Bio" multiline value={draft.bio} max={LIMITS.bio} onChange={set('bio')} />
      </div>
    </details>
    {error && <p className="wg-error" role="alert"><Icon name="alert" />{error}</p>}
  </div>;
}

type StepView = { kicker: string; title: string; body: ReactNode; visual: ReactNode; setup?: boolean };

export function WelcomeGuide({ name, guest, replay, onClose }: { name: string; guest: boolean; replay: boolean; onClose: (tourIncluded: boolean) => void }) {
  const { value: onboarding } = useOnboarding();
  const facts = useWelcomeFacts({ guest });
  const ref = useRef<HTMLDivElement>(null);
  const failed = facts.profile.status === 'unavailable';
  const ready = facts.profile.status !== 'loading' && facts.connection !== 'loading';
  useFocusTrap(ref, undefined, undefined, !ready);
  if (!ready) {
    return createPortal(<div className="wg-layer"><div ref={ref} className="wg-dialog wg-dialog-setup" role="dialog" aria-modal="true" aria-label="Welcome" tabIndex={-1}>
      <div className="wg-setup-loading" role="status"><ClaudeMark size={18} className="wg-loading-mark" tone="current" /><span>Getting your welcome ready…</span></div>
    </div></div>, document.body);
  }
  // The steps are fixed when the guide opens, so a step does not vanish under the person (Claude connecting mid-step).
  // A profile the Studio cannot read leaves out the You step rather than blocking the guide.
  const profileFacts = failed || !facts.profile.value ? 'unavailable' as const : facts.profile.value;
  const plan = welcomePlan({ welcomeCompleted: Boolean(onboarding?.welcome_completed_at), profile: profileFacts, guest, connection: facts.connection,
    dismissedTips: onboarding?.dismissed_tips ?? [], replay });
  // Opened by hand with nothing missing: show everything rather than an empty guide.
  const steps = plan.steps.length ? plan.steps : welcomePlan({ welcomeCompleted: true, profile: profileFacts, guest, connection: 'unknown', dismissedTips: [], replay: true }).steps;
  return <WelcomeRun name={name} guest={guest} initialSteps={steps} initialProfile={facts.profile.value} connection={facts.connection} onClose={onClose} />;
}

function WelcomeRun({ name, guest, initialSteps, initialProfile, connection, onClose }: { name: string; guest: boolean; initialSteps: WelcomeStep[]; initialProfile: UserProfile | null;
  connection: ConnectionFacts; onClose: (tourIncluded: boolean) => void }) {
  const { update, openPrompts } = useOnboarding();
  const { connected } = useClaudeConnection({ enabled: !guest });
  const toast = useToast();
  const [steps] = useState(initialSteps);
  // Present whenever the You step is (welcome-plan.ts leaves it out when the profile could not be read).
  const [profile, setProfile] = useState<UserProfile | null>(initialProfile);
  const [draft, setDraft] = useState<Draft | null>(() => initialProfile ? toDraft(initialProfile) : null);
  const [saving, setSaving] = useState(false); const [photoBusy, setPhotoBusy] = useState(false); const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const [index, setIndex] = useState(0);
  const [reached, setReached] = useState(0);
  const [direction, setDirection] = useState(1);
  const ref = useRef<HTMLDivElement>(null); const primary = useRef<HTMLButtonElement>(null);
  const titleId = useId(); const bodyId = useId();
  const reduced = useReducedMotion() === true;
  const tourIncluded = steps.includes('welcome');
  // Until the profile is confirmed the guide stays: no close button, and Escape does nothing.
  const canLeave = !steps.includes('you') || saved || profileComplete(profile);
  const finish = () => onClose(tourIncluded);
  useFocusTrap(ref, () => { if (canLeave) finish(); }, primary);
  useEffect(() => { primary.current?.focus(); }, [index, steps]);

  async function saveProfile(): Promise<boolean> {
    if (!profile || !draft) return false;
    const missing = REQUIRED_PROFILE_FIELDS.filter(field => !draft[field].trim());
    if (missing.length) { setError('Fill in your display name, full name, job title and department.'); return false; }
    if ((Object.keys(LIMITS) as Field[]).some(field => [...draft[field].trim()].length > LIMITS[field])) { setError('One of the fields is too long.'); return false; }
    setSaving(true); setError('');
    try {
      const patch: Record<string, unknown> = { row_version: profile.row_version };
      // The required fields are always sent, so a profile that was only filled from Google is confirmed by this save.
      for (const field of REQUIRED_PROFILE_FIELDS) patch[field] = draft[field].trim();
      for (const field of OPTIONAL) if (draft[field].trim() !== (profile[field] ?? '')) patch[field] = draft[field].trim() || null;
      const result = (await api<UserProfile>('/api/v1/me/profile', mutation('PATCH', patch))).data;
      setProfile(result); setDraft(toDraft(result)); rememberProfile(result); setSaved(true);
      return true;
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'STALE_RESOURCE_VERSION') {
        // Saved in another tab: take the newer revision, keep what was typed, and ask for one more press.
        try { const fresh = (await api<UserProfile>('/api/v1/me/profile')).data; setProfile(fresh); rememberProfile(fresh); } catch { /* the message below still applies */ }
        setError('Your profile changed in another tab. Check the fields and save again.');
      } else setError(errorMessage(reason));
      return false;
    } finally { setSaving(false); }
  }
  async function uploadPhoto(file: File) {
    if (!profile || photoBusy) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast({ message: 'Choose a PNG, JPEG or WebP image.', tone: 'error' }); return; }
    if (file.size > MAX_UPLOAD) { toast({ message: 'Choose an image up to 2 MB.', tone: 'error' }); return; }
    setPhotoBusy(true); setError('');
    try {
      const result = (await api<UserProfile>('/api/v1/me/profile/photo', mutation('PUT', { row_version: profile.row_version, image_base64: await readAsBase64(file) }))).data;
      setProfile(result); rememberProfile(result); toast({ message: 'Profile photo updated.' });
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setPhotoBusy(false); }
  }

  const go = (next: number) => { setDirection(next > index ? 1 : -1); setIndex(next); setReached(value => Math.max(value, next)); };
  const views: Record<WelcomeStep, StepView> = {
    you: { setup: true, kicker: `Welcome, ${name}`, title: 'First, confirm who you are',
      body: 'This is how your team sees you across the Studio. Only you can change it, here or later on your Profile.',
      visual: profile && draft ? <YouStep profile={profile} draft={draft} onChange={(field, value) => setDraft(current => current ? { ...current, [field]: value } : current)}
        onPhoto={uploadPhoto} photoBusy={photoBusy} error={error} guest={guest} /> : null },
    claude: { setup: true, kicker: 'Connect Claude', title: 'Next, connect your Claude',
      body: 'Claude can then open your projects and build presentations with you, acting as you with your permissions and never more.',
      visual: <ConnectClaudeGuide compact onPrompts={() => openPrompts()} /> },
    welcome: { kicker: 'Welcome', title: `Welcome to Presentation Studio, ${name}.`, body: 'Turn casting material into clear presentations your clients can review. Here is how it works, in under a minute.', visual: <StepWelcome name={name} /> },
    flow: { kicker: 'How it works', title: 'From a brief to a shared presentation', body: 'Every presentation follows the same five steps. Missing facts and open slots are fine: the Studio shows them as Not provided and Pending, never invented.', visual: <StepFlow /> },
    lanes: { kicker: 'One cast, three presentations', title: 'Selection, Shortlist and Final', body: 'Place people once. The Selection shows everyone placed. Star someone to add them to the Shortlist, and star them again to push them to Final, where each person is Main or Backup.', visual: <StepLanes /> },
    'claude-info': { kicker: 'Working with Claude', title: 'Claude can do it with you', body: 'Everything here is also available to Claude through the Studio connector, acting as you with your permissions and never more. Ready prompts are under ? › Claude prompts.', visual: <StepClaude /> },
  };
  const key = steps[index]; const step = views[key];
  const last = index === steps.length - 1;
  async function next() {
    if (key === 'you' && !(await saveProfile())) return;
    if (last) finish(); else go(index + 1);
  }
  function later() {
    void update({ dismiss_tips: [CLAUDE_LATER_TIP] });
    if (last) finish(); else go(index + 1);
  }
  // Not connected yet: Next waits for the status to turn green (or for "Later"); when the Studio cannot check, Next is open.
  const waitingForClaude = key === 'claude' && !connected && connection !== 'unknown';
  const primaryLabel = key === 'you' ? (saving ? 'Saving…' : last ? 'Save' : 'Save and continue') : last ? 'Start working' : 'Next';
  const dots = <div className="wg-dots" role="group" aria-label="Guide steps">{steps.map((item, n) => <button key={item} type="button" aria-label={`Step ${n + 1} of ${steps.length}: ${views[item].kicker}`}
    aria-current={n === index ? 'step' : undefined} disabled={n > reached} onClick={() => go(n)} />)}</div>;
  const actions = <div className="wg-actions">
    {key === 'claude' && !connected && <button type="button" className="button button-quiet" onClick={later}>Later</button>}
    {!step.setup && !last && <button type="button" className="button button-quiet" onClick={finish}>Skip tour</button>}
    {index > 0 && <button type="button" className="button button-quiet" onClick={() => go(index - 1)}>Back</button>}
    <button ref={primary} type="button" className="button button-primary" disabled={(key === 'you' && (saving || photoBusy)) || waitingForClaude}
      onClick={() => { void next(); }}>{primaryLabel}<Icon name="arrow" /></button>
  </div>;

  return createPortal(<div className="wg-layer">
    <motion.div ref={ref} className={`wg-dialog${step.setup ? ' wg-dialog-setup' : ''}`} data-step={key} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1}
      initial={reduced ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: seconds.slow, ease: ease.enter }}>
      {step.setup ? <>
        <header className="wg-setup-head">
          <p className="wg-kicker">{key === 'claude' && <ClaudeMark size={14} tone="current" />}<span>{step.kicker}</span><span className="wg-count">Step {index + 1} of {steps.length}</span></p>
          <h2 id={titleId} dir="auto">{step.title}</h2>
          <p id={bodyId}>{step.body}</p>
          {canLeave && <button type="button" className="icon-button wg-close" aria-label="Close the welcome guide" onClick={finish}><Icon name="close" /></button>}
        </header>
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div key={key} className="wg-setup-body" custom={direction}
            initial={reduced ? false : { opacity: 0, x: 24 * direction }} animate={{ opacity: 1, x: 0 }} exit={reduced ? undefined : { opacity: 0, x: -24 * direction }}
            transition={{ duration: seconds.base, ease: ease.standard }}>{step.visual}</motion.div>
        </AnimatePresence>
        <footer className="wg-foot wg-setup-foot">{dots}{actions}</footer>
      </> : <>
        <div className="wg-stage">
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div key={key} className="wg-stage-in" custom={direction}
              initial={reduced ? false : { opacity: 0, x: 24 * direction }} animate={{ opacity: 1, x: 0 }} exit={reduced ? undefined : { opacity: 0, x: -24 * direction }}
              transition={{ duration: seconds.base, ease: ease.standard }}>{step.visual}</motion.div>
          </AnimatePresence>
        </div>
        <div className="wg-copy">
          <p className="wg-kicker">{step.kicker}</p>
          <h2 id={titleId} dir="auto">{step.title}</h2>
          <p id={bodyId}>{step.body}</p>
          <div className="wg-foot">{dots}{actions}</div>
        </div>
      </>}
    </motion.div>
  </div>, document.body);
}
