# Decision register

Version 1.0 • 27 October 2026

This file separates confirmed product decisions from implementation defaults and discovery dependencies. Statuses: **Confirmed** (user stated), **Default** (concrete recommendation to build unless discovery requires adaptation), **Discovery** (external fact not yet observed), **Deferred** (intentionally outside v1). Do not convert an unanswered questionnaire item into a confirmed decision. Add new rows with date, reason, affected files and evidence; never erase superseded decisions without history.

## Confirmed product decisions

| ID | Decision | Consequence |
|---|---|---|
| D-001 | Casting first, Selection + Shortlist connected | One workspace; distinct output inclusion rules |
| D-002 | Existing central project required before generation work | No provisional unlinked production workspace |
| D-003 | Project tab supports client logo | Brand asset selected for rendered presentation |
| D-004 | Authorized project/client edits update shared business records | No presentation-only name override feature |
| D-005 | Direct multi-file upload and internal library for initial release | Earlier external Google Drive source idea superseded |
| D-006 | Specs PDF/Word/text; parse then correct | Missing requirements remain editable Needs clarification |
| D-007 | Specs stable; no revision feature | Do not build spec diff/reconciliation manager |
| D-008 | Individual slots for multiple people | Waiter 1/2/3, not undifferentiated headcount |
| D-009 | Reuse historical media unless project requires fresh material | Pin selected source per project candidate |
| D-010 | One candidate per intro video; original information extracted | No automatic multi-person video identity separation |
| D-011 | Up to three clear distinct actual frames; fewer acceptable | No forced front/profile/body pattern; no generated candidate images |
| D-012 | New scanned profiles immediately Unreviewed and reusable | Confirmation later marks Reviewed |
| D-013 | Possible duplicate decision explicit | Attach existing or create new, no automatic identity merge |
| D-014 | Same candidate can be in several roles independently | Assignment-level position/inclusion/notes |
| D-015 | Option initial; zero/one Main, many Backups and Options | Database and transactional enforcement |
| D-016 | Selection all assigned; Shortlist explicit | Position never automatically sets Shortlist |
| D-017 | Missing data and open/undecided slots allowed | Not provided fields and Pending pages |
| D-018 | Confirmed reusable corrections save to shared profile | Display-only shortening is a different edit |
| D-019 | No fact-conflict feature | Normal editing plus technical concurrency protection |
| D-020 | One candidate page per assignment, repeated per slot | App carousel; PDF frames together |
| D-021 | All ten supplied-information fields shown; English labels | Missing values Not provided; no silent omissions |
| D-022 | Long wording flagged and manually edited, optional AI help | No automatic hidden truncation |
| D-023 | Choose audience presets per presentation version | Scope ready versions and sharing by audience |
| D-024 | Link opens newest generated version | Only newest ready in same presentation/output/audience |
| D-025 | Guest bearer links, no sign-in, 30 days | Self-declared name before feedback; company optional |
| D-026 | All external feedback visible to reviewers of same presentation | Internal notes remain private; no audience-private external threads within same series |
| D-027 | Preferences Preferred/Maybe/Not preferred plus comments | Separate from casting decisions; version-specific |
| D-028 | Guest PDF download on by default; switch off per link | Access policy enforced at request |
| D-029 | Shared Everyone library for approved internal casting users | Reuse across projects; shared-fact edits/review producers/designated editors |
| D-030 | English default; Arabic/English/mixed source support | Preserve original transcript; English output |
| D-031 | Batch planning up to 200 videos | Sizing target, not simultaneous jobs/hard file limit |
| D-032 | Existing Supabase; Codex discovers and develops locally | Reuse shared entities; coordinated tested migrations |
| D-033 | OpenAI embedded AI; existing n8n Cloud operations | Separate native worker for unsupported heavy runtime work |
| D-034 | Claude full user-equivalent app operation | No human-only approval for shared-fact confirmation, generation or link management |
| D-035 | Full API/MCP before production | Shared service operations throughout feature development |
| D-036 | Brainstorm first, then documents | This pack now requested; no need further product questionnaire |

## Implementation defaults adopted for this pack

| ID | Default | Rationale / change rule |
|---|---|---|
| A-001 | Next.js/React/TypeScript web/API, separate container worker | Fits chosen integrations; M00 pins supported runtime versions |
| A-002 | Private eps schema and identity-only bindings where needed | Avoid accidental anonymous exposure and duplicated central truth; adapt physical FKs after inspection |
| A-003 | One Casting workspace per canonical project | Matches connected workflow; don't introduce multi-workspace UI without a real need |
| A-004 | Main replacement demotes previous Main to Backup atomically and offers Undo | Maintains max-one rule without deleting candidate |
| A-005 | Role → slot → explicit assignment ordering | Avoid unexpected ordering changes when position changes |
| A-006 | Client logo cover-only by default; every-slide option | Preserves delivered prototype interaction; generated snapshot captures choice |
| A-007 | Thirty-day link expiry measured from creation; generation never renews it | Makes expiry predictable and independent from content updates |
| A-008 | Separate scoped series for each output/audience policy | Prevents internal version leak through external latest link |
| A-009 | Empty specs count gets provisional slot with clarification; no roles gets pending-requirements page | Preserves nonblocking content flow without asserting invented requirements |
| A-010 | No-frame candidate can use honest image placeholder after explicit acknowledgement | Missing content allowed; do not invent imagery or claim successful extraction |
| A-011 | Canonical PDF plus link-scoped guest export variant | Fixed layout/content; guest-specific media authorization works before/after link creation and across browsers |
| A-012 | Hashed fixed-version media grants tied to parent review links | PDF video access honors original version, expiry/revoke without expiring storage URLs |
| A-013 | Existing suitable business hosting/auth reused; vendor choice deferred to discovery | User did not answer hosting question; do not invent approval or replace ecosystem |
| A-014 | Normal upload flow imports historical cast; existing suitable records reused | User did not choose a separate historical import product |
| A-015 | Test intended conversational Claude client and Claude Code when available | Client versions/features/access discovered; not a promised unsupported client |
| A-016 | Archive entities with live/historical references; no automatic cast/video purge | 30 days is review-link expiry, not a media-retention instruction |

## Discovery inputs and how to proceed

| ID | Input not yet observed | Owner/action | If temporarily unavailable |
|---|---|---|---|
| X-001 | Live Supabase schema and migration history | Codex M00 read-only inventory using provided authorized access | Build labelled local synthetic adapter; cannot mark cloud integration verified |
| X-002 | Canonical auth, memberships, capability source | Codex M00 mapping and permission tests | Local actors only; production auth remains blocked |
| X-003 | Existing hosting/CI/CD and worker capacity | Codex M00 environment inventory | Container/local runtime; no unapproved purchase |
| X-004 | Final production logo/font/template assets | Locate available references; use prototype layout contract; log exact asset gaps | Use clearly labelled placeholder fonts/assets locally; cannot claim design fidelity |
| X-005 | Representative specs and English/Arabic/mixed videos | Authorized pilot material for M02/M03/M07 evaluation | Synthetic fixtures for tests, no claimed extraction accuracy |
| X-006 | OpenAI credentials/quotas/models and n8n workflow access | Secure environment setup, real integration proof | Continue deterministic tests; mark real-service checks not run |
| X-007 | Media retention and business backup objectives | Apply existing business policy; record in operations inventory | Archive referenced records, no unrequested destructive purge |
| X-008 | Exact Claude clients/auth capabilities | M07 real connection testing | Complete protocol contract locally; list client-specific blocker |

No questionnaire is needed to settle the product flow. Ask only if a discovered incompatibility requires a consequential business choice that cannot be resolved from this pack or existing ecosystem evidence. Record a proposed solution and completed unaffected work with that request.

## Amendment log

| Date | Change | Status |
|---|---|---|
| 2026-10-27 | Consolidated conversation into BR-001–BR-036 and this register | Documentation complete; implementation not started |
| 2026-10-27 | Resolved external PDF playback lifecycle with link-scoped exports and fixed-version hashed grants | Implementation default, preserves user-requested behavior |
| 2026-10-28 | Installed all 53 supplied Claude skills project-locally for Codex in `.agents/skills/`, retaining originals and SHA256 provenance; project contracts and existing authorization override generic skill instructions | User-requested development setup; app milestones unchanged; see `SKILLS_SETUP.md` and `SKILLS_LOCK.json` |
| 2026-10-28 | Start a new local npm workspace in the supplied pack, preserving all source contracts/assets; initialize Git without a remote | No prior app or Git history existed; authorized implementation |
| 2026-10-28 | Use the explicitly development-only persistent synthetic canonical adapter until the actual central source is identified; deny fixture mode on either production environment signal and staging | Required fallback, never a replacement production database; M01 acceptance remains unverified |
| 2026-10-28 | Pin Node 24.18.0, npm 11.16.0, Next 16.4.3, React 19.3.1 and TypeScript 6.0.3; use ESLint 10 with compatible direct TypeScript/React/Next plugins | Official docs and registry checked; initial TS 7 compiler-API lint incompatibility corrected, no peer override retained |
| 2026-10-28 | Preserve the user's CLI link to `Everyone-Presentation`; inspect only metadata and non-personal service counts read-only | Observed empty business/auth/storage state; no schema/auth/storage mutation |
| 2026-10-28 | Keep canonical-source decision open: identify the existing central database or obtain explicit direction to make this new empty project central | Consequential discovered mismatch; asked the owner while unaffected local work continues; no changed product requirement assumed |
| 2026-10-28 | Treat M02 jobs/provider/document packages as independent preparation until a central transactional repository, service identities and scoped asset operations connect them | Deterministic adapter tests and synthetic binary parsing are distinct from provider and durable DB acceptance |
| 2026-10-28 | Retain session-bearing failed-browser traces under ignored `.local/private-test-traces/`, recording only SHA256/path receipts; disable future network traces | Preserve historical failures without committing development authentication cookies |
| 2026-10-28 | Product owner explicitly confirmed using the inspected empty `Everyone-Presentation` Supabase project as the canonical system | Supersedes the prerequisite to find pre-existing business tables. Establish additive canonical clients/projects/auth membership and one coordinated migration history here; existing-project-before-workspace and all permission/versioning rules still apply. No invented real projects/users or cloud seed/reset. Local schema/role proof precedes cloud migration application. |
| 2026-10-28 | Applied/read back the three reviewed M01 canonical migrations after real local role/RLS and two-session race proof; enabled only the authoritative root migration source, seeds disabled, Vault sync skipped | Authorized new canonical foundation; source hashes and actual cloud receipts in tracking/evidence/cloud-foundation; production app acceptance remains separate |
| 2026-10-28 | Correct managed Auth access through narrow one-way authenticated inheritance and preserve the original migration with two additive forward fixes | Real cloud/local grantability matched; no managed Auth owner/RLS changes; no reverse user-to-owner membership |
| 2026-10-28 | Configure only the localhost development site's canonical127.0.0.1 URL and exact PKCE callback allowlist; preserve confirmation/provider/MFA settings | Exact reviewed two-field diff, applied and read back; no email, auth user or business fixture created |
| 2026-10-28 | Keep dynamic fixture-file access outside Turbopack's source dependency graph; Node24 loads the typed workspace as a server external | A reproducible refresh loop was resolved and actual central anonymous browser/API, build and fixture tests pass; no production serving claim |
| 2026-10-28 | Closed upload sessions return `upload_url:null` and empty transfer headers; only open sessions carry a scoped URL | Corrected OpenAPI, MCP schemas, runtime schema, typed domain and UI guard. Creation replay projects current reservation state; no new transfer credential is minted for closed sessions. Red/green domain and contract checks recorded. |
| 2026-10-28 | Keep the supplied `MANIFEST.json` as historical provenance; package current Git-eligible source into ignored `dist/` with a separate archive manifest | The former recursive packager was unsafe after runtime/private directories were introduced. Explicit private/generated path guards and source-root checks now preserve runtime secrets and the original parent archive. |
| 2026-10-28 | Retain and review twelve intentional authenticated security-definer advisor warnings | Fixed empty search paths, narrow nonlogin/non-BYPASSRLS owner, forced RLS and scoped transaction functions are deliberate. See tracking/evidence/cloud-foundation/security-advisor-review.md; no zero-warning claim. |

