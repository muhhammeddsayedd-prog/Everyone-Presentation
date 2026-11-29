'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Candidate, CandidateFacts, CandidateMedia, DuplicateMatch } from '@eps/domain';
import { api, errorMessage, mutation, type Actor } from './api';
import { useConfirm } from './ui/Confirm';
import { ErrorNotice, Loading } from './Feedback';
import { CandidateFactsView, UnsavedCandidateFactsEditor } from './CandidateFactsEditor';
import { useUnsavedEditor } from './ui/UnsavedChanges';
import { CandidateProcessingIssues } from './CandidateProcessingIssues';
import { CandidateEnglishTranscript, spokenLanguageLabel } from './english-transcript';
import { CandidateFrameImage } from './CandidateFrameImage';
import { CandidateFrameExtraction } from './CandidateFrameExtraction';
import { SupportingFiles } from './SupportingFiles';
import { AppearanceObservations } from './candidate/AppearanceObservations';
import { CandidateProfile } from './candidate/CandidateProfile';
import { StudioDateTime } from './StudioTimeZone';
import type {FrameExtractionOutcome} from '@eps/central';
import {frameOutcomeSummary} from '../lib/frame-outcome-summary';
import {createCastLibraryRequests as createLatestReadRequests} from '../lib/cast-library-requests';
import { readCandidateMedia, readDuplicateMatches } from './candidate-pages';
import { PageFrame } from './shell/PageFrame';
import { CandidatePortrait } from './CandidatePortrait';
import { Icon } from './Icon';

