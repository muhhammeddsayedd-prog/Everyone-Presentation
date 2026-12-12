import type { JobEvent, JobEventReceipt, StageClaim, StageLease } from '@eps/jobs';
import type { StageReadyEnvelope } from '@eps/integrations';

export type SpecsStage = 'prepare_document' | 'extract_specs' | 'apply_specs';
export type CandidateStage = 'prepare_candidate' | 'transcribe_candidate' | 'extract_candidate' | 'select_frames' | 'apply_candidate';
export type FrameStage = 'extract_frames' | 'apply_frames';
export type ReviewStage = 'prepare_suggestion' | 'generate_suggestion' | 'validate_suggestion';
export type FitStage = 'measure_review_fit';
export type PresentationStage = 'prepare_presentation' | 'render_presentation' | 'validate_presentation' | 'publish_presentation';
export type ExportStage = 'render_export';
export type AppearanceStage = 'analyze_appearance';
export type FramingStage = 'detect_subjects';
export interface StageWorkOrder {
  schema_version: '1.0';
  event_id: string; job_id: string; kind: 'specs_extract' | 'candidate_scan' | 'frame_extract' | 'ai_suggestion' | 'review_fit' | 'presentation_render' | 'presentation_export' | 'candidate_appearance' | 'portrait_framing'; stage: SpecsStage | CandidateStage | FrameStage | ReviewStage | FitStage | PresentationStage | ExportStage | AppearanceStage | FramingStage; input_hash: string; correlation_id: string;
  workflow_execution_id: string;
  handler: 'native.prepare_document' | 'openai.extract_specs' | 'domain.apply_specs' | 'native.prepare_candidate' | 'openai.transcribe_candidate' | 'openai.extract_candidate' | 'openai.select_frames' | 'domain.apply_candidate' | 'native.extract_frames' | 'domain.apply_frames' | 'domain.prepare_suggestion' | 'openai.generate_suggestion' | 'domain.validate_suggestion' | 'native.measure_review_fit' | 'native.prepare_presentation' | 'native.render_presentation' | 'native.validate_presentation' | 'domain.publish_presentation' | 'native.render_export' | 'openai.analyze_appearance' | 'native.detect_subjects';
}
/** Construct only after the adapter has verified its authenticated narrow LOGIN.
 * No user JWT, SET ROLE, public endpoint or connection target comes from a job. */
export interface StageRuntimeGateway {
  /** lane 'interactive' (cycle 15): only work a person waits on (no bulk scans, appearance or automatic frame runs).
   * A database without the c15 claim patch ignores it and offers everything, as before. */
  claimOutbox(limit: number, signal?: AbortSignal, lane?: 'interactive'): Promise<unknown>;
  finishOutbox(id: string, leaseToken: string, accepted: boolean, signal?: AbortSignal): Promise<unknown>;
  claim(input: StageClaim, signal?: AbortSignal): Promise<StageLease>;
  getInput(scope: { job_id: string; attempt_id: string; lease_token: string }, signal: AbortSignal): Promise<unknown>;
  recordEvent(event: JobEvent, signal: AbortSignal): Promise<JobEventReceipt>;
  mintReviewMediaGrant?(scope: { job_id: string; attempt_id: string; lease_token: string }, signal: AbortSignal): Promise<unknown>;
  recover(limit: number, signal?: AbortSignal): Promise<unknown>;
  close?(): Promise<void>;
}
export interface SpecsStageRouter {
  route(envelope: StageReadyEnvelope, signal?: AbortSignal): Promise<StageWorkOrder>;
}
export interface WorkerNotice {
  event: 'idle' | 'stage_callback_committed' | 'stage_unconfirmed' | 'dispatch_rejected' | 'dispatch_unconfirmed' | 'recovery_completed' | 'recovery_unconfirmed';
  job_id?: string;
  stage?: SpecsStage | CandidateStage | FrameStage | ReviewStage | FitStage | PresentationStage | ExportStage | AppearanceStage | FramingStage;
  code?: string;
  gateway_phase?: string;
  transport_code?: string;
  elapsed_ms?: number;
}