| 2026-10-28 | Owner supplied the first Producer email and explicitly requested Dummy Test / Dummy Client | Created only that canonical test pair through bounded reviewed setup; no new email copy is introduced by setup (the unchanged supplied design reference retains its existing business contact). No Auth user, workspace or media was fabricated. Confirmed human sign-in precedes pinned scoped M01 permissions. Finalized setup retries are read-only and preserve later revocations/edits. |
| 2026-10-28 | Apply fifth additive client_logo capability migration and enable the local development process for actual acceptance | Ordinary capability/resource checks remain universal; no actor/MCP bypass. Cloud source/history/ACL readback and local21-stage/three-race proof pass. Hosted Storage acceptance and production remain unverified. |
| 2026-10-28 | Complete the existing bounded Producer setup after actual unique confirmed/signed-in/nonanonymous/nondeleted/nonbanned principal inspection at 14:09Z | Reviewed 14:10Z grant transaction/readback pins that principal to exactly four active M01 capabilities and writable Dummy Test / Dummy Client memberships; no Auth user/workspace/media write. Account readiness is established, while connected Chrome Person1 remains logged out after generic HTTP429 and another-Chrome sign-in is owner-reported. No new account or repeated grant is required for browser recovery. |
| 2026-10-28 | Preserve Auth/rate configuration during connected-profile sign-in recovery and keep live acceptance separate from setup | Read-only 14:17Z metadata exposes only max_frequency=1m0s, not SMTP/project email quota. No Auth/rate setting changed or agent email sent. Auth recovery UX and a safe development logo acceptance probe are under implementation; the probe is not enabled/run, and M01 remains in progress until authenticated UI/Storage evidence exists. Root reports a further n8n MCP-32603 around 14:22Z; sanitized note time is separate from the unavailable exact tool timestamp. |
| 2026-10-28 | Apply coordinated sixth M01 replay-scope fix and seventh private jobs/outbox foundation after actual local proof | Fresh16:56:29Z cloud readback verifies 7 versions, 22 public RPCs/32 routine contracts/16 forced-RLS relations; original five hashes unchanged. Local 23-stage/three-race suite, eleven exact-wait replay controls/denials and 27-stage/six-pair/graceful-PG-restart/fencing proof passed with cleanup. Existing nonempty business/Storage counts and four grants were preserved; no source/provider/service identity or pipeline acceptance. Manual specs persistence remains a rollback candidate, not migration 8. |
| 2026-10-28 | Preserve current advisor findings and owner-reported activity without promoting them to acceptance | Actual 16:57:27Z advisors report 23 WARN: 22 intentional curated authenticated-definer findings plus unresolved auth_leaked_password_protection. Passwordless UI does not establish exemption; official Pro+ availability, entitlement/password-policy gate and unchanged Auth/billing are documented in cloud-processing-foundation/RELEASE_REVIEW. Owner reports working login/project then closed tabs; Person1 last signed out. Aggregate one-workspace/media/upload/object counts do not prove Ready/selected logo or bytes; optional metadata query timed out without retry. Enabled process 30061 probe remains unexecuted against hosted Storage. |
| 2026-10-28 | Rehearse manual specs/role/slot candidate only inside the owned-local rollback harness | Actual 17:13:57Z run passed with exact catalog/all business counts restored, including predating-workspace backfill and silent-write effect regressions. First alias failure/verified rollback remain historical. Candidate is not migration 8, runtime persistence, specs concurrency, source submission, assignment integration, provider or M02 acceptance. Receipt: tracking/evidence/m02/specs-candidate/2026-10-28T17-13-57-335Z-991a6489-rollback.json. |
| 2026-10-28 | Apply eighth additive manual-specs foundation after owned-local races/column-denial proof and sealed exact cloud dry-run/readback | Actual18:21:07Z readback verifies8 versions/31 public RPCs/58 routine contracts/19 forced-RLS relations; original7 hashes, business/Storage counts and workspace versions/branding digest unchanged. One pristine Spec backfilled; no source/role/job/provider invented. Initial local harness failure stays failed; subsequent8-version suites/cleanup passed. Manual editor controlled browser proof remains distinct from hosted UI and real processing. |

| 2026-10-28 | Adopt direct pasted text without a manufactured source asset; document conservative publication authority | Direct text has source_asset_id=null, hashes original UTF8 before LF preparation and uses the same bounded paragraph evidence. Real-file source IDs remain mandatory. SpecSubmit.row_version means Spec.row_version; omission is reserved for a locked pristine initial Spec. Document-preparation companion schema and JobEvent result description now express this seam; public submit is still503 and no callback/source SQL is enabled. For the next service implementation, deny publication when the original requester no longer has live workspaces.write and project-write authority; service identity plus a lease alone is insufficient. This is an adopted conservative implementation default, not a newly confirmed business decision or evidence of enforced callback authority. No user impersonation, new issuer, provider/default model, fake source asset, revision manager or cloud write is introduced. |
| 2026-10-28 | Report the durable status when an asynchronous acceptance reuses an existing job | Additive technical truthfulness amendment: JobAccepted.status accepts the six existing Job statuses instead of forcing queued. A new acknowledgement of existing finished/failed work does not claim a new enqueue; same-key replays may retain the original acknowledgement, and poll_url remains authoritative for current status. OpenAPI, all five self-contained MCP copies and generated runtime schemas stay aligned. The unexecuted pasted-text SpecSubmit candidate remains initial-source plus exact-source/config reuse only, disabled by default. Different-source ordinary correction remains pending immutable internal input retention; this is a partial implementation gate, not a new product restriction or revision-manager feature. |
| 2026-10-28 | Restrict asynchronous Auth eligibility lookup to one private boolean helper | Adopted candidate design after fresh read-only20:16/20:17 cloud catalog proof: managed auth.users has RLS enabled, zero policies and a separate owner; postgres can grant four SELECT columns but cannot grant Auth schema usage, and the existing API owner cannot bypass RLS. A single postgres-owned SECURITY DEFINER UUID-to-boolean helper may read only id/is_anonymous/deleted_at/banned_until through a fixed qualified SELECT, with VOLATILE/empty search_path, no dynamic SQL, locks, writes or JWT/GUC impersonation, and EXEC only for the narrow stage/apply owners. Null/missing/anonymous/deleted/future-banned principals fail. All general job/application functions remain NOLOGIN/non-BYPASS owned; stored requester project/membership/capability checks remain separate and current. No managed Auth policy/owner change, direct worker Auth grant or public/user/service-role execution is introduced. This narrow exception is independently reviewed; candidate runtime proof and exact owner/body/ACL readback are still required before promotion. Evidence: tracking/evidence/m02/provider-access/stage-auth-boundary.json and stage-auth-policies.json. |
| 2026-10-28 | Retain ninth applied release and its exact proof | Migration20261028184145 adds role-only ordering after sealed local races and exact cloud dry-run/apply/readback. Latest19:31 readback verifies9 versions/32 public RPCs/60 routines/19 forced-RLS tables with base/source/order/preferences/workspace digests unchanged. No source job, real role, additional grant or provider activity was fabricated by this release. |
| 2026-10-28 | Continue local container testing and defer hosting | Explicit owner response: continue local testing; choose hosting later. The seven-case pinned-endpoint parser proof and three target-override negatives do not select/deploy an always-on worker. Keep native parser, provider, database and real n8n evidence separate. |
| 2026-10-28 | Preserve initial-source submit/stage SQL as rollback-proven candidates | Actual submit20:10 and complete prepare/extract/apply20:46 rehearsals pass with full catalog/count rollback. Auth eligibility exception is exercised under local cloud-shaped Auth RLS; all failed attempts remain failed. The candidates are outside immutable9 history/manifest, not migration10 or cloud-enabled processing. Persistent composition, races/restart, native/hash parity, retained replacement-source inputs, source form/storage and authenticated dispatcher/worker/WF01 still require implementation/proof. Current Auth checks are not an atomic ban/session-revocation fence. |

| 2026-10-29 | Retain immutable private input per real specs job, distinct from current source and working facts | Ordinary source/config correction rotates the current job; text changes advance source epoch, configuration-only changes do not. Original extraction/role origin IDs remain. Initial auto-apply waits on nonempty/changed facts. No revision-manager or fact-conflict UI added. Exact cached authorized ACK may replay while processing is paused; new intent remains gated. |
| 2026-10-29 | Promote exact reviewed combined core to local migration20261028222030 only | Passed rollback and persisted-schema proofs. The committed migration's conservative ACL-equality failure remains failed; read-only reconciliation verifies exactly17 intended EXEC grants across13 old helpers with old facts/functions retained. No cloud migration or runtime enablement follows. |
| 2026-10-29 | Use the observed internal TRUST route solely for synthetic local DB authorization tests | Socket peer mapping rejects the new local login; original test failed and cleaned before any private bind. Fixed nobody/loopback/narrow LOGIN tests actual ACL/RLS/domain transactions and per-role logs, with credential authentication explicitly false. No HBA/password/Auth change or admin fallback. Production needs separately authenticated service transport. |
| 2026-10-29 | Reject unrepresentable provider strings and catch private JSONB conversion before diagnostics escape | NUL/lone UTF16 yields terminal safe AI_RESULT_INVALID/RESULT_INVALID; valid pairs/Arabic/BOM/newlines remain. JSONB conversion is inside the private error handler; observed controls+synthetic NUL/surrogate log probes pass without raw/hex/base64 marker. No source/provider payload or credential is serialized to receipts. |

| 2026-10-29 | Run the local specs worker outward to real n8n Cloud and the canonical narrow PostgreSQL port | Dedicated WF01 routes metadata-only work orders; PostgreSQL jobs/outbox/leases remain authoritative. Real SCRAM, official CA/hostname verification and private role logging are independently proved. No tunnel/listener/hosting selection, service-role credential, user impersonation or execution-payload retention. HTTP ServiceBearer/MCP acceptance remains separate. |
| 2026-10-29 | Release private original documents and immutable prepared JSON using explicit purpose gates | Additive11/12 preserve earlier migrations/data, support bounded text-rich PDF/DOCX/UTF8 input, separate document verification from logo keys and use short lease-scoped opaque Storage proofs. The worker verifies actual original/derivative bytes. Flags and exact file-executor membership were activated for the authorized integration test; real uploaded-file acceptance remains pending browser access. Legacy DOC and scanned-PDF guidance stays truthful. |
| 2026-10-29 | Replace only an untouched generated requirements draft and retain earlier origins | Source inputs, original extraction IDs and archived role/slot references survive ordinary new-source processing. Manual changes or unknown assignment storage block automatic replacement with INPUT_CHANGED; no revision/conflict product UI is introduced. Live pasted replacement archived three old roles/five slots and published three/five with new origin IDs. |
| 2026-10-29 | Complete the real initial Producer's M02 retry/cancel capability | Read-only inspection established operations.retry was absent rather than inactive. The fixed transaction derived the account from its genuine successful job, required current active project/write access plus four existing M01 grants, and inserted only operations.retry. No Auth identity, membership or existing grant was altered; actual queued cancellation then passed through the app. |

| 2026-10-29 | Admit exact private metadata GET beside body GET under unchanged specs scope | Hosted Storage1.80.2 logs showed object.get_authenticated_info while the old SELECT predicates admitted only body reads. Additive13 changes exactly3 read expressions; actual private file processing and4 ungranted reads now pass. No list/sign/HEAD/write authority added. |
| 2026-10-29 | Retain manual edits when a real late specs result arrives | Actual pending autosave plus OpenAI3152tokens led to INPUT_CHANGED with all existing role/slot IDs and prior origin unchanged. Dummy Test intentionally retains this note and Needs input state; no automatic replacement or conflict/revision product was added. |


