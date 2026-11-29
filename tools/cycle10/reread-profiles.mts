// Cycle 10: read stated profile values from transcripts that are already stored (tapes scanned before m29). Owner-run.
//
//   Dry run (default): counts pending transcripts and estimates cost. No provider call, no write.
//     DATABASE_URL=... npx tsx tools/cycle10/reread-profiles.mts --input-usd-per-mtok 1.25 --output-usd-per-mtok 10
//   Execute: same flags plus --execute --max-usd <n> (hard stop), optional --limit <n>.
//     Needs OPENAI_API_KEY and OPENAI_EXTRACTION_MODEL (the same configuration as the worker's extraction).
//
// Reads candidate_media.transcript_segments only (no audio, no re-transcription). Every value is validated twice: by the
// provider adapter against the transcript, and by eps.profile_record_reread against the stored segments. Writes only
// "video" rows (never staff entries) and logs each attempt in eps.profile_reread_runs. Never prints credentials or
// transcript text.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { extractCandidateProfile } from '../../packages/integrations/src/openai-profile.ts';
import { IntegrationError } from '../../packages/integrations/src/errors.ts';

export interface QueueItem { candidate_media_id: string; candidate_id: string; source_asset_id: string; segments: { index: number; start_ms: number; end_ms: number; text: string }[] }
export interface RereadDatabase {
  queue(limit: number, after: string | null): Promise<QueueItem[]>;
  record(mediaId: string, outcome: Record<string, unknown>): Promise<{ status: string; values: number }>;
}
export interface RereadOptions {
  db: RereadDatabase; execute: boolean; maxUsd?: number; limit?: number; inputUsdPerMtok?: number; outputUsdPerMtok?: number;
  model?: string; apiKey?: string; extract?: typeof extractCandidateProfile; log?: (line: Record<string, unknown>) => void;
}
const PROMPT_TOKENS = 1500, OUTPUT_TOKENS_ESTIMATE = 600;
export const estimateInputTokens = (item: QueueItem) => PROMPT_TOKENS + Math.ceil(JSON.stringify(item.segments).length / 3);
const cost = (input: number, output: number, options: RereadOptions) => (input * (options.inputUsdPerMtok ?? 0) + output * (options.outputUsdPerMtok ?? 0)) / 1_000_000;

export async function rereadProfiles(options: RereadOptions) {
  const log = options.log ?? (() => undefined);
  if (options.execute) {
    if (!(typeof options.maxUsd === 'number' && options.maxUsd > 0)) throw new Error('--execute needs --max-usd greater than 0.');
    if (!(typeof options.inputUsdPerMtok === 'number' && typeof options.outputUsdPerMtok === 'number')) throw new Error('--execute needs both price flags.');
    if (!options.model || !options.apiKey) throw new Error('--execute needs OPENAI_API_KEY and OPENAI_EXTRACTION_MODEL.');
  }
  const summary = { mode: options.execute ? 'execute' : 'dry_run', pending: 0, estimated_usd: 0, attempted: 0, applied: 0, unavailable: 0, values: 0, spent_usd: 0, stopped: null as string | null };
  let after: string | null = null;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  while (summary.attempted < limit && (options.execute || summary.pending < limit)) {
    const page = await options.db.queue(50, after); if (!page.length) break;
    for (const item of page) {
      after = item.candidate_media_id;
      const estimate = cost(estimateInputTokens(item), OUTPUT_TOKENS_ESTIMATE, options);
      if (!options.execute) { summary.pending += 1; summary.estimated_usd += estimate; if (summary.pending >= limit) break; continue; }
      if (summary.attempted >= limit) break;
      if (summary.spent_usd + estimate > options.maxUsd!) { summary.stopped = 'max_usd'; return finish(); }
      summary.attempted += 1;
      const input_hash = createHash('sha256').update(JSON.stringify({ source_asset_id: item.source_asset_id, segments: item.segments })).digest('hex');
      let outcome: Record<string, unknown>; let input = 0, output = 0;
      try {
        const { result, metadata } = await (options.extract ?? extractCandidateProfile)({ source_asset_id: item.source_asset_id, segments: item.segments, input_hash },
          { apiKey: options.apiKey!, model: options.model! });
        input = Number(metadata.usage?.input_tokens ?? 0); output = Number(metadata.usage?.output_tokens ?? 0);
        outcome = { status: 'available', result, metadata: { model: metadata.resolved_model ?? options.model, prompt_version: metadata.prompt_version, input_tokens: input, output_tokens: output } };
      } catch (error) {
        if (!(error instanceof IntegrationError)) throw error;
        outcome = { status: 'unavailable', failure_code: error.code, metadata: { model: options.model, prompt_version: 'candidate_profile_v1' } };
      }
      summary.spent_usd += input || output ? cost(input, output, options) : estimate;
      const recorded = await options.db.record(item.candidate_media_id, outcome);
      if (recorded.status === 'applied') { summary.applied += 1; summary.values += recorded.values; } else summary.unavailable += 1;
      log({ candidate_media_id: item.candidate_media_id, status: recorded.status, values: recorded.values });
    }
    if (!options.execute && summary.pending >= limit) break;
  }
  return finish();
  function finish() { summary.estimated_usd = Math.round(summary.estimated_usd * 10000) / 10000; summary.spent_usd = Math.round(summary.spent_usd * 10000) / 10000; return summary; }
}

function flag(name: string) { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : undefined; }
async function main() {
  const url = process.env.DATABASE_URL; if (!url) throw new Error('Set DATABASE_URL (the owner\'s direct connection).');
  const pg = (await import('pg')).default; const client = new pg.Client({ connectionString: url }); await client.connect();
  try {
    const db: RereadDatabase = {
      async queue(limit, after) { return (await client.query('select eps.profile_reread_queue($1,$2) as items', [limit, after])).rows[0].items as QueueItem[]; },
      async record(mediaId, outcome) { return (await client.query('select eps.profile_record_reread($1,$2::jsonb) as r', [mediaId, JSON.stringify(outcome)])).rows[0].r; },
    };
    const number = (name: string) => flag(name) === undefined ? undefined : Number(flag(name));
    const summary = await rereadProfiles({ db, execute: process.argv.includes('--execute'), maxUsd: number('--max-usd'), limit: number('--limit'),
      inputUsdPerMtok: number('--input-usd-per-mtok'), outputUsdPerMtok: number('--output-usd-per-mtok'),
      model: process.env.OPENAI_EXTRACTION_MODEL, apiKey: process.env.OPENAI_API_KEY, log: line => console.log(JSON.stringify(line)) });
    console.log(JSON.stringify(summary));
  } finally { await client.end(); }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => { console.error(error instanceof Error ? error.message : 'Failed.'); process.exitCode = 1; });
