import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectStageRouter, SpecsOrchestrationError, n8nRoutingMode, validateSpecsWorkOrder } from '../../apps/worker/src/n8n-orchestrator.ts';
import { readFileSync } from 'node:fs';

// Cycle 15 (WP9, owner-approved bypass): N8N_ROUTING=direct makes the same bound work order in-process.
const envelope = { event_id: '10000000-0000-4000-8000-000000000001', event_type: 'job.stage_ready', contract_version: '1.0', job_id: '20000000-0000-4000-8000-000000000001',
  kind: 'presentation_render', stage: 'render_presentation', input_hash: 'a'.repeat(64), correlation_id: 'c15-direct' } as const;

test('the direct router answers the work order n8n answers, checked by the same validator', async () => {
  const order = await new DirectStageRouter().route(structuredClone(envelope) as never);
  assert.deepEqual(order, { schema_version: '1.0', event_id: envelope.event_id, job_id: envelope.job_id, kind: envelope.kind, stage: envelope.stage,
    input_hash: envelope.input_hash, correlation_id: envelope.correlation_id, workflow_execution_id: `direct:${envelope.event_id}`, handler: 'native.render_presentation' });
  assert.deepEqual(validateSpecsWorkOrder(order, envelope as never), order);
  for (const [kind, stage, handler] of [['specs_extract', 'extract_specs', 'openai.extract_specs'], ['candidate_scan', 'prepare_candidate', 'native.prepare_candidate'], ['frame_extract', 'extract_frames', null]] as const) {
    const routed = await new DirectStageRouter().route({ ...envelope, kind, stage } as never);
    assert.equal(routed.stage, stage); if (handler) assert.equal(routed.handler, handler);
  }
  await assert.rejects(new DirectStageRouter().route({ ...envelope, stage: 'not_a_stage' } as never));
});

test('N8N_ROUTING defaults to n8n, accepts direct, refuses anything else, and reaches the hosted worker', () => {
  assert.equal(n8nRoutingMode(undefined), 'n8n'); assert.equal(n8nRoutingMode(''), 'n8n'); assert.equal(n8nRoutingMode('n8n'), 'n8n'); assert.equal(n8nRoutingMode('direct'), 'direct');
  assert.throws(() => n8nRoutingMode('Direct'), SpecsOrchestrationError);
  assert.throws(() => n8nRoutingMode('off'), SpecsOrchestrationError);
  // The hosted worker passes only listed variables to the daemon.
  assert.match(readFileSync(new URL('../../apps/worker/src/runtime-hosted-config.ts', import.meta.url), 'utf8'), /'N8N_ROUTING'/u);
});