| 2026-10-29 | Close M02 by its scoped acceptance matrix; keep external Claude OAuth, restore, endurance and deployment separate | Real scanned PDF OCR/extraction and HTTP claim replay/restart/recovery now supplement earlier text/PDF/DOCX, cancellation and protected-manual proofs. Local official MCP protocol tests do not claim an external Claude client or OAuth release. |
| 2026-10-29 | Honor the explicit second canonical test-project instruction | Created Dummy Reuse Test under the existing Dummy Client, with the existing verified Producer's membership and absent-only cast grants. One synthetic shared candidate is reused in both projects; project availability remains independent. No Auth placeholder was created or revoked grant reactivated. |
| 2026-10-29 | Preserve exact migration17 and reconcile managed Storage catalog differences read-only | Apply dispatched once and history17 exists. Three pre-existing PUBLIC predicates yield nine different effective booleans for new roles versus local rehearsal; explicit ACLs, predicate sources and old-role authority were unchanged. At-apply business preservation and later attested app writes are separate evidence. Never retry the migration to repair a comparison failure. |
| 2026-10-29 | Bound video admission by the observed environment cap without lowering the product target | Global Storage is50MiB while native/DB target remains256MiB. Server options, session capabilities and UI explicitly use the verified current cap; per-purpose limits remain enforced. Existing Ready media reads remain available with uploads disabled and without an upload-limit config. No provider plan/configuration change was made. |
| 2026-10-29 | Permit declared checksum only as an initial source-read expectation, then verify actual bytes | Initial video input may carry the browser declaration while the private capability correctly returns no verified checksum. Only prepare can consume that pair, and both streamed bytes and native result must match before Ready. Strict audio asset references project four identity fields; timing/index metadata stays separate. Original failed jobs remain retained. |
| 2026-10-29 | Reuse only acknowledged clean database connections and preserve expiry checks on every transaction | Healthy COMMIT returns to max2 pool; abort, failure, invalid identity and unknown COMMIT destroy the connection. Finite future role expiry is checked per operation. Idle30s bridges heartbeat20s; connect3s, query/statement limits, TLS/SCRAM, rolelimit4 and300s lifetime remain. This repairs observed churn without claiming endurance or proving every historical timeout's cause. |
| 2026-10-29 | Retry only an identical candidate callback envelope within a bounded acknowledgement budget | At most3 sends within15s, classified transient failures only, same event ID/sequence/payload, conservative lease and cancellation guards. Accept a non-stale duplicate receipt. Exhaustion remains unconfirmed; this helper never repeats native/provider computation. Fixed operation/error diagnostics exclude private values and do not turn missing provider receipts into a zero-billing claim. |

| 2026-10-29 | Complete M03 with separate TUS, supporting-reference and chosen-frame concerns | Byte-offset uploads retain only actor/workspace/purpose-bound metadata; support images/docs have private Ready verification and associations, never AI factual input. Source-backed role chips fill editable search filters and never candidate facts. Local/cloud18 and additive19 preserve prior data and active runtime11. |
| 2026-10-29 | Generate the support verifier inside the DB and encrypt its response to a retained public recipient | Managed SQL/error/explain logging cannot be disabled by the authorized role. Only public recipient/nonce/history enters query text; pgcrypto32-byte generation, encrypted private IPC/HMAC and one-shot checkpoint/recovery avoid literal key SQL or weaker logging/roles. Actual bootstrap4b5ee8d6 and separate support-only activation passed. |
| 2026-10-29 | Correct future non-square-pixel video derivatives and retain immutable old media | Coded800x480/SAR16:15 footage displays16:9. Pinned native image ea6e27d1 yields853x480 future JPEGs with actual PTS. New frame jobs append source derivatives and never silently change project pins/facts/Reviewed; old frames remain retained. Fresh intent after failed/cancelled job creates a new job; same-key replay retains original receipt. |
| 2026-10-29 | Continue independent M04 while leaving M03 semantic acceptance unverified | Nine additional authorized real scans completed after browser close/worker restart; technical grounding/bytes/geometry and app visibility pass. No English-only clip or independent spoken-fact correction key is confirmed. Script counts and provider self-consistency do not establish semantic accuracy or authorize factual Reviewed. |
| 2026-10-29 | Use the dedicated Main operation for every Main transition in M04 | Published AssignmentPatch option/backup applies to non-Main positions; clearing/demoting Main uses set_slot_main with null and audited inverse. Notes/Shortlist/wording may still edit Main. MainUndo is revision-fenced position restoration only; private lifecycle effects do not imply a retirement-restoration API/UI. All current M04 changes are local drafts, no cloud migration. |

## 2026-10-29 - Final support and source checkpoint boundaries

Supporting-file archival uses its own version-only request and returns the published Success acknowledgement at HTTP/MCP boundaries. Internal RPC `{ok:true}` remains private; unsupported reason/deletion fields are rejected, and immutable migrations and permissions are unchanged. The common idempotency-key contract remains16..200 characters.

Retained source evidence exceeds the former512MiB scanner aggregate limit. Keep it intact: source, unique staged blobs and expanded ZIP are each bounded at1GiB; compressed ZIP at128MiB, individual source/blob at64MiB, manifest16MiB and20,000 source files. Preflight Git metadata and sequential bounded payload batches require exact coverage, stable source/index/archive/private inputs and all existing fixed private-value checks. Actual scan result and final Git/archive identity are written under ignored dist only after packaging, avoiding a self-invalidating tracked receipt. Synthetic tests alone do not establish an actual private-value scan pass.


## 2026-10-29 - Casting integration and real visual selection

- Migration20 is the additive canonical assignment/lifecycle release; migration21 adds genuine OpenAI frame selection. Both were applied once and independently read back after local rollback/promotion proof. Keep all old migrations, data, Auth/catalog authority and runtime11 intact; do not rerun historical release helpers against later histories.
- AI visual selection consumes only actual scoped source JPEGs whose bytes, hash, MIME, geometry and lease match canonical metadata. Strict selected-ID/technical-reason output never invents images or demographic/suitability facts. Existing OpenAI Responses SDK7.45.1 and configured gpt-6.1-sol are retained after current official capability review. Native preparation/sampling remains separate. An explicit FRAME_SELECTION_UNAVAILABLE issue means manual choice is needed after provider failure; legitimate fewer picks retain the ordinary INSUFFICIENT_FRAMES outcome. Old native picks remain immutable and receive no retroactive vision credit.
- Retirement preview shows bounded current counts and explicitly warns that the confirmed operation retires all active choices in its role/slot/candidate scope, including choices added after preview. It is informative with sequential revision checks, not an atomic exact-assignment-list contract. Shared library records/media and historical choices remain.
- Unknown browser write outcomes remain sticky through later denial/conflict responses until the same frozen idempotent request is acknowledged. Reload/other writes stay locked; cached ACK can recover the original Main Undo result without duplicating the effect. Retirement and Casting board use this same uncertainty rule.
- A factual Reviewed transition remains separate from technical processing and casting choices. The new live vision profile stays Unreviewed; independent language/fact/full-resolution acceptance remains explicit. Hosting selection and deployment remain deferred.

## 2026-10-29 - Verified review foundation and frozen version handoff

- Exact series output/audience policy/registered template identity defines review and fit. Contextual AI proposes one supplied field; applying it uses the ordinary assignment operation with proposal ID, exact series and full review fingerprint atomically checked under source locks. Lock-only column privileges have restrictive no-write policies. Two-user races, lost response/replay and current authority are distinct proof cases; no frozen migration was edited.
- Registered everyone-casting1.0.0 preserves all ten fixed readable fields and actual frame aspect. Official IBM Plex Sans/Sans Arabic1.1.0 fonts with SIL licenses are bundled; missing General Sans has an explicit development substitution. Renderer/registry/font/brand bytes are frozen for future saved versions.
- Existing Producer's absent presentations.generate grant was completed once from the verified source-job identity, with active membership/Auth checks. Inactive/revoked rows are never reactivated; no Auth identity or worker login was created. WF05 uses a separate dispatch secret; management credentials are excluded from worker and Chromium environments.
- Full-size frame checks, actual downloaded bytes and independently checked two-fact Arabic Reviewed evidence are now closed. Broader labelled real English/mixed semantic evaluation remains unverified. No overall accuracy rate is inferred from two populated facts or same-provider output.
- M05 captures one private immutable renderer snapshot and derives the existing closed public manifest. It compares all three generation guards once at capture, then binds render work to the frozen version/asset inventory and current authority rather than live draft content. Internal canonical PDF/video routes are authenticated and fixed to that version. M06 supplies guest grants later; no fake link/export row is created for internal output.


## 2026-10-30 - Immutable M05 delivery and managed Storage reconciliation

- A generation captures all three current review guards, exact output/audience/template, ordered stable slide IDs, display fields and retained source identities atomically. Later processing binds only that frozen version/current authority, not the mutable draft fingerprint. Retry preserves the version; latest Ready is monotonic.
- Template1.1.0 is separately retained because complete Pending role category/eleven requirements and readable white branding require new immutable bytes. Existing1.0 is not rewritten. General Sans parity remains unclaimed; six pinned licensed IBM assets are an explicit development substitution.
- Trusted application origin is server-owned and frozen into the render configuration. Canonical PDF video URLs are authenticated fixed-version routes, never short-lived Storage URLs or future unknown guest tokens. M06 supplies real parent grants and access-only variants later.
- Render and private manifest artifacts use per-attempt paths and scoped capabilities. Both are independently validated before Ready; committed outputs/originals are pinned through later-stage retry. Same11 narrow runtime operations and existing login remain; no service-role fallback or new worker identity.
- Canonical24 committed once. The original exact readback failures are retained: five additional managed defaults on the NEW bucket required a separate read-only, exact-column reconciliation. Only a comparison copy is normalized; all other expected state remains exact. No migration retry or altered historical seal was used.
- The completed activation's sealed original test is archived before a later fixture-only history isolation fix. Old helper/config/claim are not resealed; historical current_inputs denies changed test source. Current app observers establish later state. Keep this binding distinction visible in future handoffs.
- Three actual Ready downloads and all18 PDF pages are checked, with V1 exact metadata/bytes preserved after V2. Native fidelity does not establish facts. Broader M03 semantic evaluation, independent source-image pixel comparisons, guest/OAuth/restore, clean production console, endurance and hosting remain explicitly separate.


## 2026-10-30 - M06 guest delivery and composed private Storage

- Guest access uses high-entropy bearer exchange, separate self-declared session identity, HttpOnly cookies and current parent checks. Permanent rows store digests. Backend HMAC binds creation/rotation credential admission; encrypted24-hour replay supports exact idempotency without permanent plaintext. No guest receives business credentials.
- Guest exports bind `(version, review_link, template, export_revision)` to the existing frozen snapshot. The twelfth narrow worker operation mints a fixed-version media grant; raw grant stays in memory/the private PDF, not job/outbox/log fields. Failed export retry keeps the frozen version and replaces invalid attempt grants; cancellation remains terminal.
- Additive27 preserves and composes existing restrictive Storage predicates with narrow guest GET/info scope, and adds an acyclic manager-export metadata policy. Actual pre27 NoSuchKey delivery failures are retained; no speculative transport/header fix was applied. Releases25/26/27 and independent preservation readbacks are separate evidence.
- Download-disable stops new preparation/download, while valid previously saved PDF videos keep view access. Actual expiry/extension/revocation/rotation checks now demonstrate these distinctions. A download-only edit omits unchanged expiry to preserve seconds/microseconds. An explicit expiry edit uses the user's entered local time.
- Lifecycle confirmation is in-page with explicit Cancel/Confirm and focus return, preserving rowversion/idempotency/unknown-write fences. Browser transfer checks status, PDF type/signature and size before saving, and shows safe retry errors instead of saving a JSON error body.
- The n8n mapper auto-publication and lexer-boundary failure are retained; one narrow repair of the existing WF03 passed actual authenticated probes and real exports. No unrelated workflow, credential or hosting choice changed.
- Browser file:// policy rejection was respected. Owner manually opened the actual downloaded PDF link; its resulting ordinary HTTP page and original video were then verified. No indirect file serving or extracted-grant navigation was used as a workaround.
- Actual390px guest video/navigation/comment/download is scoped browser evidence. Physical phone-keyboard and manual assistive-technology acceptance remain explicit (AT-054/AT-072); broader M03 labelled semantic evaluation and M07 release/restore/external OAuth remain open. Hosting stays deferred.