type Playback = {asset_id:string;url:string;expires_at:string;mime_type:string;source_version_id:string|null};
export function CandidateDetailView({candidateId,actor,onDirtyChange}:{candidateId:string;actor:Actor;onDirtyChange:(dirty:boolean)=>void}) {
  const confirm=useConfirm();
  const router=useRouter();
  const [reads]=useState(createLatestReadRequests);
  const [loading,setLoading]=useState(true);
  useEffect(()=>()=>reads.cancel(),[reads]);
  const [mediaDirty,setMediaDirty]=useState<Record<string,boolean>>({});
  const mediaDirtyChanged=useCallback((key:string,value:boolean)=>{if(value){reads.cancel();setLoading(false);}setMediaDirty(current=>current[key]===value?current:{...current,[key]:value});},[reads]);
  const supportDirtyChanged=useCallback((value:boolean)=>mediaDirtyChanged('support',value),[mediaDirtyChanged]);
  const profileDirtyChanged=useCallback((value:boolean)=>mediaDirtyChanged('profile',value),[mediaDirtyChanged]);
  const [candidate,setCandidate]=useState<Candidate|null>(null); const [media,setMedia]=useState<CandidateMedia[]>([]);
  const [duplicates,setDuplicates]=useState<DuplicateMatch[]>([]); const [facts,setFacts]=useState<CandidateFacts|null>(null);
  const [editing,setEditing]=useState(false); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [message,setMessage]=useState('');
  const intent=useRef<{path:string;body:string;init:RequestInit}|null>(null);
  const canWrite=actor.capabilities?.includes('cast.write'); const canReview=actor.capabilities?.includes('cast.review');
  const load=useCallback(async()=>{const request=reads.start();setLoading(true);try{const [profile,sources,matches]=await Promise.all([
    api<Candidate>(`/api/v1/candidates/${candidateId}`,{signal:request.signal}),readCandidateMedia(candidateId,{signal:request.signal}),readDuplicateMatches(candidateId,{signal:request.signal})]);
    if(!request.isCurrent())return;setCandidate(profile.data);setFacts(profile.data.facts);setMedia(sources.data);setDuplicates(matches.data);setError('');
  }catch(reason){if(request.isCurrent())setError(errorMessage(reason));}finally{if(request.isCurrent())setLoading(false);}},[candidateId,reads]);
  useEffect(()=>{let current=true;Promise.all([api<Candidate>(`/api/v1/candidates/${candidateId}`),readCandidateMedia(candidateId),readDuplicateMatches(candidateId)]).then(([profile,sources,matches])=>{if(current){setCandidate(profile.data);setFacts(profile.data.facts);setMedia(sources.data);setDuplicates(matches.data);setError('');}}).catch(reason=>{if(current)setError(errorMessage(reason));}).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};},[candidateId]);
  // Facts count as unsaved only when they differ: saving unchanged facts would still reset Reviewed.
  const factsDirty=editing&&!!candidate&&!!facts&&JSON.stringify(facts)!==JSON.stringify(candidate.facts);
  useEffect(()=>{onDirtyChange(factsDirty||busy||Object.values(mediaDirty).some(Boolean));return()=>onDirtyChange(false);},[factsDirty,busy,mediaDirty,onDirtyChange]);
  const anyMediaDirty=Object.values(mediaDirty).some(Boolean);
  // Frame selections save only from their own card; the dialog names them and offers Discard, never a silent save.
  useUnsavedEditor(`profile-media:${candidateId}`,{scope:`editor:profile-media:${candidateId}`,label:'frame selections on this profile',dirty:anyMediaDirty});
  function retryRead(){if(editing||anyMediaDirty){setError('Save or discard your open edits before reloading this profile.');return;}void load();}
  async function save(path:string,method:string,body:unknown,success:string){
    setBusy(true);setError('');setMessage(''); const serialized=JSON.stringify(body);
    if(intent.current?.path!==path||intent.current.body!==serialized)intent.current={path,body:serialized,init:mutation(method,body)};
    try{await api(path,intent.current.init);intent.current=null;setEditing(false);if(path.endsWith('/archive')){router.push('/library/cast');return;}if(path.endsWith('/duplicates/resolve')&&(body as {action?:string}).action==='link_existing'){router.push(`/library/cast/${(body as {existing_candidate_id:string}).existing_candidate_id}`);return;}await load();setMessage(success);}
    catch(reason){setError(errorMessage(reason));}finally{setBusy(false);}
  }
  /** Shared facts PATCH. Resolves only after the server confirmed it; throws on failure so the draft stays. */
  async function persistFacts(){
    if(!candidate||!facts)return; const path=`/api/v1/candidates/${candidateId}`; const body={row_version:candidate.row_version,facts}; const serialized=JSON.stringify(body);
    setBusy(true);setError('');setMessage('');
    if(intent.current?.path!==path||intent.current.body!==serialized)intent.current={path,body:serialized,init:mutation('PATCH',body)};
    try{const result=await api<Candidate>(path,intent.current.init);intent.current=null;setCandidate(result.data);setFacts(result.data.facts);setEditing(false);setMessage('Shared facts saved.');}
    catch(reason){setError(errorMessage(reason));throw reason;}finally{setBusy(false);}
  }
  function discardFacts(){setEditing(false);setFacts(candidate?.facts??null);}
  async function resolve(match?:DuplicateMatch){
    if(!candidate)return;
    if(!match)return save(`/api/v1/candidates/${candidateId}/duplicates/resolve`,'POST',{row_version:candidate.row_version,action:'keep_new'},'Kept as a different person.');
    setBusy(true);try{const existing=(await api<Candidate>(`/api/v1/candidates/${match.candidate_id}`)).data;
      await save(`/api/v1/candidates/${candidateId}/duplicates/resolve`,'POST',{row_version:candidate.row_version,action:'link_existing',existing_candidate_id:existing.id,existing_candidate_row_version:existing.row_version},'Merged into one profile.');
    }catch(reason){setError(errorMessage(reason));}finally{setBusy(false);}
  }
  if(loading&&!candidate)return <Loading label="Opening candidate…"/>;
  if(!candidate)return <ErrorNotice message={error||'Candidate unavailable.'} retry={retryRead}/>;
  const lockOthers=busy||editing||anyMediaDirty;
  const factsBody=<>{editing&&facts?<form id="candidate-facts-form" onSubmit={event=>{event.preventDefault();void persistFacts().catch(()=>undefined);}}><UnsavedCandidateFactsEditor id={`profile-facts:${candidateId}`} label="shared facts" dirty={factsDirty} save={persistFacts} discard={discardFacts} facts={facts} onChange={setFacts} disabled={busy}/><p className="section-note">Changing facts resets Reviewed. Project availability is saved separately in each project.</p><div className="button-row"><button className="button button-primary" disabled={busy}>Save facts</button><button className="button" type="button" disabled={busy} onClick={discardFacts}>Discard changes</button></div></form>:<CandidateFactsView facts={candidate.facts}/>}
    <p className="small muted">Reviewed confirms the supplied facts. It does not approve a casting choice.</p></>;
  return <section className="candidate-detail" aria-busy={loading}><fieldset className="presentation-read-lock" disabled={loading} aria-label="Shared candidate controls">
    <PageFrame className="candidate-profile" panel={{title:'Supplied facts',subtitle:candidate.review_status==='reviewed'?'Reviewed':'Not reviewed yet',label:'Supplied facts',wide:true,
      actions:canWrite&&!candidate.archived?<button className="button button-small" disabled={busy||anyMediaDirty} onClick={()=>{setFacts(candidate.facts);setEditing(value=>!value);}}>{editing?'Discard edits':'Edit facts'}</button>:undefined,
      body:factsBody,
      footer:canWrite&&!candidate.archived?<button className="button button-danger-quiet" disabled={lockOthers} onClick={()=>void confirm({title:'Archive this profile?',description:'It is removed from future Cast Library searches. Existing project selections and saved versions remain available.',confirmLabel:'Archive candidate',danger:true}).then(accepted=>{if(accepted)void save(`/api/v1/candidates/${candidateId}/archive`,'POST',{row_version:candidate.row_version},'Candidate archived.');})}><Icon name="trash"/>Archive candidate</button>:undefined}}>
      <div className="workspace-breadcrumb profile-breadcrumb"><Link href="/library/cast">Cast Library</Link><Icon name="chevron-right"/><span dir="auto">{candidate.facts.name??'Name not provided'}</span></div>
      <div className="profile-hero">
        <div className="profile-hero-portrait"><CandidatePortrait candidateId={candidateId} name={candidate.facts.name} size="large"/></div>
        <header className="profile-hero-identity">
          <div className="cluster">{candidate.review_status==='reviewed'?<span className="badge badge-dot badge-ok">Reviewed</span>:<span className="badge badge-dot badge-warn">Not reviewed</span>}{candidate.archived&&<span className="badge">Archived</span>}{candidate.facts.classification&&<span className="badge badge-outline" dir="auto">{candidate.facts.classification}</span>}{candidate.facts.casting_id&&<span className="badge badge-outline" dir="auto">{candidate.facts.casting_id}</span>}</div>
          <h1 dir="auto">{candidate.facts.name??'Name not provided'}</h1>
          <p>Shared facts · {candidate.review_status==='reviewed'?'Reviewed':'Unreviewed'}{candidate.archived?' · Archived':''}</p>
          {/* Reviewed reads as a settled state; the confirm action shows only while there is something to confirm. */}
          {(candidate.reviewed_at||(canReview&&!candidate.archived&&candidate.review_status!=='reviewed'))&&<div className="profile-hero-status">
            {candidate.reviewed_at&&<p className="small muted profile-confirmed"><Icon name="check"/>Confirmed <StudioDateTime value={candidate.reviewed_at} dateOnly /></p>}
            {canReview&&!candidate.archived&&candidate.review_status!=='reviewed'&&<button className="button button-primary" disabled={busy||editing||anyMediaDirty} onClick={()=>void save(`/api/v1/candidates/${candidateId}/reviewed`,'POST',{row_version:candidate.row_version},'Facts confirmed as Reviewed.')}><Icon name="check"/>Confirm Reviewed</button>}
          </div>}
        </header>
      </div>
      {error&&<ErrorNotice message={error} retry={retryRead}/>} {message&&<div className="notice" role="status"><p>{message}</p></div>}
      {candidate.merged_into_candidate_id&&<div className="notice"><p>This profile was merged into another profile, which now holds its facts, videos and photos.</p><Link className="button" href={`/library/cast/${candidate.merged_into_candidate_id}`}>Open merged profile</Link></div>}
      {/* Strong matches (same video file, same casting ID) merge automatically on upload. Only a shared name is left
          for a person to decide here; there is no "duplicate" badge anywhere else. */}
      {candidate.possible_duplicate&&canWrite&&!candidate.archived&&!candidate.merged_into_candidate_id&&<section className="editor-section"><div className="section-heading"><div><h2>Same person?</h2><p>Another profile has the same name. Merge them if this is the same person: facts, videos and photos are combined into one profile, each video kept once.</p></div></div>{duplicates.map(match=><div className="preset-row" key={match.candidate_id}><div><Link href={`/library/cast/${match.candidate_id}`}>{match.display_name??'Name not provided'}</Link></div><button className="button" disabled={lockOthers} onClick={()=>void resolve(match)}>Merge into this profile</button></div>)}<div className="button-row"><button className="button" disabled={lockOthers} onClick={()=>void resolve()}>Different person</button></div></section>}
      <section className="editor-section profile-media"><div className="section-heading"><span className="section-icon" aria-hidden="true"><Icon name="film"/></span><div><h2>Introductions &amp; frames</h2><p>Original video, English transcript and actual video frames. Each project keeps its selected material.</p></div></div>{media.length?media.map(item=><CandidateMediaEditor key={`${item.id}/${item.row_version}`} media={item} canExtract={!!actor.capabilities?.includes('cast.upload')&&!candidate.archived&&!editing&&!Object.entries(mediaDirty).some(([key,value])=>key!==item.id&&value)} canWrite={!!canWrite&&!candidate.archived&&!editing&&!Object.entries(mediaDirty).some(([key,value])=>key!==item.id&&value)} onSaved={async()=>{await load();}} onExtractionReady={async outcome=>{await load();setMessage(outcome?frameOutcomeSummary(outcome):'Frame extraction finished. Check the saved frame list and Processing for details.');}} onDirtyChange={mediaDirtyChanged}/>):<p className="muted">No introduction provided. Upload one from a project to add new material.</p>}</section>
      <SupportingFiles candidateId={candidateId} actorId={actor.id} canArchive={!!canWrite&&!candidate.archived} onDirtyChange={supportDirtyChanged}/>
      <CandidateProfile candidateId={candidateId} canWrite={!!canWrite&&!candidate.archived} onDirtyChange={profileDirtyChanged}/>
      <AppearanceObservations candidateId={candidateId} canReview={!!actor.capabilities?.includes('cast.review')&&!candidate.archived}/>
    </PageFrame>
  </fieldset></section>;
}

