import type { Actor, AudiencePreset, MutationContext, Page } from './types.ts';
import type { AssignmentPosition, CastingOutput } from './casting-types.ts';
import type { RoleRequirements } from './specs-types.ts';
import type { PresentationContext, ReviewFields, ReviewFrame, ReviewJobAccepted, TemplateIdentity, WorkspaceReview } from './review-types.ts';

export interface GenerateVersion {
  expected_workspace_row_version: number; expected_draft_revision: number; expected_input_fingerprint: string;
  generation_note?: string | null;
}
export interface VersionSlide {
  id: string; version_id: string; order: number; kind: 'cover' | 'candidate' | 'pending';
  assignment_id: string | null; candidate_id: string | null; role_label: string | null; role_category: string | null; slot_label: string | null;
  position: AssignmentPosition | null; fields: ReviewFields | null; requirements: RoleRequirements | null;
  frame_asset_ids: string[]; video_asset_id: string | null; logo_asset_id: string | null;
}
export interface ManifestAsset {
  asset_id: string; sha256: string; asset_kind: 'client_logo' | 'candidate_frame' | 'candidate_video' | 'candidate_photo'; mime_type: string; byte_size: number;
}
export interface FrozenAsset extends ManifestAsset {
  bucket: string; object_key: string; width: number | null; height: number | null; duration_ms: number | null;
  source_asset_id: string | null; timestamp_ms: number | null;
}
export interface FrozenSlide extends VersionSlide {
  role_id: string | null; slot_id: string | null; candidate_media_id: string | null; provisional: boolean;
  review_status: 'reviewed' | 'unreviewed' | null; frames: ReviewFrame[];
}
export interface RenderSnapshot {
  schema_version: '1.0'; hash_protocol: 'eps-cast-canonical-v1';
  version_id: string; series_id: string; workspace_id: string; project_id: string; version_no: number; created_at: string;
  input_workspace_row_version: number; input_draft_revision: number; input_fingerprint: string;
  template: TemplateIdentity & { font_hashes: Record<string, string> };
  render_configuration: { renderer_version: 'everyone-casting-pdf-v1'; application_origin: string };
  audience_snapshot: AudiencePreset; cover: WorkspaceReview['cover']; slides: FrozenSlide[]; asset_inventory: FrozenAsset[];
  /** Template 1.4.0 only: notes, scenes and presentation portraits (candidate_photo assets are admitted only here). */
  presentation?: PresentationContext;
}
/** Closed published manifest: deliberately excludes private asset destinations. */
export interface PresentationManifest {
  schema_version: '1.0'; version_id: string; series_id: string; output_type: CastingOutput; audience_snapshot: AudiencePreset;
  template_version: string; template_content_hash: string; asset_inventory: ManifestAsset[];
  project_name: string; client_name: string | null; logo_asset_id: string | null; logo_placement: 'cover' | 'every_slide';
  /** Present only when an agency logo was captured (m25). */
  agency_logo_asset_id?: string;
  input_draft_revision: number; input_fingerprint: string; slides: VersionSlide[]; created_at: string;
  presentation?: PresentationContext;
}
export interface PresentationRenderContext {
  cover: WorkspaceReview['cover']; template: TemplateIdentity;
  slide_contexts: { slide_id: string; role_id: string | null; slot_id: string | null; provisional: boolean;
    review_status: 'reviewed' | 'unreviewed' | null; frames: ReviewFrame[] }[];
  presentation?: PresentationContext;
}
export interface PresentationVersion {
  id: string; series_id: string; version_no: number; status: 'queued' | 'rendering' | 'ready' | 'failed';
  input_draft_revision: number; input_fingerprint: string; template_version: string; manifest_hash: string; slides: VersionSlide[];
  pdf_asset_id: string | null; manifest_asset_id: string | null; created_at: string; ready_at: string | null; generation_job_id: string;
  generated_by: string; failure_code: string | null; render_context: PresentationRenderContext;
}
export interface VersionListOptions { cursor?: string; limit?: number }
export interface PdfDownload { version_id: string; download_url: string; expires_at: string; filename: string; size_bytes: number;
  /** c15: the retained PDF's SHA-256, so a browser that downloads straight from Storage can check the bytes. */
  sha256?: string }
/** Original source text captured separately from slide wording when this video
 * was published. It never changes the frozen slide or PDF composition. */