## 2026-10-30 - Source transcript accessibility follow-up (implementation in progress)

- Source transcripts belong alongside original-video playback as an on-demand accessibility companion, outside the ten-field candidate slide and PDF composition. This reconciles template62 with110; it does not add a presentation module, factual review, caption claim, source editing or an extra approval workflow. Existing generation publishes its selected spoken introduction plus the companion.
- Future versions must freeze exact original-language source text/known language for the selected original video under version+asset identity. Existing Ready snapshots/PDFs must not acquire current mutable library text through backfill. Guest and PDF-grant reads retain the same current parent/version/asset access checks; internal notes/diagnostics never enter the companion. Implementation/migration/readback and app proof are pending.


## 2026-10-30 - Owner mobile-testing override

The owner explicitly instructed: "We can skip the mobile testing." Further mobile/physical-phone keyboard testing is therefore skipped. Retain the actual390px browser layout, keyboard video playback, role navigation, synthetic comment and saved-byte PDF checks as their original scoped evidence; do not convert them into physical-device acceptance. This instruction does not waive AT-072 manual assistive-technology acceptance or change the hosting deferral.


## 2026-10-30 - Frozen transcript companion implemented and verified in the app

The design above is now implemented by additive28, one guarded apply0794757f and independent readbackf6675f04. Future generation freezes original text/known language under exact retained version/video identity after the existing transcript-hash guard and selected-source lock. The companion is outside renderer snapshots, ten-field candidate slides and PDFs. Source language arrays are captured atomically; no additional pre-review fingerprint claim is made for them. Old Ready versions are not backfilled.

Existing internal/session/PDF-grant video operations return the optional closed companion after current authority checks; no new routes, MCP tools, runtime privileges, caption claim or Producer approval workflow. The text is escaped, original-language and keyboard-revealed. Actual V5 anonymous/internal identities match159codepoints/271UTF8bytes, and actual post28 V4 remains playable/not_captured. An operational private-export helper now uses the agreed ECMAScript whitespace set, preserving valid C1 instead of Python's broader strip; the original application gate and exact two-file correction remain separate evidence.

C was rotated for a fresh QA browser session without changing recipients, permissions or the exact2026-11-29T01:29:33.666060Z expiry. Earlier C PDFs remain saved but their old-generation viewing grants are invalidated as designed. The new V5 export is Ready; native file save is pending owner response. Four earlier actual saved files and18 independent page inspections are unchanged evidence. No clean-production-console, manual screen-reader or new hosting acceptance is inferred.


## 2026-10-30 - Owner-saved V5 PDF acceptance follow-up

The owner confirmed "Saved to Downloads." The actual113628-byte file matches exportd683edb1 hash `f1b17a5decd2d3407b6242d7201154a156f30b1370d9e79d930519a587b5f2eb`. Existing offline tooling validates the frozen V5 content, two exact source-frame bodies and fixed-version annotation; root independently inspected all six pages. This closes the native-save gate, with five byte-verified downloads and24 independently reviewed pages across the first three and fifth exports. The earlier pending-save evidence and fourth byte-only scope remain intact. No new grant navigation/playback or factual confirmation is claimed.

This follow-up changes evidence/documentation only. Preserve278985e source ZIP/checkpoint and its exact scan as the prior frozen package; do not imply these new records are in that archive. M06 remains implemented_unverified for AT-072, phone testing stays waived, M03 broader semantic evaluation stays unverified, and hosting remains deferred.


## 2026-10-30 - M07 continuation with retained acceptance gates

The owner explicitly authorized M07 from the handoff while keeping the manual screen-reader and remaining M03 checks pending, mobile skipped and hosting deferred. This permits independent M07 parity/auth/recovery work without falsely marking prerequisite acceptance verified. No hosting provider, public exposure or deployment is selected or started. Reuse the existing central business identity and coordinated history; local restore tests must use isolated owned databases and objects, never reset/seed canonical targets.


## 2026-10-30 - M07 shared authority, settings and exact additive29

- Supabase OAuth uses supported `openid` for identity, with separate issuer-signed atomic `eps_delegation`. Resource audiences/client/session and fresh capability/session checks enforce delegation at MCP and the shared SQL capability boundary. Existing browser/unrelated-client behavior is preserved. No custom `studio:*` scope, service-role fallback or provider enablement is implied by implementation.
- Initial redirect-only consent responses omit authoritative client/account/scope metadata and therefore fail closed. Same-request uncertain-decision recovery can use only the callback already verified before that decision. Already-consented reconnect remains unsupported until an authoritative provider mechanism is verified; provider trust alone is not an allowlist binding.
- Central Settings owns future template/default timezone, fixed30-day default and read-only configured model projections. Saved timezone reaches capability/session/display; UTC machine values and frozen PDF content remain unchanged. Expiry datetime-local editing retains browser-local conversion and explicit wording.
- Additive29/SHA6531 applied once locally/canonically after exact original-profile rehearsal and independent review. Six dump-profile differences were preserved explicitly, including a real pre-existing PUBLIC schema USAGE grant. No broad ACL normalization, unknown protected-hash exception, historical source rewrite, Auth ownership change or canonical reset was accepted. Old data/configuration/Auth counts/Ready objects and runtime12 remain exact at readback.
- Actual Claude Code compatibility is scoped to synthetic ports and five business calls. Its original exact wire revision was not captured; the later deterministic capture fix is not retroactive proof. Local tiny-file native sizing and SQL/filesystem restore are separate from representative provider cost, hosted Storage, endurance and deployed recovery.
- The final desktop selection has80cases and excludes seven older mixed-width cases. Those narrow checks were inadvertently selected earlier despite the intended skip; their original receipts remain with an explicit scope correction. They confer no new mobile acceptance. Mobile remains skipped, AT-072/M03 pending, hosting deferred.


## 2026-10-30 - Current29 restore and guarded diagnostics

The current synthetic local restore reproduces all16430raw catalogue fields plus4referenced objects/71critical sources.8exact observed dump-profile pairs are reconciled exclusively in owned clones: the original6pairs, Authsessions ACL ordering with identical24expanded privileges, and the new MCPresource CHECK grouping with81Boolean/NULL and36URL edge cases. The existing postgres grant-option entry and dependent column grants are retained. No unknown normalization or original/global-role modification is accepted. Typed OID boundaries, predicate token parsing and post-create cleanup accounting were corrected with preserved RED/failure/source evidence before the passing rehearsal. Two actual DB existence queries are false and all originals/roleOIDs remain exact. This is SQL/filesystem/native proof, not hosted Storage, independent-cluster, deployed or RTO/RPO acceptance.


## 2026-10-30 - M07 live Settings, provider discovery and compatibility follow-up

The owner restored Supabase access and confirmed sign-in. The first Studio tab still lacked a session; an existing regular Studio tab held the verified first Producer identity and was reused through normal UI without extracting credentials. Current explicit settings.manage was absent rather than revoked. Under the existing first-Producer/M07 authorization, one source-reviewed guarded transaction completed that absent capability, with exact target/history/grant/identity/membership guards, actual insert count and independent preservation readback. It is not repeated enrollment or a grant reactivation. The permanent dispatch claim remains. Actual UI writes saved UTC then restored Africa/Cairo at revisions2/3, with two distinct intent/audit records and unchanged Ready content.

Authenticated read-only Supabase dashboard discovery supersedes the signed-out checkpoint: OAuth off, no apps/hooks, SiteURL local3000, one existing auth callback, current ECC P256/previousHS256. DCR/authorization-path settings remain uninspected while disabled. No provider setting, key or client was changed. Installed Claude Code2.1.301 supports preconfigured public-client ID and fixed callback port; proposed local registration is EveryoneStudioLocalM07 with exact http://localhost:3118/callback, S256/openid, no secret, DCR off desired, existing HTTPS issuer and development-only http://127.0.0.1:3000/mcp resource. Do not register guessed IDs, use a public origin, or copy global credentials. Fresh canonical issuer preflight/coordinated30 and provider action-time confirmation precede activation.

Two actual compatibility defects were fixed without weakening authority: optional Supabase client URI/logo metadata may be omitted; complete server-derived action flags apply to both presentation_render and presentation_export. The live Processing failure and subsequent valid25-job response/page render are preserved. No job retry/cancel or protected M02 mutation occurred. The local29 issuer proof adds five pure/nine real-role SQL stages and exact rollback/original/global-role/cleanup proof; it is not live issuance/refresh. Current751 offline tests pass; historical80 desktop tests are not relabelled as a new run. AT-072/M03 remain pending, mobile skipped, hosting deferred.


## 2026-10-30 - App-side OAuth scope and coordinated native issuer30

The owner requested finishing app-side OAuth/MCP and connection/login instructions while retaining Claude Code configuration/login themselves. No client settings, login, token exchange or model call belongs to this agent scope. Existing AT-072 and broader M03 semantic checks stay pending, mobile skipped, hosting/public exposure/deployment deferred.

Actual coordinated30 is now applied once canonically and independently verified. The original local29 remains unchanged; the disposable clone committed30 only for failure/forward-fix and real-role proof, then was removed before its newly created role. The native hook has narrow registry/capability SELECT and AuthAdmin-only execution, preserves ordinary/unregistered claims, and never grants business capabilities itself. Full canonical42-created/8-changed delta, protected state/Ready/Settings/runtime12 and preexisting role identities were read back, with the CLI short-login expiry qualification retained. Frozen source controls and permanent apply claim must not be reused as a later configuration harness.

Provider activation is prepared but unsaved pending required browser action-time confirmation for delegated security-sensitive access: enable OAuth at/oauth/consent with DCR off, create one public EveryoneStudioLocalM07 client using http://localhost:3118/callback and select pg-functions://postgres/eps/mcp_custom_access_token_hook. No actual UUID is invented; after approval it must be independently bound once to http://127.0.0.1:3000/mcp and read back before local OAuth config. Ordinary SiteURL/browser redirect/signing keys stay intact. Generic hook delete/replace can broaden EXECUTE in current upstream Studio and is not an automatic rollback.

The contracted retry acknowledgement now returns202 JobAccepted consistently through HTTP/MCP; unknown or malformed writes retain one original intent. Current755 module tests and focused desktop1 pass, separate from historical80desktop and provider/owner acceptance. Initial no-test selection is not RED evidence. No real job retry/cancel, including protected M02, was performed.


## 2026-10-30 - Controlled Vercel pilot authorized

The owner instructed: "Deploy a controlled Vercel pilot with a working cloud worker. Verify the core app, then finish hosted OAuth/MCP. I will connect Claude myself. Keep existing acceptance checks recorded." This replaces the deferred-hosting/local-only setup objective for a bounded pilot; it does not waive AT-072 or broader M03 semantic checks, reverse the mobile skip, or establish full production acceptance. Local OAuth draft remains unsaved; no invented client ID or local binding is needed before the hosted core proof. Use separate web/worker credentials and a stable exact HTTPS origin. Preserve canonical30/original local29, existing records and protected M02.

## 2026-10-30 - Controlled pilot stays available until stopped

The owner explicitly chose "Keep running until I stop it." The isolated web and
worker pilot therefore use explicit owner-controlled mode without an automatic
deadline. Reserved daemon memory remains billable on the existing Pro account
while running. This changes the pilot duration; it leaves the pending AT-072/M03,
mobile skip, owner Claude setup/login and final production acceptance unchanged.

## 2026-10-31 - Controlled hosted OAuth setup after core proof

