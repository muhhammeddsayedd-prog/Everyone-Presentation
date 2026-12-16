'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Candidate, CandidateFacts, LibraryCandidate, WorkspaceCandidateAdded } from '@eps/domain';
import { api, ApiError, errorMessage, mutation, type Actor } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { CandidateFactsEditor, emptyCandidateFacts, factLabels } from './CandidateFactsEditor';
import { liveFilterDelay, liveFilterValues } from '../lib/live-search';
import { SearchField, useLiveResults, useLiveSearch, useSettledValue } from './ui/useLiveSearch';
import { useConfirm } from './ui/Confirm';
import { Icon } from './Icon';
import { cardAge, cardCastingId, cardLines, TALENT_TYPE } from './candidate-card';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { glide, list as listVariants, listItem, seconds, settle } from './motion/presets';
import { PageFrame, PanelToggle } from './shell/PageFrame';
import { CandidatePortrait } from './CandidatePortrait';
import { useUnsavedChanges, useUnsavedEditor } from './ui/UnsavedChanges';
import { useFirstVisitTour } from './onboarding/useOnboarding';
import { useSheets, useSheetState } from './slide-editor/sheets/WorkspaceSheets';
import { sheetKey } from './slide-editor/sheets/sheet-store';
import { CardVideo } from './library/CardVideo';
import { ProfileToggle } from './library/ProfileToggle';
import { CastSizeMenu } from './library/CastSizeMenu';
import { ListRow } from './library/ListRow';
import { cachedRead } from '../lib/cast-search-cache';
import { CAST_SEARCH_DELAY_MS, CastSearchBadge, CastSearchTerm, castSearchCache, MatchedText, MatchReason, useCastSearchMatch } from './cast-search/CastSearch';
import { useGridColumns, useListDensity } from './library/useCastViewPrefs';
import { CastIntakeSheet } from './cast-intake/CastIntakeSheet';

type Props = { actor: Actor; onDirtyChange: (dirty: boolean) => void; workspaceId?: string; onAdded?: (candidate: WorkspaceCandidateAdded) => void;
  /** Membership changed in this session (added: row id, removed: null); wins over the loaded rows. */
  membershipOverrides?: Record<string, string | null>;
  /** Inside a project (owner 2026-12-02): a card click opens the person's profile in a side sheet. */
  onOpenProfile?: (candidateId: string) => void;
  /** Inside a project: the corner "−" removes the person from the project. Resolves true once removed. */
  onRemove?: (candidate: { id: string; name: string }, workspaceCandidateId: string) => Promise<boolean>;
  /** Changes when a person was created elsewhere (Add manually): the results reload, keeping filters and search. */
  refreshToken?: number;
  /** Mount point for additional facet filters (e.g. LibraryFacetFilters). Values set here are passed through as
   * search parameters unchanged; the search endpoint must accept them. */
  renderFacets?: (facets: { params: Record<string, string>; setParam: (key: string, value: string) => void; search: Record<string, string> }) => ReactNode };
type AddState = { status: 'adding' | 'added' | 'error'; already?: boolean; error?: string };
const filterFields = [{key:'age_or_range',label:'Age / range'},{key:'stated_gender',label:'Stated gender'}, {key:'height_measurements',label:'Height / measurements'},
  {key:'language',label:'Language'},{key:'accent',label:'Accent'},{key:'skill',label:'Skill / experience'},{key:'city',label:'City'}, {key:'previous_project_role',label:'Previous project / role'},{key:'classification',label:'Classification'}];
const TYPED_FILTERS = filterFields.map(field => field.key);

/** The Cast Library. On its own page (owner 2026-12-05) profiles open in side panels that can be collected in the
 * minimized panels at the bottom right. Those panels are the Studio's app-wide ones (owner 2026-12-06): they stay
 * open, or minimized, on every other page too. */
export function CastLibraryView(props: Props) {
  return <CastLibraryContent {...props} />;
}

