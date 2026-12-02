export type Environment = 'development' | 'test' | 'staging' | 'production';
export interface Actor { principal_id: string }
export interface MutationContext { idempotencyKey?: string; requestId?: string; clientType?: 'browser' | 'api' | 'mcp' }
export interface Page { next_cursor: string | null }
export interface ListOptions { q?: string; cursor?: string; limit?: number }
export interface Project {
  id: string; name: string; client_id: string | null; client_name: string | null;
  client_logo_asset_id: string | null; row_version: number; client_row_version: number | null;
  casting_workspace_id: string | null; can_edit: boolean;
  presentation_type?: import('./projects.ts').PresentationTypeKey;
}
export interface ProjectPatch {
  row_version: number; name?: string; client_name?: string; client_logo_asset_id?: string | null;
  expected_client_row_version?: number | null;
}
export interface Workspace {
  id: string; project_id: string; module: 'casting'; title: string; logo_asset_id: string | null;
  /** Agency logo shown lower left on the cover (template 1.4.2 and later); null when none is selected. */
  agency_logo_asset_id: string | null;
  logo_placement: 'cover' | 'every_slide'; active_output: 'selection' | 'shortlist' | 'final'; row_version: number;
  draft_revision: number; has_unpublished_changes: boolean; created_at: string; updated_at: string;
}
export interface WorkspaceCreate { project_id: string; initial_output: 'selection' | 'shortlist' | 'final' }
export interface WorkspacePatch { row_version: number; logo_asset_id?: string | null; agency_logo_asset_id?: string | null; logo_placement?: 'cover' | 'every_slide'; active_output?: 'selection' | 'shortlist' | 'final' }
export interface AudiencePreset { id: string; key: string; label: string; scope: 'internal' | 'external'; settings: Record<string, never>; archived: boolean; row_version: number }
export interface AudiencePresetCreate { key?: string; label: string; scope: 'internal' | 'external'; settings: Record<string, never> }
export interface AudiencePresetPatch { row_version: number; label?: string; settings?: Record<string, never> }
interface UploadFileInput { filename: string; mime_type: string; size_bytes: number; sha256?: string; batch_id?: string }
export type UploadSessionCreate = UploadFileInput & (
  { purpose: 'client_logo' | 'specs' | 'candidate_video'; workspace_id?: string; candidate_id?: string }
  | { purpose: 'candidate_support'; workspace_id: string; candidate_id: string }
);
export interface TusUploadMetadata { bucketName: string; objectName: string; contentType: string; cacheControl: string }
export interface UploadSession {
  id: string; asset_id: string; protocol: 'signed_put' | 'tus'; upload_url: string | null; upload_headers: Record<string, string>;
  expires_at: string; status: 'open' | 'completed' | 'cancelled' | 'expired'; maximum_bytes: number;
  /** Required for TUS sessions; exact server-reserved destination, never caller-selected. */
  upload_metadata?: TusUploadMetadata;
  chunk_size?: 6291456;
}
export interface MediaAsset {
  id: string; purpose: 'client_logo' | 'specs' | 'candidate_video' | 'candidate_support' | 'candidate_frame' | 'candidate_photo' | 'audio' | 'transcript' | 'preview_video' | 'presentation_pdf' | 'presentation_preview' | 'presentation_manifest' | 'document_text' | 'document_page'; filename: string; mime_type: string; size_bytes: number; sha256: string | null;
  status: 'uploading' | 'ready' | 'failed' | 'quarantined' | 'archived'; duration_ms: number | null;
  width: number | null; height: number | null; source_asset_id: string | null; source_timestamp_ms: number | null; created_at: string;
}
export interface CompleteUpload { sha256?: string; actual_size_bytes: number; start_processing: boolean }
export interface UploadCompletion { asset: MediaAsset; processing_job_id: string | null; status: 'ready' | 'queued' }
export interface LogoDecoded { mimeType: string; width: number; height: number }
export interface StudioOptions {
  dataDir: string; environment: Environment; adapterMode: 'local_fixture'; appBaseUrl?: string;
  decodeLogo?: (bytes: Uint8Array) => Promise<LogoDecoded>;
}

export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;
  readonly retryable: boolean;
  constructor(code: string, message: string, status = 422, details: Record<string, unknown> = {}, retryable = false) {
    super(message);
    this.name = 'DomainError'; this.code = code; this.status = status; this.details = details; this.retryable = retryable;
  }
}