export interface VersionTranscriptCompanion {
  version_id: string; asset_id: string; status: 'available' | 'not_provided' | 'not_captured';
  original_text: string | null; languages: string[]; source_kind: 'source_transcript'; source_sha256: string | null;
  /** Separate immutable English capture; absent on legacy versions. */
  english_text?: string | null; english_status?: import('./english-transcript.ts').EnglishTranscriptStatus; english_sha256?: string | null;
}
export interface VersionMediaPlayback { asset_id: string; url: string; expires_at: string; mime_type: string; source_version_id: string; transcript?: VersionTranscriptCompanion }
export interface PresentationContent { bytes: Uint8Array; mimeType: string; filename?: string }
export type PresentationMutationContext = MutationContext & { idempotencyKey: string };
export interface PresentationOperations {
  listVersions(actor: Actor, seriesId: string, options?: VersionListOptions): Promise<{ data: PresentationVersion[]; page: Page }>;
  /** `options.reuseCheckedReview`: only for a caller that has just computed the review itself (the export packaging step):
   * a ready or rendering version of exactly that reviewed content is returned before any source lock or second review
   * (m65). Never set from user input; the public generate_version operation always takes the full path. */
  generateVersion(actor: Actor, seriesId: string, input: GenerateVersion, context: PresentationMutationContext, options?: { reuseCheckedReview?: boolean }): Promise<ReviewJobAccepted>;
  getVersion(actor: Actor, versionId: string): Promise<PresentationVersion>;
  /** `known`: the same version already read in this request (its id must match), so it is not read again. */
  downloadVersionPdf(actor: Actor, versionId: string, known?: PresentationVersion): Promise<PdfDownload>;
  playVersionMedia(actor: Actor, versionId: string, assetId: string): Promise<VersionMediaPlayback>;
  /** `known`: the version already read for this request (an export reads many images of one version). */
  getVersionMediaContent(actor: Actor, versionId: string, assetId: string, known?: PresentationVersion): Promise<PresentationContent>;
  getVersionPdfContent(actor: Actor, versionId: string): Promise<PresentationContent>;
  /** m65: export attempt records, written outside the generation transaction so a failed or timed-out export leaves one. */
  startExportAttempt?(actor: Actor, seriesId: string, input: ExportAttemptStart): Promise<ExportAttempt>;
  updateExportAttempt?(actor: Actor, attemptId: string, input: ExportAttemptUpdate): Promise<ExportAttempt>;
  listExportAttempts?(actor: Actor, workspaceId: string, options?: { series_id?: string; limit?: number }): Promise<ExportAttempt[]>;
  /** c15 (m72): a built editable deck kept in private Storage under a server-keyed name (`{version_id}/{name}.pptx`), read and
   * written as the acting user. Both answer null/false instead of failing: a missing bucket or policy only costs a rebuild. */
  readExportCache?(actor: Actor, versionId: string, name: string): Promise<Uint8Array | null>;
  writeExportCache?(actor: Actor, versionId: string, name: string, bytes: Uint8Array): Promise<boolean>;
}
export type ExportAttemptStage = 'started' | 'reviewing' | 'measuring' | 'generating' | 'rendering' | 'downloading' | 'finished';
export type ExportAttemptStatus = 'running' | 'ready' | 'blocked' | 'failed' | 'pending';
export interface ExportAttemptStart { format: 'pdf' | 'pptx' | 'keynote'; request_id?: string; client_type?: 'mcp' | 'api' | 'browser' }
export interface ExportAttemptUpdate { stage?: ExportAttemptStage; status?: ExportAttemptStatus; stage_ms?: Record<string, number>; error_code?: string | null;
  error_detail?: string | null; version_id?: string | null; job_id?: string | null }
/** One export call: how far it got, how long each stage took, and why it stopped. `abandoned`: still running after
 * 3 minutes without a word (the call was cut off). */
export interface ExportAttempt { id: string; workspace_id: string; series_id: string; lane: string; format: string; stage: ExportAttemptStage;
  status: ExportAttemptStatus | 'abandoned'; started_at: string; finished_at: string | null; duration_ms: number | null; stage_ms: Record<string, number>;
  error: { code: string; detail: string | null } | null; version_id: string | null; job_id: string | null; request_id: string | null; client_type: string | null; actor_id: string }
export interface PresentationChangeSummary {
  has_changes: boolean; added_assignments: number; removed_assignments: number; changed_fields: number; changed_media: number;
  changed_requirements: number; changed_casting: number; order_changed: boolean; branding_changed: boolean; template_changed: boolean; shared_source_changed: boolean;
}