export function CandidateMediaEditor({media,canWrite,canExtract=false,onSaved,onExtractionReady,onDirtyChange}:{media:CandidateMedia;canWrite:boolean;canExtract?:boolean;onSaved:()=>Promise<void>;onExtractionReady?:(outcome?:FrameExtractionOutcome)=>Promise<void>;onDirtyChange:(key:string,dirty:boolean)=>void}){
  const [selected,setSelected]=useState(media.selected_frame_asset_ids);const [busy,setBusy]=useState(false);const [extractionBusy,setExtractionBusy]=useState(false);const [error,setError]=useState('');const [playback,setPlayback]=useState<Playback|null>(null);
  const dirty=JSON.stringify(selected)!==JSON.stringify(media.selected_frame_asset_ids);
  useEffect(()=>{onDirtyChange(media.id,dirty||busy||extractionBusy);return()=>onDirtyChange(media.id,false);},[media.id,dirty,busy,extractionBusy,onDirtyChange]);
  async function play(){setBusy(true);try{setPlayback((await api<Playback>(`/api/v1/media/${media.preview_asset_id??media.source_asset_id}/playback`,mutation('POST'))).data);}catch(reason){setError(errorMessage(reason));}finally{setBusy(false);}}
  async function save(){setBusy(true);setError('');try{await api(`/api/v1/candidate-media/${media.id}/frames`,mutation('PUT',{row_version:media.row_version,selected_frame_asset_ids:selected}));await onSaved();}catch(reason){setError(errorMessage(reason));}finally{setBusy(false);}}
  function move(index:number,offset:number){const next=[...selected];[next[index],next[index+offset]]=[next[index+offset],next[index]];setSelected(next);}
  return <article className="candidate-source"><div className="section-heading"><div><h3>Introduction</h3><p>{media.languages.map(spokenLanguageLabel).join(', ')||'Language not provided'}</p></div><button className="button" disabled={busy} onClick={()=>void play()}>{playback?'Refresh playback link':'Play original video'}</button></div>{error&&<ErrorNotice message={error}/>}<CandidateProcessingIssues issues={media.processing_issues}/>{playback&&<video className="candidate-video" controls preload="metadata" src={playback.url} onError={()=>setError('Playback could not start. Refresh the playback link and try again.')}/>}
    <details className="requirements-details"><summary>English transcript</summary><CandidateEnglishTranscript media={media}/></details>
    <fieldset disabled={!canWrite||busy||extractionBusy}><legend>Choose up to three actual frames</legend><div className="candidate-frames">{media.available_frames.map(frame=><div className={`candidate-frame${selected.includes(frame.asset_id)?' is-picked':''}`} key={frame.asset_id}>{selected.includes(frame.asset_id)&&<span className="frame-pick-number" aria-hidden="true">{selected.indexOf(frame.asset_id)+1}</span>}<CandidateFrameImage assetId={frame.asset_id} alt={`Video frame at ${(frame.timestamp_ms/1000).toFixed(2)} seconds`}/><label><input type="checkbox" aria-label={`Video frame at ${(frame.timestamp_ms/1000).toFixed(2)} seconds`} checked={selected.includes(frame.asset_id)} disabled={!selected.includes(frame.asset_id)&&selected.length>=3} onChange={event=>setSelected(current=>event.target.checked?[...current,frame.asset_id]:current.filter(id=>id!==frame.asset_id))}/>{(frame.timestamp_ms/1000).toFixed(2)}s{selected.includes(frame.asset_id)?` · #${selected.indexOf(frame.asset_id)+1}`:''}</label>{!!frame.quality_flags.length&&<span className="small muted">{frame.quality_flags.join(', ')}</span>}</div>)}</div>{!media.available_frames.length&&<p className="muted">No usable frame was available. You may continue without frames.</p>}
      {!!selected.length&&<ol className="frame-order">{selected.map((id,index)=><li key={id}><span>Frame {index+1} · {(media.available_frames.find(frame=>frame.asset_id===id)!.timestamp_ms/1000).toFixed(2)}s</span><button className="icon-button icon-button-small" type="button" aria-label={`Move frame ${index+1} earlier`} data-tip="Earlier" disabled={index===0} onClick={()=>move(index,-1)}><Icon name="chevron-up"/></button><button className="icon-button icon-button-small" type="button" aria-label={`Move frame ${index+1} later`} data-tip="Later" disabled={index===selected.length-1} onClick={()=>move(index,1)}><Icon name="chevron-down"/></button></li>)}</ol>}
      {canWrite&&dirty&&<div className="button-row"><button className="button button-primary" type="button" disabled={busy} onClick={()=>void save()}>Save frame selection</button><button className="button" type="button" onClick={()=>setSelected(media.selected_frame_asset_ids)}>Discard changes</button></div>}</fieldset>
    {canExtract&&!dirty&&<CandidateFrameExtraction mediaId={media.id} sourceId={media.source_asset_id} onFramesReady={onExtractionReady??onSaved} onBusyChange={setExtractionBusy}/>}
  </article>;
}
