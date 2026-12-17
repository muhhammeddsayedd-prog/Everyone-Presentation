import assert from 'node:assert/strict';
import test from 'node:test';
import { CLAUDE_LATER_TIP, profileComplete, TOUR_STEPS, welcomePlan, type ProfileFacts } from '../../apps/web/components/onboarding/welcome-plan';

// Owner 2026-12-16: setup first (profile required, Claude or Later), then the tour. Synthetic values only.
const full: ProfileFacts = { is_prefilled: false, display_name: 'Sam', full_name: 'Sam Example', job_title: 'Casting producer', department: 'Casting' };
const base = { welcomeCompleted: false, profile: null, guest: false, connection: 'not-connected' as const, dismissedTips: [] as string[] };

test('a profile is complete only once saved with every required field', () => {
  assert.equal(profileComplete(full), true);
  assert.equal(profileComplete(null), false);
  assert.equal(profileComplete({ ...full, is_prefilled: true }), false, 'filled from Google but never confirmed');
  for (const field of ['display_name', 'full_name', 'job_title', 'department'] as const) {
    assert.equal(profileComplete({ ...full, [field]: null }), false, field);
    assert.equal(profileComplete({ ...full, [field]: '   ' }), false, field);
  }
});

test('first visit: You, then Claude, then the tour', () => {
  assert.deepEqual(welcomePlan(base), { open: true, steps: ['you', 'claude', ...TOUR_STEPS] });
  assert.deepEqual(welcomePlan({ ...base, connection: 'unknown' }).steps, ['you', 'claude', ...TOUR_STEPS]);
  assert.deepEqual(welcomePlan({ ...base, connection: 'connected' }).steps, ['you', ...TOUR_STEPS], 'already connected: nothing to ask');
  assert.deepEqual(welcomePlan({ ...base, profile: full }).steps[0], 'you', 'the first run always confirms the profile');
});

test('guests never get the Claude step or the Claude slide', () => {
  assert.deepEqual(welcomePlan({ ...base, guest: true }).steps, ['you', 'welcome', 'flow', 'lanes', 'share']);
  assert.deepEqual(welcomePlan({ ...base, guest: true, replay: true }).steps, ['you', 'welcome', 'flow', 'lanes', 'share']);
  assert.deepEqual(welcomePlan({ ...base, guest: true, welcomeCompleted: true, profile: full }), { open: false, steps: [] });
});

test('later visits open only for what is missing, and only when sure', () => {
  const done = { ...base, welcomeCompleted: true, profile: full };
  assert.deepEqual(welcomePlan({ ...done, connection: 'connected' }), { open: false, steps: [] });
  assert.deepEqual(welcomePlan(done), { open: true, steps: ['claude'] });
  assert.deepEqual(welcomePlan({ ...done, dismissedTips: [CLAUDE_LATER_TIP] }), { open: false, steps: [] }, 'Later is respected');
  assert.deepEqual(welcomePlan({ ...done, connection: 'unknown' }), { open: false, steps: [] }, 'no nagging when the Studio cannot check');
  assert.deepEqual(welcomePlan({ ...done, connection: 'loading' }), { open: false, steps: [] });
  assert.deepEqual(welcomePlan({ ...done, profile: { ...full, job_title: null }, connection: 'connected' }), { open: true, steps: ['you'] });
  assert.deepEqual(welcomePlan({ ...done, profile: { ...full, is_prefilled: true } }), { open: true, steps: ['you', 'claude'] });
});

test('a profile the Studio cannot read never blocks the guide', () => {
  assert.deepEqual(welcomePlan({ ...base, profile: 'unavailable' }).steps, ['claude', ...TOUR_STEPS]);
  assert.deepEqual(welcomePlan({ ...base, profile: 'unavailable', welcomeCompleted: true, connection: 'connected' }), { open: false, steps: [] });
  assert.deepEqual(welcomePlan({ ...base, profile: 'unavailable', replay: true }).steps, ['claude', ...TOUR_STEPS]);
});

test('Help → Welcome guide replays every step', () => {
  assert.deepEqual(welcomePlan({ ...base, welcomeCompleted: true, profile: full, connection: 'connected', replay: true }).steps, ['you', 'claude', ...TOUR_STEPS]);
});
