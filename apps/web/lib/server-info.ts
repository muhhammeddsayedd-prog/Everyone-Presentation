import type { Actor } from '@eps/domain';
import { CENTRAL_CONTRACT } from '@eps/central';
import catalog from '../../../contracts/mcp-tool-catalog.json';

/** Tools per toolset, from the catalog the server serves (parity keeps runtime and catalog equal). */
export function mcpToolCounts(): Record<string, number> {
  // The default toolset (what claude.ai sees) is the journey tools plus find_operations, read_operation and run_operation.
  return { full: catalog.tools.length, default: catalog.tools.filter(tool => (tool as { toolset?: string }).toolset === 'journey').length + 3 };
}

/** Migrations this build relies on, from cycle 11 (m41) on. Versions can land out of order,
 * so deploy parity asks the database which of these are missing rather than comparing "latest".
 * tests/server/server-info.test.ts fails when a new migration file is not listed here. */
export const REQUIRED_MIGRATIONS = [
  '20261204120000', '20261204121000', '20261205120000', '20261205150000', '20261205160000', '20261205170000',
  '20261205180000', '20261205190000', '20261205191000', '20261205200000', '20261206120000', '20261206130000',
  '20261206150000', '20261206160000', '20261206170000', '20261206180000', '20261206190000', '20261206200000',
  '20261206210000', '20261206220000', '20261206221000', '20261206222000', '20261206230000', '20261206231000',
  // Cycle 14: m63 framing errors, m65 export speed/attempts, m66 bulk casting, m67 search age reliability, m68 project labels/client refusals;
  // m69d casting model, m69b specs apply modes, wp_f smart cast search, m69g access scopes, m69 template 1.4.6 (fixed-gap slot grid).
  '20261207100000', '20261207120000', '20261207130000', '20261207140000', '20261207150000', '20261207160000',
  '20261207175000', '20261208100000', '20261208170000', '20261208180000',
  // Package K: wp_k project availability.
  '20261209100000',
  // Package J: background auto frames (one frame-auto.v1 job per tape, auto_picked frames).
  '20261209110000',
  // Cycle 15: m70 guest copies (1.4.5+ guest presentations carry masked copies; review links work again).
  '20261210100000',
  // Cycle 15: m71 template 1.4.7 (position labels in the Final lane only, short smaller names).
  '20261210110000',
  // Cycle 15 (WP3): faster Cast Library search, same results (stored fact text, keys joined once).
  '20261212100000',
  '20261212110000',
  // m73 frame zero: the 0:00 frame of the newest tape is the main picture (library, defaults, default project rows).
  '20261213100000',
  // Cycle 16: m74 guest live media (pictures and videos of live client links pass the Storage policy).
  '20261214100000',
  // Cycle 16: m75 casting_uuid accepts every well-formed UUID (archive ids).
  '20261214110000',
  // m76: the 0:00 frame is each tape's first chosen frame.
  '20261214120000',
  // c17: m77a pg_trgm (better spelling recall), m77 scored cast search with confidence and duplicate groups.
  '20261215100000',
  '20261215110000',
  // c17: m78 Cast Library speed (page rows at once, facet counts in one pass, same responses).
  '20261215120000',
  // c17: m79 a list of names in one call (eps_search_candidates_batch).
  '20261215130000',
  // c17: m80 many profiles and their videos in one call (eps_get_candidates, eps_get_candidates_media).
  '20261215140000',
  // c18: m81 whether the signed-in user's Claude is connected (eps_get_my_claude_connection).
  '20261216100000',
  // c19 (S2): at most 6 searches at once per account; list-search cards carry city and reviewed.
  '20261216190000',
  // c19: m82 light project status (eps_workspace_role_counts, eps_workspace_slide_roster).
  '20261216200000',
  // c19 (S7): other spellings of a name (eps.candidate_name_aliases, eps_add_name_alias), searched like name_ar.
  '20261216210000',
  // c19 S8: m84 MCP call log (timing per call and agent), tool_call_report, created_at on list reads.
  '20261216220000',
  // c19 (S4): m85 face detection claimed with interactive work; pending pictures name their detecting job.
  // Apply after this web release (its reader accepts the new subject key; the reader before c19 does not).
  '20261216230000',
  // c19 (S3b): m86 light status: the summary's counts and the active jobs (eps_workspace_job_counts) in one read each.
  // Either order works: the web falls back to list_jobs without it, and the summary's output does not change.
  '20261217100000',
  // c18: Bring in cast — which batch files the library already holds (eps_cast_intake_lookup, photo hash keys).
  '20261217110000',
  '20261217120000',
  // c18: folder hand-over tickets for Claude's cast-folder script.
  '20261217130000',
  // c18 fix: an unknown ticket reading its targets is RESOURCE_NOT_FOUND (was an empty row).
  '20261217140000',
  // c19: m87 worker queue: recovery examines only running jobs and rejected dispatches (bounded, finishes in ms);
  // apply_frames/apply_candidate claimed ahead of bulk extraction; frames-zero backfill out of the interactive lane.
  // Database-only: the worker in production calls the same functions with the same result shapes.
  '20261217150000',
  // c18: automatic intake — a new person is linked to the profiles they may also be (eps_cast_intake_link_maybe).
  '20261217160000',
  // c18: library intake — Bring in cast from the Cast Library page, no project (the library home workspace).
  '20261217170000',
  // c18 upload speed: photo completion reads Storage's records (no read back), leftovers cleaned, library photo fingerprints.
  '20261217180000',
  // c22 (c15 downloads): m72 private cache of built PowerPoint decks (the app works without it; the cache stays off).
  '20261219100000',
  // c22: m72b export cache guard roles (live with m72).
  '20261220100000',
  // c23: one-time sign-in hand-overs for Studio inside Kylon's window (eps_frame_signin_*).
  '20261223100000',
  // c25: private projects (owner, invites that add colleagues at once, the bell), private folders, notices + admin People page.
  '20261225100000', '20261225110000', '20261225120000',
] as const;

export interface ServerInfo {
  build_sha: string | null;
  contract: string;
  schema: { status: 'ok' | 'missing_migrations' | 'unavailable'; latest: string | null; total: number | null; missing: string[]; required_latest: string };
  tool_counts: Record<string, number>;
}

interface SchemaLevelPort { getSchemaLevel?(actor: Actor, required: readonly string[]): Promise<{ latest: string | null; total: number; missing: string[] }> }

/** Additive `server` block for get_capabilities: what is deployed, against which database level. */
export async function serverInfo(studio: object, actor: Actor, toolCounts: Record<string, number> = mcpToolCounts(),
  env: Record<string, string | undefined> = process.env): Promise<ServerInfo> {
  const sha = env.EPS_BUILD_SHA ?? env.VERCEL_GIT_COMMIT_SHA ?? null;
  const required_latest = REQUIRED_MIGRATIONS[REQUIRED_MIGRATIONS.length - 1];
  let schema: ServerInfo['schema'] = { status: 'unavailable', latest: null, total: null, missing: [], required_latest };
  try {
    const port = studio as SchemaLevelPort;
    if (typeof port.getSchemaLevel === 'function') {
      const level = await port.getSchemaLevel(actor, REQUIRED_MIGRATIONS);
      schema = { status: level.missing.length ? 'missing_migrations' : 'ok', latest: level.latest, total: level.total, missing: level.missing, required_latest };
    }
  } catch { /* A database before m55 has no schema level function; report it as unavailable. */ }
  return { build_sha: sha && /^[0-9a-f]{7,40}$/u.test(sha) ? sha : null, contract: CENTRAL_CONTRACT, schema, tool_counts: toolCounts };
}