function CastLibraryContent({ actor, onDirtyChange, workspaceId, onAdded, membershipOverrides = {}, onOpenProfile, onRemove, refreshToken = 0, renderFacets }: Props) {
  const [extraParams, setExtraParams] = useState<Record<string, string>>({});
  // c18: Bring in cast from the Library page checks a folder against the library; uploading needs a project.
  const [intakeOpen, setIntakeOpen] = useState(false);
  const setParam = useCallback((key: string, value: string) => setExtraParams(current => current[key] === value ? current : { ...current, [key]: value }), []);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const { confirmLeave } = useUnsavedChanges();
  // The standalone Cast Library (not the picker inside a workspace) introduces itself on the first visit.
  useFirstVisitTour('library', !workspaceId);
  const [adds, setAdds] = useState<Record<string, AddState>>({});
  // One stable Idempotency-Key per (project, person) until the add is confirmed: retries and repeat clicks converge.
  // The key is dropped once the add is confirmed or the membership is removed, so a later re-add is a new request.
  const addKeys = useRef(new Map<string, string>()); const inFlight = useRef(new Set<string>());
  const previousOverrides = useRef<Record<string, string | null>>({});
  useEffect(() => {
    const removed = Object.keys(membershipOverrides).filter(id => membershipOverrides[id] === null && previousOverrides.current[id] !== null);
    previousOverrides.current = { ...membershipOverrides };
    if (!removed.length) return;
    for (const id of removed) addKeys.current.delete(id);
    setAdds(current => removed.some(id => Object.hasOwn(current, id) && current[id].status !== 'adding')
      ? Object.fromEntries(Object.entries(current).filter(([id, state]) => !removed.includes(id) || state.status === 'adding')) : current);
  }, [membershipOverrides]);
  const [filters, setFilters] = useState<Record<string,string>>({include_unknown:'true'}); const [query,setQuery] = useState('');
  const [manualError,setManualError] = useState(''); const [busy,setBusy] = useState(false);
  const [layout,setLayout] = useState<'grid'|'list'>('grid'); const [creating,setCreating] = useState(false);
  const [facts,setFacts] = useState<CandidateFacts>(emptyCandidateFacts);
  const intent = useRef<{body:string; init:RequestInit}|null>(null);
  const canWrite = actor.capabilities?.includes('cast.write'); const canAdd = workspaceId && actor.capabilities?.includes('workspaces.write'); const embedded = Boolean(workspaceId);
  // m38: inside a project the Library lists people who fit at least one open role (by its requirements); the
  // producer can show everyone, and adding someone who fits no role asks first.
  const confirm = useConfirm(); const [fitOnly, setFitOnly] = useState(true);
  // Live search: the box searches ~120 ms after typing stops (package F: best matches first, Arabic or English, by sound
  // or near spelling), typed fact filters ~250 ms; clearing either, choosing a radio/toggle or removing a chip applies
  // at once. The previous results stay visible until the new ones arrive; recent first pages answer from a short cache.
  const { term } = useLiveSearch(query, CAST_SEARCH_DELAY_MS);
  const typedFilters = useSettledValue(filters, (next, settled) => liveFilterDelay(next, settled, TYPED_FILTERS));
  const settledFilters = useMemo(() => liveFilterValues(typedFilters, TYPED_FILTERS), [typedFilters]);
  const filterQuery = new URLSearchParams(Object.entries({...extraParams,...settledFilters,q:term,...(workspaceId ? { workspace_id: workspaceId, fits_any_role: 'true', ...(fitOnly ? {} : { show_all: 'true' }) } : {})}).filter(([,value]) => value !== '')).toString();
  const search = useLiveResults<LibraryCandidate>(filterQuery, (cursor, signal) => {
    const url = `/api/v1/candidates?${filterQuery}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    return cursor ? api<LibraryCandidate[]>(url, { signal }) : cachedRead(castSearchCache, url, () => api<LibraryCandidate[]>(url, { signal })) as ReturnType<typeof api<LibraryCandidate[]>>;
  });
  const { items, next, loading, initial } = search; const reloadResults = search.reload;
  const reload = useCallback(() => { castSearchCache.clear(); reloadResults(); }, [reloadResults]);
  const error = manualError || search.error;
  const reloadRef = useRef(reload); useEffect(() => { reloadRef.current = reload; });
  useEffect(() => { if (refreshToken) reloadRef.current(); }, [refreshToken]);
  const facetSearch = useMemo(() => ({ ...settledFilters, q: term }), [settledFilters, term]);
  const manualDirty = creating && JSON.stringify(facts) !== JSON.stringify(emptyCandidateFacts());
  useEffect(() => { onDirtyChange(manualDirty || busy); return () => onDirtyChange(false); },[manualDirty,busy,onDirtyChange]);
  /** Adds one person; other cards stay usable. An existing membership comes back as already_member, never an error. */
  async function add(candidate: { id: string; facts?: { name: string | null }; fitting_role_ids?: string[] }, afterwards?: () => void, confirmed = false) {
    if (!workspaceId || inFlight.current.has(candidate.id)) return;
    const name = candidate.facts?.name ?? 'This person';
    let override = confirmed;
    if (!override && candidate.fitting_role_ids && candidate.fitting_role_ids.length === 0) {
      if (!await confirm({ title: `${name} fits no open role`, description: 'Their profile does not match the requirements of any role in this project, or does not give the facts the roles filter on. Add them anyway?', confirmLabel: 'Add anyway', cancelLabel: 'Cancel' })) return;
      override = true;
    }
    inFlight.current.add(candidate.id);
    if (override) addKeys.current.delete(candidate.id);
    const key = addKeys.current.get(candidate.id) ?? crypto.randomUUID(); addKeys.current.set(candidate.id, key);
    setAdds(current => ({ ...current, [candidate.id]: { status: 'adding' } }));
    try {
      const result = await api<WorkspaceCandidateAdded>(`/api/v1/workspaces/${workspaceId}/candidates`, { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ candidate_id: candidate.id, ...(override ? { override_requirements: true } : {}) }) });
      addKeys.current.delete(candidate.id);
      setAdds(current => ({ ...current, [candidate.id]: { status: 'added', already: result.data.already_member } }));
      castSearchCache.clear(); onAdded?.(result.data); afterwards?.();
    } catch (reason) {
      // An earlier add with this key was later removed from the project: refresh membership and allow a fresh add.
      if (reason instanceof ApiError && reason.status === 409 && reason.code === 'ROLE_REQUIREMENTS_NOT_MET' && !override) {
        // The requirements changed since the list loaded: ask, then add with the producer's confirmation.
        addKeys.current.delete(candidate.id); inFlight.current.delete(candidate.id);
        setAdds(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== candidate.id)));
        if (await confirm({ title: `${name} fits no open role`, description: `${reason.message} Add them anyway?`, confirmLabel: 'Add anyway', cancelLabel: 'Cancel' })) await add(candidate, afterwards, true);
        return;
      }
      if (reason instanceof ApiError && reason.status === 409 && reason.code === 'MEMBERSHIP_REMOVED') {
        addKeys.current.delete(candidate.id); reload();
        setAdds(current => ({ ...current, [candidate.id]: { status: 'error', error: 'This person was removed from the project after an earlier add. Add them again to rejoin.' } }));
      } else setAdds(current => ({ ...current, [candidate.id]: { status: 'error', error: errorMessage(reason) } }));
    }
    finally { inFlight.current.delete(candidate.id); }
  }
  /** Resolves only after the person is saved; on failure the entry stays open with its input. */
  async function persistManual() {
    setBusy(true); setManualError('');
    const body=JSON.stringify({facts}); if(intent.current?.body!==body) intent.current={body,init:mutation('POST',{facts})};
    try { const result=await api<Candidate>('/api/v1/candidates',intent.current.init); intent.current=null;
      setCreating(false); setFacts(emptyCandidateFacts()); reload(); if(workspaceId) void add(result.data); }
    catch(reason){setManualError(errorMessage(reason)); throw reason;}finally{setBusy(false);}
  }
  function create(event: React.FormEvent) { event.preventDefault(); void persistManual().catch(() => undefined); }
  function discardManual() { setCreating(false); setFacts(emptyCandidateFacts()); intent.current = null; }
  useUnsavedEditor('library-manual', { scope: 'editor:library:manual', label: 'the manual candidate entry', dirty: manualDirty, save: persistManual, discard: discardManual });
  /** The corner "−": the project view removes the membership (and asks first when the person is on a slide). */
  async function remove(candidate: { id: string; name: string }, member: string) {
    if (!onRemove || removing.has(candidate.id)) return;
    setRemoving(current => new Set(current).add(candidate.id));
    try { if (await onRemove(candidate, member)) setAdds(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== candidate.id))); }
    finally { setRemoving(current => { const next = new Set(current); next.delete(candidate.id); return next; }); }
  }
  function cancelManual() { void confirmLeave({ scope: 'editor:library:manual' }).then(proceed => { if (proceed) discardManual(); }); }
  const applied = filterFields.filter(field => filters[field.key]);
  const activeCount = applied.length + (filters.review_status ? 1 : 0);
  function setFilter(key: string, value: string) { setFilters(current => ({ ...current, [key]: value })); }
  // Filters start closed. The page uses its filter panel; inside a workspace the facets open in place.
  const [facetsOpen, setFacetsOpen] = useState(false); const facetsId = useId(); const layoutPill = useId();
  // List view on the Library page: the row under the pointer or focus opens in the dark detail card (no new controls).
  const reduce = useReducedMotion(); const [openId, setOpenId] = useState<string | null>(null);
  // Card size and row height (owner 2026-12-05), kept in this browser. Large and Showcase rows already show every
  // fact, so the dark detail card beside the list is only there for the shorter rows.
  const [columns, setColumns] = useGridColumns(); const [density, setDensity] = useListDensity();
  const pageList = !workspaceId && layout === 'list';
  const masterDetail = pageList && density <= 3;
  const openCandidate = masterDetail ? items.find(item => item.id === openId) ?? items[0] : undefined;
  const filterToggle = workspaceId ? <button type="button" className="icon-button filter-toggle" aria-label={activeCount ? `Filters · ${activeCount} applied` : 'Filters'} aria-expanded={facetsOpen} aria-controls={facetsId} data-tip={facetsOpen ? 'Hide filters' : 'Show filters'} data-tip-side="end" onClick={() => setFacetsOpen(value => !value)}><Icon name="filter" />{activeCount > 0 && <span className="filter-toggle-count" aria-hidden="true">{activeCount}</span>}</button> : <PanelToggle />;
  // Inside a project the panel's own header carries the actions (owner 2026-12-02); only the Library page has a heading.
  const heading = <header className="page-heading"><div><Link className="page-eyebrow-link" href="/library"><Icon name="chevron-left" />Library</Link><h1>Cast Library</h1><p>Reusable supplied facts and original introductions across all projects. Missing facts stay “Not provided.”</p></div>
    {actor.kind !== 'external' && <div className="page-heading-actions"><button type="button" className="button" aria-haspopup="dialog" aria-expanded={intakeOpen} onClick={() => setIntakeOpen(true)}><Icon name="user-plus" />Bring in cast</button></div>}
    {intakeOpen && <CastIntakeSheet actor={actor} workspaceId={null} onClose={() => setIntakeOpen(false)} onFinished={reload} />}</header>;
  // Toolbar (owner 2026-12-05): the search fills the row; filters, Add manually (the plus alone) and Grid/List follow.
  const addManually = !embedded && canWrite && <button type="button" className="icon-button filter-toggle cast-add-manual" data-open={creating || undefined} aria-expanded={creating}
    aria-label={creating ? 'Close manual entry' : 'Add manually'} data-tip={creating ? 'Close manual entry' : 'Add manually'} data-tip-side="end" disabled={busy}
    onClick={() => creating ? cancelManual() : setCreating(true)}><Icon name="plus" /></button>;
  const manual = creating && <form className="panel manual-candidate" onSubmit={create}><header className="panel-header"><div><h2>Manual candidate</h2><p className="small muted">Enter only information supplied by the candidate. A video and a name are optional.</p></div></header><div className="panel-body stack"><CandidateFactsEditor facts={facts} onChange={setFacts} disabled={busy} /><div className="button-row"><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save candidate'}</button><button type="button" className="button" disabled={busy} onClick={cancelManual}>Cancel</button></div></div></form>;
  const clear = activeCount > 0 && <button type="button" className="text-button small" onClick={() => setFilters({ include_unknown: filters.include_unknown ?? 'true' })}>Clear {activeCount}</button>;
  const facets = <div className="cast-filters">
    <fieldset className="facet-group facet-review"><legend>Fact review</legend><div className="segmented facet-segmented">{[['', 'All'], ['reviewed', 'Reviewed'], ['unreviewed', 'Unreviewed']].map(([value, label]) => <label key={value || 'all'}><input type="radio" name="cast-review" value={value} checked={(filters.review_status ?? '') === value} onChange={() => setFilter('review_status', value)} />{label}</label>)}</div></fieldset>
    <div className="facet-fields">{filterFields.map(field => <div className="field facet-field" key={field.key}><label htmlFor={`cast-${field.key}`}>{field.label}</label><input id={`cast-${field.key}`} value={filters[field.key] ?? ''} maxLength={500} placeholder="Any" dir="auto" onChange={event => setFilter(field.key, event.target.value)} /></div>)}</div>
    <div className="facet-switch-card"><label className="toggle facet-toggle"><input type="checkbox" aria-describedby={`${facetsId}-unknown`} checked={filters.include_unknown !== 'false'} onChange={event => setFilter('include_unknown', String(event.target.checked))} />Include candidates with missing filter values</label>
      <p id={`${facetsId}-unknown`} className="small muted">Unknown facts never exclude someone silently.</p></div>
    {renderFacets?.({ params: extraParams, setParam, search: facetSearch })}
  </div>;
  const results = <CastSearchTerm term={term}><div className="stack-lg facet-results">
    <div className="cast-toolbar"><SearchField id="cast-search" label="Search cast" value={query} maxLength={500} onValueChange={setQuery} busy={loading} placeholder="Name, casting ID or supplied facts" />
      {filterToggle}{addManually}
      {!embedded && <CastSizeMenu layout={layout} columns={columns} onColumns={setColumns} density={density} onDensity={setDensity} />}
      <div className="segmented cast-layout-toggle" role="group" aria-label="Cast layout">{(['grid', 'list'] as const).map(value => <button key={value} type="button" aria-pressed={layout === value} onClick={() => setLayout(value)}>{layout === value && <motion.span layoutId={layoutPill} className="segment-pill" transition={glide} aria-hidden="true" />}<span className="segment-label">{value === 'grid' ? 'Grid' : 'List'}</span></button>)}</div></div>
    {(activeCount > 0) && <div className="cluster applied-filters" role="group" aria-label="Applied filters">{filters.review_status && <span className="chip on">{filters.review_status === 'reviewed' ? 'Reviewed' : 'Unreviewed'}<button type="button" aria-label="Remove Fact review filter" onClick={() => setFilter('review_status', '')}><Icon name="close" /></button></span>}{applied.map(field => <span key={field.key} className="chip on" dir="auto">{field.label}: {filters[field.key]}<button type="button" aria-label={`Remove ${field.label} filter`} onClick={() => setFilter(field.key, '')}><Icon name="close" /></button></span>)}</div>}
    <p className="small muted" role="status" aria-live="polite">{loading ? 'Searching…' : `${items.length}${next ? '+' : ''} ${items.length === 1 ? 'profile' : 'profiles'} shown`}</p>
    {initial || (loading && items.length === 0) ? <Loading label="Opening Cast Library…" /> : !items.length && !error ? <div className="empty-state"><Icon name="people" /><h2>No matching candidates</h2><p>Upload an introduction in a project, add a manual candidate, or adjust the filters.</p></div>
      : <div className={pageList ? 'cast-master-detail' : 'cast-results-wrap'} data-full={pageList && !masterDetail ? '' : undefined}><motion.ul key={layout} layout={!embedded && !reduce ? 'size' : false} className={`cast-results cast-results-${layout}`} aria-label="Cast Library results" variants={listVariants} initial={reduce ? false : 'hidden'} animate="shown"
        data-cols={!embedded && layout === 'grid' && columns !== 'auto' ? columns : undefined} data-density={pageList ? density : undefined}
        style={!embedded && layout === 'grid' && columns !== 'auto' ? { '--cast-cols': columns } as React.CSSProperties : undefined}><AnimatePresence mode="popLayout" initial={false}>{items.map((candidate, index) => <motion.li key={candidate.id} className="cast-card notched" layout={reduce ? false : embedded ? 'position' : true} variants={listItem}
          // Resizing ripples from the first card across the grid (and down the list).
          transition={{ ...settle, layout: { ...settle, delay: Math.min(index, 16) * 0.014 } }} exit={reduce ? undefined : { opacity: 0, scale: 0.96, transition: { duration: seconds.fast } }}
        data-open={openCandidate?.id === candidate.id ? '' : undefined} onMouseEnter={masterDetail ? () => setOpenId(candidate.id) : undefined} onFocus={masterDetail ? () => setOpenId(candidate.id) : undefined}>
        {embedded ? <ProjectCard candidate={candidate} layout={layout} canAdd={!!canAdd} state={adds[candidate.id]} removing={removing.has(candidate.id)}
          member={Object.hasOwn(membershipOverrides, candidate.id) ? membershipOverrides[candidate.id] : candidate.membership?.workspace_candidate_id ?? null}
          onOpen={() => onOpenProfile?.(candidate.id)} onAdd={() => void add(candidate)} onRemove={member => void remove({ id: candidate.id, name: candidate.facts.name ?? 'This person' }, member)} />
        : layout === 'list' ? <ListRow candidate={candidate} density={density} /> : <PageCard candidate={candidate} layout={layout} />}</motion.li>)}</AnimatePresence></motion.ul>
        <AnimatePresence>{openCandidate && <CastDetailCard key="detail" candidate={openCandidate} />}</AnimatePresence></div>}
    {next && <div className="load-more"><button className="button" disabled={search.loadingMore} onClick={() => void search.loadMore()}>{search.loadingMore ? 'Loading…' : 'Load more'}</button></div>}
  </div></CastSearchTerm>;
  if (workspaceId) return <section className="cast-library cast-library-embedded">
    {error && <ErrorNotice message={error} retry={() => { setManualError(''); reload(); }} />}
    <label className="check-line cast-fit-only"><input type="checkbox" checked={fitOnly} onChange={event => setFitOnly(event.target.checked)} />Only people who fit an open role
      <span className="small muted">Set who fits on each role's requirements.</span></label>
    <div className="facet-layout">
      <aside id={facetsId} className="facet-panel" aria-labelledby="cast-filters-heading" hidden={!facetsOpen}><div className="facet-head"><h2 id="cast-filters-heading">Filters</h2>{clear}</div>{facets}</aside>
      {results}
    </div>
  </section>;
  return <PageFrame className="cast-library cast-library-page" panel={{ title: 'Filters', subtitle: activeCount ? `${activeCount} applied` : 'Supplied facts', label: 'Filters', actions: clear || undefined, body: facets, filters: { count: activeCount } }}>
    {heading}
    {error && <ErrorNotice message={error} retry={() => { setManualError(''); reload(); }} />}
    {manual}
    {results}
  </PageFrame>;
}

/** A Library card inside a project (owner 2026-12-02): portrait, name and age only. The corner "+" adds the person at
 * once; once in the project it turns green (a tick) and shows "−" on hover or focus, which removes them. A click on
 * the portrait or the name opens the profile in a side sheet. State is told by icon and label, never colour alone. */
function ProjectCard({ candidate, layout, canAdd, state, removing, member, onOpen, onAdd, onRemove }: { candidate: LibraryCandidate; layout: 'grid' | 'list'; canAdd: boolean; state?: AddState; removing: boolean; member: string | null;
  onOpen: () => void; onAdd: () => void; onRemove: (member: string) => void }) {
  const name = candidate.facts.name ?? 'Name not provided'; const label = candidate.facts.name ?? 'this person';
  const age = cardAge(candidate.facts.age_or_range);
  const person = searchPerson(candidate); const match = useCastSearchMatch(person);
  const toggle = !canAdd ? null : state?.status === 'adding' || removing
    ? <span className="cast-toggle is-busy" role="status" aria-label={removing ? `Removing ${label}…` : `Adding ${label}…`}><Icon name="clock" /></span>
    : member ? <button type="button" className="cast-toggle is-member" aria-label={`Remove ${label} from project`} title="In this project · click to remove" onClick={() => onRemove(member)}>
        <span className="cast-toggle-on" aria-hidden="true"><Icon name="check" /></span><span className="cast-toggle-off" aria-hidden="true"><Icon name="minus" /></span></button>
    : state?.status === 'error' ? <button type="button" className="cast-toggle is-error" aria-label={`Retry adding ${label}: ${state.error}`} title="Not added · click to retry" onClick={onAdd}><Icon name="plus" /></button>
    : <button type="button" className="cast-toggle" aria-label={`Add ${label} to project`} title="Add to project" onClick={onAdd}><Icon name="plus" /></button>;
  return <>
    {layout === 'grid' && toggle && <span className="notched-corner">{toggle}</span>}
    <button type="button" className="cast-card-portrait cast-card-open" tabIndex={-1} aria-hidden="true" onClick={onOpen}><CandidatePortrait candidateId={candidate.id} name={candidate.facts.name} hint={'portrait_photo' in candidate ? { photo: candidate.portrait_photo, frameAssetId: candidate.portrait_frame_asset_id } : undefined} /></button>
    <div className="cast-result-details"><h3 dir="auto"><button type="button" className="cast-card-name" aria-label={`Open profile: ${name}`} onClick={onOpen}><MatchedText text={name} field="name" match={match} /></button></h3>
      <p className={`small cast-card-age${age ? '' : ' muted'}`} dir="auto">{age ?? 'Age not provided'}</p>
      <MatchReason match={match} person={person} /><CastSearchBadge candidateId={candidate.id} />
      {state?.status === 'error' && <p className="small text-warn" role="alert">Not added: {state.error}</p>}</div>
    {layout === 'list' && toggle && <div className="cast-card-actions">{toggle}</div>}
  </>;
}

/** A card on the Cast Library page (owner 2026-12-05). The picture plays the person's introduction (a click pauses
 * it). A click anywhere on the name and facts opens the profile in a side panel in front. The corner "+" puts the
 * profile straight into the minimized panels instead, and turns into "−", which closes that panel again. */
function PageCard({ candidate, layout }: { candidate: LibraryCandidate; layout: 'grid' | 'list' }) {
  // The Studio shell always provides the app-wide panels.
  const sheets = useSheets()!; const state = useSheetState(sheets.store);
  const request = { kind: 'profile' as const, id: candidate.id, label: candidate.facts.name ?? undefined };
  const on = Boolean(state.entries[sheetKey(request)]);
  const name = candidate.facts.name ?? 'Name not provided';
  const open = () => sheets.open(request);
  const toggle = <ProfileToggle name={candidate.facts.name ?? 'this person'} on={on} onToggle={() => on ? sheets.close([sheetKey(request)]) : sheets.dock(request)} />;
  const lines = cardLines(candidate.facts); const castingId = cardCastingId(candidate.facts.casting_id);
  const person = searchPerson(candidate); const match = useCastSearchMatch(person);
  return <>
    {layout === 'grid' && <span className="notched-corner">{toggle}</span>}
    <div className="cast-card-portrait">
      <CardVideo candidateId={candidate.id} name={candidate.facts.name} tapeCount={candidate.tape_count} compact={layout === 'list'}
        hint={'portrait_photo' in candidate ? { photo: candidate.portrait_photo, frameAssetId: candidate.portrait_frame_asset_id } : undefined}>
        {candidate.review_status === 'reviewed' && <span className="cast-card-reviewed"><Icon name="check" />Reviewed</span>}
      </CardVideo>
    </div>
    {/* The whole text area opens the profile; the name is the keyboard and screen-reader way in. */}
    <div className="cast-result-details cast-card-open-area" onClick={open}>
      {candidate.talent_type && <span className="cast-card-type small muted">{TALENT_TYPE[candidate.talent_type] ?? candidate.talent_type}</span>}
      <h3><button type="button" className="cast-card-name" dir="auto" aria-label={`Open profile: ${name}`} onClick={event => { event.stopPropagation(); open(); }}><MatchedText text={name} field="name" match={match} /></button>{candidate.review_status === 'reviewed' && <span className="reviewed-mark" title="Reviewed facts"><Icon name="check" /></span>}</h3>
      {candidate.name_ar && <p className="cast-card-name-ar" dir="rtl" lang="ar"><MatchedText text={candidate.name_ar} field="name_ar" match={match} /></p>}
      <MatchReason match={match} person={person} quiet /><CastSearchBadge candidateId={candidate.id} />
      {(lines.primary || castingId) && <p className="small muted cast-card-facts" dir="auto">{[...(lines.primary ? lines.primary.split(' · ') : []), castingId].filter(Boolean)
        .map((fact, index) => <Fragment key={index}>{index > 0 && ' · '}<span className="cast-card-fact">{fact}</span></Fragment>)}</p>}
      {lines.secondary && <p className="small cast-card-facts" dir="auto">{lines.secondary}</p>}
      <span className="sr-only">{candidate.review_status === 'reviewed' ? 'Reviewed' : 'Unreviewed'}</span>
      {typeof candidate.tape_count === 'number' && <p className="small muted cast-card-tapes"><Icon name="film" />{candidate.tape_count === 0 ? 'No tapes yet' : `${candidate.tape_count} ${candidate.tape_count === 1 ? 'tape' : 'tapes'}`}{candidate.processing ? ' · new tape processing' : ''}</p>}
      {!!candidate.search_match?.unknown_filter_fields.length && <p className="small text-warn">Unknown: {candidate.search_match.unknown_filter_fields.join(', ')}</p>}
    </div>
    {layout === 'list' && <div className="cast-card-actions">{toggle}</div>}
  </>;
}

const DETAIL_FACTS = ['age_or_range', 'stated_gender', 'height_measurements', 'languages', 'accents', 'city'] as const;
/** List view: the open person as a dark detail card. It repeats facts already in the row; missing ones read "Not provided". */
function CastDetailCard({ candidate }: { candidate: LibraryCandidate }) {
  const facts = candidate.facts; const reviewed = candidate.review_status === 'reviewed'; const sheets = useSheets();
  const reduce = useReducedMotion();
  return <motion.section initial={reduce ? false : { opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, x: 32, transition: { duration: seconds.base } }} transition={settle} className="cast-detail-card" aria-label={`${facts.name ?? 'Name not provided'} details`}>
    <header className="cast-detail-head">
      <div><span className="cast-detail-label">Casting ID</span><p className="cast-detail-id" dir="auto">{facts.casting_id ?? 'Not provided'}{reviewed && <span className="badge badge-dot badge-ok">Reviewed</span>}</p></div>
      <div><span className="cast-detail-label">Talent type</span><p className={`cast-detail-type${candidate.talent_type ? '' : ' is-missing'}`}>{candidate.talent_type ? TALENT_TYPE[candidate.talent_type] ?? candidate.talent_type : 'Not provided'}</p>{facts.city && <p className="small muted" dir="auto">{facts.city}</p>}</div>
    </header>
    <div className="cast-detail-body">
      <div className="cast-detail-portrait"><CardVideo key={candidate.id} candidateId={candidate.id} name={facts.name} size="large" tapeCount={candidate.tape_count} hint={'portrait_photo' in candidate ? { photo: candidate.portrait_photo, frameAssetId: candidate.portrait_frame_asset_id } : undefined} /></div>
      <div className="cast-detail-identity">
        <p className="cast-detail-name" dir="auto">{facts.name ?? 'Name not provided'}</p>
        {candidate.name_ar && <p className="cast-card-name-ar" dir="rtl" lang="ar">{candidate.name_ar}</p>}
        <dl className="cast-detail-facts">{DETAIL_FACTS.map(key => { const value = Array.isArray(facts[key]) ? (facts[key] as string[]).join(', ') : facts[key] as string | null;
          return <div key={key} className={value ? undefined : 'is-missing'}><dt>{factLabels[key]}</dt><dd dir="auto">{value || 'Not provided'}</dd></div>; })}</dl>
        <button type="button" className="button button-small cast-detail-open" onClick={() => sheets?.open({ kind: 'profile', id: candidate.id, label: facts.name ?? undefined })}>Open profile<Icon name="arrow" /></button>
      </div>
    </div>
  </motion.section>;
}

/** The fields the smart search matches on (package F), for the highlight. */
function searchPerson(candidate: LibraryCandidate) {
  return { id: candidate.id, name: candidate.facts.name, name_ar: candidate.name_ar, casting_id: candidate.facts.casting_id, match: candidate.match, other_profiles: candidate.other_profiles };
}