Implemented under the owner's existing pilot/OAuth instruction. Actual core9
preceded the six-field Auth update, one manual public client, one resource binding
and the public web OAuth settings. The stable resource is
https://everyone-presentation-pilot.vercel.app/mcp; callback remains
http://localhost:3118/callback and dynamic registration is disabled. Current
owner instructions pin the Studio metadata mirror and openid to avoid the
central issuer's broader scope advertisement. Existing capability grants, signing
keys and ordinary callback list remain preserved within the recorded evidence
boundaries. The owner alone configures and signs in to Claude. Public readiness
and signed-in core checks do not close live issuance/refresh/reconnect, broader
M03, AT-072 or production acceptance. Keep the known redirect-only reconnect
limitation; mobile remains skipped and pilot duration remains owner-controlled.

## 2026-10-31 - Consent correction deployed; owner connection verification pending

The exact reported notice came from the consent page rejecting the opaque
Supabase authorization selector as a UUID, before session/provider access. A
dedicated 32-character base32 selector validator now covers page/input/envelope
and sign-in callback; account/client/request UUID checks remain. The same verified
HttpOnly browser client supplies identity, coordinator RPC and provider calls.
Both full-details and redirect-only responses are checked against authoritative
client/resource/openid/callback/user bindings. Hash-keyed durable claims prevent
competing consuming GETs/decisions; approval and unknown-outcome recovery do not
issue a second consuming GET. Codes/state/tokens are never persisted by this path.

Canonical migration 20261031104603 (SHA0d7b7a75) applied through reviewed V3
controller bec36223: 11-24-21-659878Z apply receipt and two independent readbacks
confirm history32 and all16 security checks; protected M02 status unchanged.
Original local29 is untouched. Private metadata bridge uses existing postgres
SELECT; coordinator has only seven session/registry column grants. No existing
capability, client, hook, signing-key or worker configuration changed.

Earlier release attempts did not apply. Actual HTTP400/42601 proved missing
whitespace produced ::jsonbthen in generated guards before candidate execution.
Full native wire tests reproduced the failure and passed with two spaces added.
The complete corrected transaction then passed an actual hosted rollback check
before the successful apply. Earlier assertions attributing dispatch failure to
grant permissions were too strong: absent grant option is a confirmed source
hazard addressed by the bridge, not the observed dispatch branch. Old claims,
controllers, SQL and receipts stay frozen. Do not replay them.

Current web dpl_CpsHsrG38KcRt2qQzci6CMhD7VSu is Ready and owns the stable pilot
alias. Eight deployed anonymous checks and refreshed signed-in Projects passed.
Provider tracing logs fixed shapes/types/status only; successful authenticated
MCP project reads produce bounded UUID receipts. These receipts prove server
completion, and require the owner-reported client result for client acceptance.
A fresh owner attempt is now requested; initial/full and reconnect/redirect-only
live results and actual Dummy Pilot Test MCP read remain pending. Do not infer
OAuth acceptance from the anonymous checks or signed-in workspace screenshot.

AT-072 and remaining independent M03 semantics stay pending; mobile is skipped.
The controlled pilot remains available until owner stop. Full M07/production
release acceptance remains unverified.

## 2026-10-31 - Coordinator managed-schema namespace correction

The owner's fresh12:45 request used the actual registered direct Code client
f2acafd5-d4b6-4176-b86c-067c57e45ecc and exact localhost3118 callback, openid and
pilot resource. It failed after verified browser session and before native
details, leaving no claim. The old trace retains503, not the underlying RPC text.
Read-only privilege inspection and actual identity-free role-prefix execution
establish42501, permission denied for schema auth. The coordinator lacks schema
USAGE; postgres cannot grant it because it lacks the managed owner's grant option.
This is the confirmed second defect after the earlier opaque-selector correction.

Additive33 uses a private postgres-owned context bridge with unchanged strict
ordinary active-browser/session guard; only the coordinator and postgres can
execute it. Wrappers retain their complete authority/expiry/status/replay checks,
and the own-ledger RLS uses equivalent principal AND session predicates. No
managed Auth grants, role memberships, keys, clients, callback or capabilities
change. Coordinator Auth USAGE remains false. The policy dependency cleanup is
supported by source/synthetic proof, not a separately observed second live error.

Complete local SQL/native-wire proof, hosted rollback and once-only apply with
two independent readbacks passed. History33 and Ready deploymentDeCp now serve
the stable pilot; original local29 and protected M02 remain exact. Expanded
fixed-enum coordinator RPC and MCP-stage traces were verified in real runtime
logs using anonymous negative probes. Tokens, selectors, codes, cookies, private
provider text and client arguments are excluded. Localhost callback/token
exchange are outside Vercel, so final redirect alone never closes those stages.

Owner keeps control of config/sign-in/consent. Fresh owner connection is requested;
authenticated Dummy Pilot Test read AND reconnect remain pending. Existing
AT-072/M03 pending, mobile skip and owner-stop duration remain unchanged.

At13:22:13 the fresh owner request now passed provider full-details200 and both
coordinator calls. An ordinary pending consent-page reload13:23:14 returned the
durable cached response; complete8-event trace has exactly one upstream GET.
Owner approval/read and reconnect remain pending. No agent consent/token call.

## 2026-10-31 - Actual redirect-only reconnect verified

Owner confirmed the first actual client-visible Dummy Pilot Test name/ID, matching
the authenticated get_project receipt. The fresh13:36:07 reconnect returned the
redirect-only native details union with200; coordinator claim/finish/final200
validated the same registered client/callback and native approved outcome. No
approvalPOST was needed. This supersedes the former unsupported-reconnect
limitation with actual provider evidence. Owner reports successful Claude
connection, but no post-reconnect read was present through13:37:10. Final read
requested; keep connection acceptance pending until that actual MCP operation
and owner result agree. Refresh lifecycle/full M07 and retained checks are separate.

## 2026-10-31 - Scoped owner connection accepted

The owner's authenticated post-reconnect get_project response carries request
23c439a1-4869-4228-a3f1-d4a6004ef4f0. Actual server receipt13:40:13.706 matches
that request, expected principal/client and Dummy Pilot Test project UUID. Together
with initial read+owner confirmation and the actual native redirect-only
reconnect, this closes the requested connection check. FullM07, refresh-token
lifecycle, delegated writes, restore/endurance and AT-072/M03 retain their own
pending scopes. Mobile remains skipped; pilot stays running until owner stop.
No new deployment/config/client/permission change or agent consent was needed.

## 2026-10-31 - English display for every speech language

Owner declined further independent English/mixed label collection. Scan and transcribe permitted videos regardless of source language; show English facts and transcripts only. No full app language selector in v1. Preserve original sources, accepted Arabic name/age review and immutable saved versions. New English projection is additive, initially disabled, and failure/legacy absence is explicit without raw-language fallback. This is a product scope clarification, not evidence of multilingual semantic accuracy. Frontend contract coordination is recorded separately.

## 2026-11-02 - Completion release scope confirmed

Users with projects.read and projects.write may create real canonical projects through simple Studio UI, API and MCP. Name and presentation type are required; an authorized existing client is optional. Creator receives only project writer membership. Future types can be selected and saved with a Planned overview; only Casting workflows ship. Workspace creation retains existing permissions. Google Drive and client creation stay deferred. User confirmed Everyone-Presentation GitHub remote and retained stable pilot URL for final production.

## 2026-11-04 - Everyone Film editorial presentation template 1.2.0

Owner supplied `everyone_template_design_kit/` (design.md v1.0, tokens, 56 reference
captures, brand assets) as the authoritative presentation design and asked for a
code-owned, versioned template used by every generation path.

- Registered as `everyone-casting` **1.2.0** (key retained so every existing key check,
  series and RLS path applies), `font_key` `everyone-film-fonts-v1`, 1920×1080.
  1.0.0/1.1.0 renderers and proof rules are unchanged; saved versions keep their template.
- One composer (`compose-casting.ts`) produces an explicit deck model; HTML/PDF, in-app
  preview and PowerPoint all render it. Proof counts come from the same composer and are
  re-derived independently in SQL (`eps.editorial_deck_counts`).
- Casting contract preserved: one detail page per included assignment with all ten
  fields (application extension `cast_detail`), one page per pending slot/role
  (`cast_pending`). Reference compositions added around them: cover, category dividers,
  Main/Backup slot overviews, THANK YOU!. Labels come from `position` only.
- General Sans: official Fontshare TrueType files under ITF FFL 2.0, unmodified, self-hosted
  in this private app and embedded in its PDFs. The repository must stay private; files are
  never offered to third parties as a font. TrueType chosen because Chromium embeds the CFF
  builds as Type3 procedures. Geeza Pro cannot be bundled → IBM Plex Sans Arabic fallback.
- Reference screenshots and client logos from the kit contain real people/brands → local QA
  only, never committed. Repository fixtures are synthetic.
- Every-slide client logo kept as an explicit, documented deviation from the reference.
- PowerPoint is composed on request from the saved version with the caller's own
  permissions (no stored artifact, no new bucket or grant). MCP PowerPoint tool deferred.
- `eps.review_target_context` keeps its 1.1.0 identity (AI wording context only).
- 2026-11-04 release session: MCP `download_version_pptx` builds the PowerPoint under the acting
  user and returns the in-app content route that needs the same signed-in user; no bearer URL,
  stored copy or privileged storage identity (the web tier has none by design).
- Cover separator: HTML/PDF draw the reference's baseline-to-cap stem from the authored `|`
  (78.8 % size, raised 0.193 em); PowerPoint keeps the full-size `|` because it renders
  baseline offsets as reduced superscript.
- Staging for canonical migrations is a replica of the deployed catalogue built from read-only
  schema/role dumps (migrations 30-42 are canonical-admission and cannot replay on a fresh DB).
  The migration pins canonical preimage hashes and asserts postimage hashes.
- The SQL mirror is executable by every `eps.presentation_hash` grantee including its owner
  `eps_review_owner` (owner of security-definer `eps_generate_version`); staging caught the omission.
- Settings default is not changed by migration; a producer selects 1.2.0 after release.

## 2026-11-12 Everyone Film Editorial 1.3.0 is the only template for new series

Owner decisions (2026-11-05 and 2026-11-12): presentations show only provided information, two or three people per slide, using the Everyone Film design kit (`everyone_template_design_kit/`); 1.3.0 is the only template offered across the app.
- Composition: one page per slot, Main/Option/Backup side by side (up to three per page, split evenly); every provided field under each portrait, empty fields omitted; no separate detail page; open slots/roles print Pending pages listing only provided requirements; a slot whose facts cannot fit under the portraits falls back to one person per page.
- Fit attribution: each fit region on a slot page names its own captured slide (`data-fit-source`).
- Database: migration `20261113120000_m13_editorial_template_1_3.sql` registers 1.3.0 (content `1e62d22b…`, fonts `everyone-film-fonts-v1`), adds the independent SQL mirror `eps.editorial_deck_counts_1_3`, admits 1.3.0 in eight gates and takes the candidate field proof from the mirror. Requires m08 and the m08 fit-font fix first. Staging replica (`development/editorial-template/staging/build_staging_1_3.py`) passed; SQL mirror equals the composer on 302 synthetic snapshots.
- Settings default is not changed by the migration; a Studio manager selects 1.3.0 after the release. Existing series and saved versions keep their template; the UI offers only 1.3.0 for new work and lists earlier-template series in Presentations.
- Release order: m08 fit-font fix (`release.py apply-fit`/`readback-fit`) → m13 (`release_1_3.py preflight`/`apply`/`readback`) → worker release → web → Settings default 1.3.0.

## 2026-11-16 Cycle 7 — intake, presentation pictures, scenes, Everyone Film Editorial 1.4.0 (Floward reference)

Owner brief and plan of 2026-11-16 (endpoint: tested release candidate; hosted steps need separate approval).
- **Ordering:** "newest added to the app" = shared candidate `created_at` desc, `id` desc tie-break, keyset cursor v2; project lists use the same person creation time; edits never reorder.
- **Membership:** Add to project is idempotent on the one-active-membership index; concurrent or other-user adds return the existing membership (`already_member`). Removing archives the membership; a later re-add is a new action with a new key; replaying an old key after removal does not re-add (409 `MEMBERSHIP_REMOVED`).
- **Uploads:** processing creates the shared person and the membership; the job result names both and the client resolves the row only after that. Retry is offered only when `eps_retry_job` would accept it (bounded stage budget).
- **Presentation picture:** one per project member, a video frame or an archive/portfolio photo of the same person, with focal-point crop only; initial pin = latest ready introduction + cover photo, else its first selected frame; explicit and intentionally-empty choices are preserved; legacy rows get reviewable repair suggestions, never automatic guesses. Photos enter saved versions only for 1.4.0; a 1.3.0 series explains instead of silently substituting.
- **Scenes:** a role is the canonical character; scene occurrences reference roles (and optionally slots of that role), so all occurrences share casting. Imports create `proposed` scenes/occurrences for review (confirm/reject); confirmed work is never overwritten; names never auto-link characters. Presentation repetition is per occurrence (`deck_placement` auto/repeat/hidden).
- **Template 1.4.0** supersedes, for new 1.4.0 series only, the "all ten fields" / "all provided facts on slides" rules: cast slides show heading, scene/setting/role subtitle, portraits or intentional placeholders, Main/Backup labels where applicable, highlighted notes and page numbers; facts stay in the app. Options continue 1/2/3, 2+2, 3+2, 3+3. Geometry measured from the Floward PDF (within ~1 px). Earlier templates and saved versions keep their rules.
- **Audience:** everyday Review has no Audience control; new ordinary series use the explicitly configured default (Client); no implicit first preset; other contexts are separate series chosen under Share; nothing publishes automatically.
- **Appearance enrichment:** neutral visual observations only, with source media, confidence and review state; never race/ethnicity/nationality/religion/gender identity (also not via "look"); only confirmed/corrected values are searchable; supplied archive labels keep their import provenance; reruns never overwrite confirmed values. Live evaluation (20 people, $0.36 of the $5 authorisation) does not authorise a Library backfill.

## 2026-11-17 Cycle 7 — staging corrections

- Previous-release compatibility: m21 gates seven response builders on the `X-EPS-Contract` request header; requests without it (the previous web/MCP release) get the previous shapes. The current release sends it from every central client. Direct SQL callers get the current shape. Reason: the previous release parses with exact key sets; this keeps rollout and web rollback working (except 1.4.0 presentations, which the previous release cannot show).
- 1.3.0 series with a photo-pinned person and no frames: warning, not blocking — the slide shows no picture exactly as before the release, so existing series keep regenerating. 1.4.0 shows the photo.
- Specs re-import after human decisions (confirmed scene links, casting) stops as needs-attention and changes nothing (v1 has no specs revision manager); before any decision a re-import replaces the machine baseline and proposes again; rejected links are never proposed again.
- Worker runtime login surface must stay exactly the 12 hosted operations: no function in `eps` may be granted to PUBLIC (m20 helpers granted to their owner roles; test `z-compat-runtime`).
- Staging: no isolated hosted resource exists and the worker/hosted web are pinned to production; staging evidence comes from a local stack with the real Supabase service images. A hosted staging needs a Supabase branch (or project), a reviewed `EPS_RELEASE_MODE=staging` allow-list, and staging n8n/Vercel deployments.

## 2026-11-29 Cycle 10 — consistent portrait framing (template 1.4.3, m29)

- Owner request (2026-11-26): every portrait in a casting deck at the same face size and eye line, matching the supplied reference sheets; owner chose the recommended defaults (local face detector in the worker, standard measured from the references, archive photos in the deck left as today).
- House standard: detected face box = 0.34 of the portrait slot height, eye line 0.32 from the top, eyes centred (reference sheets measured 0.30–0.39 and 0.24–0.37). Enlargement up to 3x source pixels onto the 1920x1080 canvas (real introductions are often 800x480 full-length). Limits beyond tolerance are named (close / low_resolution / edge), never hidden by padding or invented pixels.
- Framing is computed by the template (1.4.3 framing.ts) from stored face geometry, so preview, PDF and PowerPoint share one rule; saved versions keep their frozen crops. A person-specific crop (focal + zoom 1–4) always wins over automatic framing; a new picture starts automatic.
- Detector: OpenCV Zoo YuNet 2023mar (MIT), pinned by size and SHA-256, run natively in the sandbox with onnxruntime-node 1.31.1. Technical geometry only: no identity, comparison or appearance attributes. No AI provider or per-image cost.
- AI frame selection prompt v2 puts the frontal head-and-shoulders view first (the default portrait); v1 stays accepted during rollout.
- Migration number m29 (not m26): the cycle 10 candidate-profile branch owns m26–m28; m29 checks for m25b by presence and is rehearsed in either order with m26–m28.
- Studio default is not changed by m29; on staging 1.4.3 is chosen per series because the database is shared with production.
- Staging: no isolated hosted resource exists and the worker/hosted web are pinned to production; staging evidence comes from a local stack with the real Supabase service images. A hosted staging needs a Supabase branch (or project), a reviewed `EPS_RELEASE_MODE=staging` allow-list, and staging n8n/Vercel deployments.

## 2026-11-26 Cycle 10 — candidate profile (C10-001)

Owner decisions; plan in `development/cycle10/candidate-profile/PLAN.md`.

- **Scope:** keep every field group of the profile brainstorm: identity (Arabic name, date of birth or age with an as-of date, nationality, residence, talent type, guardian consent for minors), body measurements (height cm, weight kg, chest/waist/hips/inseam/neck/head cm), clothing sizes with their system (EU and letter by default), appearance, languages with levels and dialects, structured skills and driving, experience, willingness, tape info.
- **Visibility:** slides, PDFs and guest links show only height (in cm). Weight, the other measurements, sizes and willingness are internal; producers and editors see and filter them.
- **Editing:** staff can edit every value, including archive attributes (as staff entries over the unchanged import record). Staff entries always win; AI never overwrites them.
- **Inference rule unchanged:** measurements, sizes, weight and age are never guessed from appearance. They come from what the person says, slate text, or staff. Appearance observations stay suggestions until confirmed.
- **AI:** wider transcript extraction on new uploads; appearance analysis on every upload with an open budget (no spend cap); slate text reading allowed (off by default; the owner expects none in the tapes).
- **Deferred:** the first-time scan of the 8,192 archive videos (6,286 people, estimated $170–400) waits until the owner asks.

## 2026-11-29 Cycle 10 — automatic duplicate merging (m30, owner decisions)

- An upload merges into an existing person automatically only on a strong match: the same video file (sha256) is already on that person, or the casting ID stated in the video is that person's casting ID. A name-only match still goes to a person ("Same person?" on the profile); a face check for name matches is phase 2. Reason: names repeat; a wrong merge mixes two people's data.
- Combined facts: the newest value wins, except a value staff typed by hand or confirmed as Reviewed, which always wins; an empty value never replaces a supplied one; languages/accents combine (unique ignoring case); the casting ID stays the kept person's. Filling a gap on a Reviewed profile changes its facts, so it then needs a fresh confirmation.
- One copy per video file per person: later copies stay stored (saved versions may reference them) but are hidden from the profile, the Library card and project defaults; project picks move to the first copy (same frame times, else the kept choice). No "duplicate" badge in the Library.
- "Link to this profile" (now "Merge into this profile") also combines facts, hides repeat videos and moves archive photos, archive labels and appearance observations. The API/MCP contract is unchanged: an upload that names no person but reports `tape_added` was merged automatically.

## 2026-11-29 — Organisation-domain access (m36)
Owner request: everyone with an @everyone.film address can sign up and sign in. Owner chose "everything except Settings".
- Enrolment happens in the database when Supabase Auth confirms the address (email link or Google); live Auth has `mailer_autoconfirm=false`, so a confirmed address proves ownership. Exact domain only (no subdomains, no look-alikes), not anonymous/deleted/banned.
- Grants: projects.read/write, workspaces.read/write, cast.read/upload/write/review, presentations.generate, review_links.manage, operations.retry. Never settings.manage (table check). Writable membership in every project and client, and in every later one (deferred trigger at commit, after the creator's own membership).
- Existing or revoked rows are never changed or reactivated. Moving the confirmed address off the domain ends enrolment and deactivates only what enrolment added; returning does not re-enrol. To remove a person: set `eps.org_members.active=false` (with ended_at, ended_reason='revoked') and deactivate their grants.
- Config lives in `eps.org_domain_access` (domain, capabilities, active). An enrolment error raises a warning and never blocks sign-in.

## 2026-11-30 Cycle 11 — on-slide editor (C11-001, owner decisions)
Owner request: remove the workspace side panels; every action happens on the slides and shows live. Design reference: the 76 mockups in `Improved Presentation Screenshots/` (main checkout). Built on branch `cycle11/slide-editor` (from `cycle9/latest-design` f6543154) in worktree `EPS-c11-slides`; staging is not touched until the owner approves.
- **Slides:** one slide per slot holds every person on it (Main, Options, Backups) in the current card style, as a grid: one row up to 6, two rows up to 12, three rows up to 18; more continues as "Role (2)". Needs template **1.4.4** (1.4.3 is hash-locked and prints Main|Backup and Options on separate pages). Every card has actions on the slide, including Move → choose a slide.
- **No migrations applied** in this branch. Move = add to the target slot, then remove from the source, as one action with Undo, using existing endpoints. Partial failure is reported, never hidden.
- **Printing 1.4.4** is proven on the local full stack only; the m37 registration and the worker release wait for release approval. The preview URL shows Generate as "available after release".
- **Test site:** a separate Vercel preview alias with real sign-in and live data (test project only). The staging alias never changes in this cycle.
- **Replace fully:** the panel workspace is removed; no classic switch.
- **Modes:** Project · Specs · Cast · Presentation · Share (Candidates + Casting merged into Cast). Every change saves at once with Undo and a change history. Names and captions edit deck wording (`assignments.slide_wording`) by default; facts edit the Cast Library with a warning.
- **Mockup items adapted to existing backend (audit 2026-11-30):** guest feedback is attached to a person's saved slide (`version_slide_id`), so it shows on that card, not as a free-position pin; "Shorten with AI" and a fixed cover date are dropped (no backend; overflow keeps the "shorten the wording" check); "Ask the agent" email and a live Claude cursor are dropped (Claude's changes appear in the change history and toasts); brief source quotes use the extraction `evidence` references.

## 2026-12-02 Cycle 11 — role cast filters (m38, owner decisions)
Owner request: role requirements must decide who can be cast. Plan approved 2026-12-02; built on `cycle11/slide-editor`.
- **Structured requirements only:** who fits is chosen with chips, stored-value dropdowns, whole-number ranges and yes-only checkboxes (`eps.roles.cast_filters`, contract `contracts/role-cast-filters.json`). Shoot dates, location, availability, scenes and instructions are **role notes**: printed, never filtering.
- **Fields v1:** gender, age, playing age, nationality, lookalike, languages, dialects, accents, skill category, driving, sings, voice-over, height, build, hair length/colour/texture, skin tone, willingness (cut hair, shave, travel, water, stunts, hijab on camera).
- **Rule:** OR within a field, AND across fields. **Unknown hides:** a person whose profile lacks a filtered fact does not fit.
- **Nationality and lookalike are filterable for roles** (reverses the m20 "never a search key" rule for role filters only). Matched only against stated/supplied values (`profile nationality`, archive `look`); never inferred.
- **Enforcement with override:** the picker, tray and Library show people who fit by default ("Show everyone (N hidden)"). Assigning someone who does not fit, or adding to the project someone who fits no open role (or not the given slot's role), returns 409 `ROLE_REQUIREMENTS_NOT_MET` unless `override_requirements` is sent after the producer confirms; overrides are recorded with the casting change. Already-assigned people who stop fitting stay, marked "Doesn't fit" in the editor. Uploads are not blocked.
- **Wording:** while a role has filters, its age range, gender, languages, accents and skills lines are derived from them, so templates and saved versions are unchanged.
- **Compatibility:** `cast_filters` is returned only to clients declaring `X-EPS-Contract: 2026-12-cycle11`; older web/MCP releases keep exact shapes.
- **AI specs extraction → filters** (AI proposes values, producer confirms) is approved but **not built yet**.

## 2026-12-02 Cycle 11 — presentation lanes, no step bar (owner decisions)
Owner request: remove the Project / Specs / Cast / Presentation / Share step bar completely; every action is done on the presentation in one workspace; the top shows three presentations instead. Plan approved 2026-12-02; built on `cycle11/slide-editor`.
- **Lanes, widest first:** **Shortlist** = every active assignment; **Selection** = people picked from the Shortlist; **Final** = the picked Main and Backup in each slot. Each lane is its own series with its own versions, downloads, review links and cover note.
- **This reverses the old Selection ⊃ Shortlist.** No data moves: `eps.assignments.shortlist_included` now means "picked for the Selection" (historical name kept, column comment added); people already starred carry over as the Selection. The API/MCP field keeps the name `shortlist_included` with a new description (plan proposed a `selection_included` alias; not added, to keep contracts stable).
- **m39 `20261203120000_m39_presentation_lanes.sql`** (m37 stays reserved for the 1.4.4 registration): widens the output checks to `final`, swaps the snapshot/list rules, adds the Final default title "Final Cast" and the `final` summary count. Replica test 18/18. **Not applied to the cloud**; needs owner release approval. At release, existing live `selection` series keep their saved versions; their next Generate follows the new Selection rule (guest links then show the picked subset).
- **Template 1.4.4 (unregistered):** cover heading "Final Cast." for the Final lane; registry re-pinned (content_sha256 fa226dee…; the earlier 8a250f8d… pin is superseded).
- **Workspace address names the lane:** `/projects/P/casting/W/shortlist|selection|final`. Former step addresses open the user's last lane (`active_output`, now any lane). Lane switch is instant (history.pushState) and keeps the workspace mounted (one undo history).
- **Lane-aware casting:** adding in Selection/Final picks the person (Final adds as Backup by default; positions offered there are Main and Backup); the Shortlist card's star picks for the Selection; taking someone out of the Selection unpicks them, out of Final sets them to Option, and on the Shortlist removes them from the slot (asks first). The Selection/Final picker lists people already on the slot's Shortlist to bring in.
- **Top band:** lane tabs with counts; per lane Generate (sheet), Download (PDF / PowerPoint of the newest ready version), Share (link popup with ReviewLinksPanel; "generate first" when nothing is saved) and a guest-feedback toggle; workspace tools People & uploads, Brief & sources, Project & logos. The series picker, new-series form and output selector are gone (the lane is the output).
- **On the slides:** cover title/client, logos and the lane's cover note; role name (rename/order/requirements); cast cards with a toolbar (position, pick, picture, facts review, guest comments, move, profile, take out); captions; slide notes. The requirements band under the role name is dropped in the combined view (it overlapped the cards); requirements show in the picker, tray and role sheet.

## 2026-12-03 Cycle 12 — Home dashboard and onboarding (owner decisions)
Owner request: audit the home page, plan full onboarding (welcome guide, in-workspace tutorials, ⓘ tips) and a delegated Home dashboard that every sign-in/sign-up lands on, with a Home icon beside the navigation and the house's creative touches. Plan approved 2026-12-03.
- **Landing:** `/`, the auth callback, sign-out, 404 and brand logos go to `/home` (not `/projects`). MCP OAuth consent stays on `/oauth/consent`.
- **Navigation:** Home is the first entry of the existing white navigation pill, a round icon-only button per the owner's reference; the green fill glides to it.
- **Motion exception (second after the sign-in stage):** signature hero only — the DotGrid stage behind the greeting and a single green sweep across the name. Everything else on Home follows the quiet rules (rise, roll, hover).
- **Onboarding storage:** per user in the database (m40 `eps.user_onboarding`, own row only) with API/MCP parity (`get_onboarding`, `update_onboarding`), not localStorage. Guidance only; never an authorization source.
- **Home data:** `get_home_overview` is composed from the acting user's existing reads; a source the user cannot read is unavailable and shows a dash, never zero. Capability for the three new tools: `projects.read`.
- **Base:** branch `cycle12/home` from `cycle11/slide-editor`.

## 2026-12-03 — Template 1.4.4 released; sheets redesign
- **Owner:** Brief & sources chapters open one at a time; the brief upload is a full card; Project & logos is one centred column.
- **Owner approved the full live release:** m37 (1.4.4 registration, `20261203190000`, after the live m40), the worker with 1.4.4, the Studio default 1.4.4 (shared by staging and production), and the slides preview with Generate on.
- **m37b `20261203191000` (approved separately):** EXECUTE on `eps.profile_slide_facts` for `eps_review_stage_owner`. m28 had left the worker's layout check failing since 2026-11-29.

## 2026-12-04 — Slide selection, action bars and Copies
- **Owner:** slides are chosen in the strip and in All pages (click, Ctrl/Cmd click, Shift range); right click opens an icon action bar; two or more chosen slides dock the same bar; "Group into a copy" adds a Copy title slide (title + subtitle, edited on the slide) before the group; a copy opens under the pointer in the strip and stays open after a click; copies can be ungrouped.
- **Owner:** the UI name is **Copy**; the default title is "Copy N" and renumbers itself until renamed. Copies are shared by Shortlist, Selection and Final.
- **Owner:** copies also print in the PDF: migration m41 (copies) and template 1.4.5 (1.4.4 + copy title page; 1.4.4 stays hash-locked). Preview first; the live migration, worker release and default template change need owner approval.
- **Implementation:** a copy prints at its first slide and pulls its slides together there. Move/delete reuse the order, slot retirement and role archive endpoints; deleting spans one role at a time and goes through the retirement review.
- **Owner approved the full release (2026-12-04):** m41 + m41b live (history 84), worker with 1.4.5, Studio default 1.4.5 (shared by staging and production), slides preview. 1.4.5 is the only generation template; earlier series stay readable.

## 2026-12-05 Cycle 12 — Share rebuilt: download anytime, live client link, project invitations, new guest view
Owner spec pasted 2026-12-05 (after the post-build audit); plan approved the same day; built on `cycle12/share-live-invite` from `cycle11/slide-editor` bd3d1ddd. Everything local/replica until the owner approves a release.

**Owner decisions**
- **No Generate for users.** A lane can be downloaded at any time as PDF, PowerPoint or Keynote. Download (lane + format) packages the current draft. The snapshot/render engine stays as an internal "packaging" step; old versions, links and feedback keep working.
- **Live client link.** A link can be created at any point while building and shows the lane's current state; edits appear without a Generate step. Clients never edit content; their actions are Like, Dislike, Comment and Availability on each person. A producer can **hold** a link (freeze a snapshot) and release it.
- **Project invitations** for internal (`@everyone.film`, "Team") and external ("Guest") people, per project, with role viewer / editor / manager and an access end date or **Never**. Only the inviter or a project manager changes or revokes it.
- **Invites are copy-link only this cycle** (owner answer 2026-12-05): the app does not send email; the inviter copies the `/invite/…` link. The invitee signs in with Google or the existing email sign-in link. Invite links expire after 14 days and are single use.
- **External rights** (owner answer 2026-12-05): a limited global capability set plus project membership, not the spec's zero-global-capability model. Externals hold the building capabilities but never `cast.read` (global Cast Library), project/client creation, settings or operations; every project operation already requires an active, unexpired membership, so they act only inside invited projects.
- **New guest view:** fullscreen presentation, the four actions on each person's image, previous/next on desktop, swipe on mobile; must work reliably.

**ASSUMED (owner to confirm)**
- **Availability** = the client asks "Is this person available?"; staff answer Available / Not available / Checking with an optional note; the client sees the answer on that person.
- **Externals and the talent library:** externals see only talent assigned in their invited projects plus talent they upload there; never library search, facets or "add from library".
- **Keynote:** a real `.key` cannot be produced on Linux. "Keynote" downloads a `.pptx` tuned for Keynote (legacy font family names from `tokens.ts` `PPTX_FACES`, no features Keynote drops), named `…-keynote.pptx`; the UI says "Opens in Keynote".
- **Reactions:** guests get Like / Dislike only. Existing rows are not rewritten: `preferred` reads as like, `not_preferred` as dislike, `maybe` shows to staff as "Maybe (old)".
- **Link feedback visibility:** default `private` (guests see only their own link's feedback); `shared` is opt-in per link.
- **Link expiry:** default 30 days, maximum 180 days; "Never" only for `review_links.manage` holders with an explicit confirmation.
- **Person overlay on 1.4.5:** template HTML is hash-locked, so `data-person-key` is added at guest render time (mapped from `data-asset-id`); the template hash does not change.
- **"Unpublished changes"** is replaced by a per-lane "changed since last download" (draft fingerprint vs last package). The column's existing writes stay (shared by many functions); nothing reads it any more.

**OPEN (owner to decide)**
- **`@everyone.film` auto-access to every project (m36):** unchanged; behind the new setting `org_domain_auto_project_access` (default `true` = today's behaviour).
- **PDF video links:** templates 1.4.x put no video links in the PDF (documented in `docs/templates/1.4.1-composition.md`), which conflicts with the AGENTS.md rule that linked original videos are reachable from the PDF. Unchanged this cycle.
- **Guest view style reference:** the owner will provide it; until then the guest view uses the existing tokens and the visual pass is `blocked: style reference`.

**Migrations reserved (local/replica only):** m43 `20261205150000` guest sessions · m44 `20261205160000` person feedback · m45 `20261205170000` live links · m46 `20261205180000` packaging · m47 `20261205190000` invitations · m47b `20261205191000` library isolation + `client_access`.

### 2026-12-05 Cycle 12 Phase 3 — implementation decisions (owner to confirm)
- **PowerPoint and Keynote are built in the web server and streamed**, not in a worker stage. They are built from the saved snapshot on each download, with a hash header and an attachment response.
  - Streaming removes the hosted buffered-response limit, which was the reported failure.
  - Moving the build into the worker needs a new stage across the hash-pinned m05 job pipeline, the worker contract, and an n8n Cloud workflow update (WF03). It is deferred as a separate release item.
  - Until then Claude gets a direct link only for PDF (90 s). PowerPoint and Keynote use the signed-in content route.
- **Keynote option:** the same editable deck with a Keynote file name. The writers already use the legacy family names Keynote resolves, and no feature it drops was found.
- **Overflow and missing media still block a file.** The worker renderer refuses overflowing text (`overflow_count === 0` in the hash-locked render proof). Download lists what blocks it ("2 texts do not fit…"). Other warnings never block.
- **Content-hash reuse is in `eps_generate_version` (m46).** The UI's `package_presentation` and MCP's `generate_version` share it.
- **"Changed since last download"** compares the lane's newest captured version with the workspace draft revision, and shows on the Share button and in the popup. Home and the project list stop showing the old workspace flag, which never cleared. A per-lane signal there needs the workspace summary to carry download revisions (follow-up).
## 2026-12-06 — Hide / Show slides (cycle 11)
- **Owner:** the eye button in the slide action bar and the docked bar for chosen slides becomes Hide/Show. The open eye hides the slide; the closed eye marks it hidden and shows it again. **Open is dropped from the bar** (clicking a slide opens it).
- **Owner:** hidden slides stay in the editor, greyed and marked "Hidden" in the strip, All pages and the canvas, and are left out of the downloaded PDF.
- **Owner:** hiding applies to **all lanes** (Shortlist, Selection and Final), like Copies.
- **Implementation:** m49 adds `eps.slots.hidden` and `eps_set_slots_hidden`, with REST `POST /workspaces/{id}/slides/hidden` and MCP `set_slides_hidden`. Hidden slots are filtered in the review snapshot, so template 1.4.5 is unchanged and saved versions keep what they captured. m49 is local and replica only until the owner approves the live migration.


## 2026-12-06 Cycle 13 — Project overview, "Open project", start steps, Claude prompts (owner decisions)
- The project details panel on /projects says **Open project** and goes to `/projects/:id`. A **double-click** on a folder opens the overview too; it no longer opens, or creates, the workspace. Papers still open their lane. The right-click bar keeps "Resume casting" for started projects.
- **Overview redesign:**
  - The left Project details panel is gone. The title is edited in place (click → input, Enter or blur saves, Esc cancels), and so is the client when one is linked. The project reference is in the ⋯ menu.
  - A hero has the project's **folder**, which opens on arrival with the saved presentations as papers, beside a 2×2 of module tiles: Cast Presentation on, Art Direction, Wardrobe and Storyboard Planned.
  - The presentations show as grid cards. A ready version shows a contact sheet of its saved frames.
  - The members card follows.
- **Members fix:** "End date" was white on white, because `.members-panel` did not remap the dark tokens. The panel now carries `paper-surface`. The select chevron is restored (`background-color` instead of the shorthand). Row tools show on hover or focus, and always on touch.
- **Start steps** at `/projects/:id/start`, a full page (owner answer), with three methods and a "Start with" lane (Selection / Shortlist / Final):
  - **Fully manual:** creates the workspace and opens it with `?open=brief`; the Brief & sources panel opens once.
  - **Partial automated:** creates the workspace, then the breakdown (paste or upload) is read by the existing specs job. Reading progress is shown, and a failure is reported honestly with "Continue by hand". The roles step lists the roles read (RoleEditor, Add role, General requirements), then "Confirm and open the workspace".
    - If the user leaves half way, the workspace and the roles read are kept (owner answer).
  - **Claude:** a card for the Kylon channel, a copyable opening prompt filled with the project, and a "Cheat code prompts" button.
    - The channel link comes from `NEXT_PUBLIC_CLAUDE_CHANNEL_URL` (https only). The owner gives the link later; until then the page says "Channel link not set up yet".
- **Claude prompts panel:** 30 prompts in 7 categories (`components/claude-prompts/prompts.ts`), with search, category chips, tag chips and a copy button per card. `{project}`, `{projectId}` and `{client}` are filled from context.
  - It opens from **? → Claude prompts** on any page and from the Claude step, filtered to "Start a presentation".
  - It is an unmanaged SideSheet at shell level, so it has no minimize.

**Implementation defaults**
- Reading a breakdown needs the casting workspace, because specs live on it. The partial path creates it on the breakdown step and reuses an existing one: one casting workspace per project.
- The prompt catalogue is static in the web app (`components/claude-prompts/prompts.ts`). Prompts ask Claude never to invent facts or images and to wait for confirmation before larger changes.
- Brand full stops in headings are `aria-hidden` spans, so headings keep their plain accessible names.

## 2026-12-06 Cycle 13 — Roles check redesign (owner decisions)
- The start step's roles check shows one role at a time with a role list; the workspace role panel uses the same redesigned editor.
- Requirement suggestions from the brief are one tap; they are never applied automatically.
- Open questions never block: the workspace can be opened at any time, with a reminder of how many roles still have questions.

## 2026-12-06 Cycle 13 — Top bar, Library hub, Profile (owner decisions)
- The navigation pill holds only Projects · Home (icon, centre) · Library. Presentations leaves the nav. Settings is a top-right icon button. Processing moves into the account menu.
- "Library" is a hub for several libraries. Cast Library keeps its name inside it; Wardrobe, Locations, Props and Crew show as planned.
- The Profile page starts from the Google sign-in details and is always editable. It is display-only and never grants anything.
- Implementation default: the profile photo is stored as the server-made 512px metadata-free WebP on the user's own RLS row, not in a storage bucket, so shared storage.objects policies stay unchanged. The original upload is not kept. The Google picture is fetched server-side from googleusercontent.com only.

## 2026-12-06 Cycle 13 — MCP journey layer, phase 0 (owner-approved plan: docs/mcp-journey-layer-plan.md)
- Owner decisions: Everyone uses one Claude Team/Enterprise org, so claude.ai connects with one pre-registered OAuth client (no dynamic registration). Uploads come in by link or a one-time upload page. The full tool set stays reachable through escape-hatch tools. Delegations keep the user's own grants; gates are fixed instead.
- `package_presentation` leaves MCP. It was listed but never routed for MCP; the Download dialog keeps its HTTP route until the single export operation replaces it.
- Successful MCP results also carry their data as JSON text (MCP spec SHOULD), because not every connector host documents reading structuredContent.
- Output checking: strict in tests and CI; lenient in production builds (drift is logged and the data returned with `_meta.eps/contract_warning`), except when an id, `*_id`, `row_version` or `draft_revision` is wrong, which still fails. `MCP_OUTPUT_CHECK=strict|lenient` overrides.
- Annotation policy: `destructiveHint` marks deletes, revokes, archives and overwrites of shared central records (so `update_project` stays destructive). Reversible edits fenced by `row_version` (hold link, hide slides) are not destructive. `get_candidate_facets` is a POST query that changes nothing, so it stays read-only. The audit's three annotation items are therefore unchanged.
- Correction to the audit: `reorder_workspace` in `specs-http.ts` is not dead code. It serves the tool when the casting service is not composed (covered by `casting-mcp.test.ts`).

## 2026-12-06 Cycle 13 — MCP journey layer, phase 1
- Production is promoted from the 2026-11-04 build to the cycle 13 line (folder-invite plus MCP phase 0/1), as approved by the owner ("all of it").
- m52 was applied after m54, out of version order. Deploy parity therefore asks the database which required versions are missing (m55 `eps_schema_level`) rather than comparing "latest".
- Finding: MCP clients cache a tool's outputSchema. A top-level `additionalProperties: false` turns an additive field (here the `server` block of get_capabilities) into a client-side validation error until the client re-lists tools. Journey tools (phase 3) therefore allow additive fields in their output envelopes, and contract changes to existing tools are listed in release notes so connectors can be refreshed.

## 2026-12-06 Cycle 13 — MCP journey layer, phase 2
- claude.ai, Desktop and mobile connect through one pre-registered public PKCE client (`b5c75c25…`, redirect `https://claude.ai/api/mcp/auth_callback`), which the org owner adds in Claude's organization connector settings. No dynamic registration for Studio.
- Consent accepts exactly `openid` or `openid offline_access`, so Claude can keep a refreshable connection. `openid` stays mandatory in every token and session check.
- Accounts without any Studio capability are refused at consent with a clear message, instead of at every MCP call.

## 2026-12-06 Cycle 13 — MCP journey layer, phases 3–6
- Journey tools compose existing operations through the shared dispatcher (`journeyContext`): each step is input-checked, capability-gated and output-validated. There are no separate business rules for MCP. The same operations are served on `/api/v1`.
- Default toolset: journey tools plus `find_operations`, `read_operation` and `run_operation`. `X-EPS-Toolset: full` lists every operation. `MCP_DEFAULT_TOOLSET=full` restores the old default.
- Journey tools leave their output schema out of tools/list. Results stay validated server-side, and clients cannot cache a schema that later rejects an added field.
- Download links are Studio pages bound to the signed-in session, with no HMAC token and no new secret. Only people with access can download.
- Link imports run in the web function (tapes up to 100 MB) with pinned-DNS SSRF guards. Larger tapes use the upload page.
- `generate_version` stays in the full toolset (the default never shows it). Only `package_presentation` left MCP.
- Rate limits are per account and per instance: API 1200/min, MCP 300/min.

## 2026-12-06 Cycle 13 — MCP/API audit and Claude skills
- Claude's guidance lives in installable skills (claude-skills/, one zip per skill), not in the MCP server: the core skill everyone-studio holds the rules (never invent facts or pictures, ask before outward-facing or destructive changes, Reviewed is not casting approval, one idempotency key per intent); task skills cover start, casting, slides, export, sharing, files and the escape hatch. Names in the skills are checked against the catalog by tools/check-claude-skills.mjs; the operation catalog is generated.
- Journey fixes keep behaviour inside existing operations (no migrations). Demoting a Main goes through set_slot_main(null); Final refuses Option; export packaging keys include draft_revision; project_status exposes slots and live_links_readable.
- Permanent database refusals get their own codes and are not retryable; schema failures expose field paths and rules (never values) in details.fields.
- Deferred to owner/product decisions: one-time upload page and candidate photos (migration), idempotency keys on staff pick/availability/hold (migration), share_with_client downloads default versus D-028, capability prechecks on journey tools, merging the three bad-input codes.

## 2026-12-10 Cycle 15 — MCP speed plan (owner decisions)
Plan: `docs/MCP_SPEED_PLAN.md`. The owner answered the 12 open questions in §9:
- Order of work: WP0 → WP1 → WP2 → WP8 → WP3 → WP4 → WP5 → WP6 → WP7.
- **n8n bypass approved.** The routing-only n8n round trip per stage may be skipped when that saves time and full quality is kept. This narrows the AGENTS.md "existing n8n Cloud for orchestration" invariant for those stages only. The job/outbox database stays the source of recoverability, and n8n stays available as a fallback switch.
- Export defaults to the most advanced lane that has people (Final > Shortlist > Selection). `share_with_client` requires `lane`.
- Brief reading: measure `maxOutputTokens`, the timeout and the model on 5 real briefs before tuning anything.
- Search: a stored normalised search text column first; no pg_trgm for now.
- Worker: 2 loops, one of them reserved for interactive jobs. No third VM.
- PowerPoint builds are cached in memory per instance.
- PDF images are scaled down to 2× their print size, after the owner compares a reference deck side by side.
- Keep the integrity check that re-downloads an upload. Skip only the second download within the same process.
- Frame thumbnails: a new asset purpose (migration), low priority.
- The timing harness may create a synthetic project on staging, labelled "zz-perf" and archived afterwards.
- `view_person` starts auto frames only for people in the project who have no frames yet.
Deploys, live migrations, worker releases and skills republishing still each need the owner's go-ahead at release time.

## 2026-12-15 c17 — Cast search fix (owner decisions)
- Base c16/library-frames-preview; branch c17/cast-search-fix. Extension: pg_trgm only (no unaccent); the search must work without it.
- Test database: local Docker replica with a name-only snapshot of the live cast (kept in .local/, deleted at the end).
- Confidence rule: keep 0 confident-wrong; gate = 0 wrong and ≥ 95% right group first. The confident share (47.6%) is reported against the old 30%, not held to 70%.
- Duplicate groups: same folded name + same gender + overlapping age band, or same supplied casting ID; "Different person" profiles never group. possible_duplicate and the duplicate list use the same rule (more profiles flagged: 470 vs 332 on the snapshot, mostly spelling variants).
- Facet counts are made fast by counting in one pass (same results), not by a cache: a cache needs pg_cron or a write from a read call and can go stale.
- 2026-12-15 Part C after the HARs: build C1 (batch reads) and C4 (year-long private immutable image cache); skip C2/C3 (no 429 seen); C6 signed URLs only with owner OK. Photo route keeps its storage-info-before-download check (tested security property).
- 2026-12-15 Part D: owner approved all certain + likely duplicate links (269). Merges go through eps_resolve_candidate_duplicate as an acting staff user, batches ≤50. Undo is a scripted restore of the before-state (there is no unlink function), refusing if rows changed after the merge. Names and aliases review files are not approved.
- 2026-12-15 Live merges recorded under the owner's @everyone.film staff account. 28 links found wrong after apply (group tapes chained different people); undone with the owner's OK, 191 correct links re-applied. Rule: only the direct link to the kept profile classifies a pair.
- 2026-12-15 C6 approved: signed Storage links (6 h) for frames and archive photos; /content routes keep the integrity check for Claude, guests and exports.
- 2026-12-23 c23 Studio inside Kylon (owner: Option 2, keep all security): exact frame-ancestors from settings (app.kylon.io + the window hosts, never `*.kylon.app`); sensitive routes never framed; the window gets its own partitioned cookie set; sign-in via a pop-up and a server-side one-time hand-over (sealed PKCE verifier + code, redeemed once, server-side setSession), never tokens in postMessage/localStorage; "Open in new tab" always offered. Preview first (slides); production unchanged until the owner says so.
