import assert from 'node:assert/strict';
import test from 'node:test';
import { projectWriteAllowed } from '../../apps/web/components/members/project-access.ts';
import type { Actor } from '../../apps/web/components/api.ts';

// c16: every external person holds workspaces.write (m47 eps.external_capabilities), but central writes only for editor
// and manager memberships, so the screen's edit rights follow the role. Team members keep the capability rule.
const guestCaps = ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.upload', 'cast.write', 'presentations.generate', 'review_links.manage'];
const external: Actor = { id: 'synthetic-guest', name: 'guest@example.invalid', kind: 'external', capabilities: guestCaps };
const team: Actor = { id: 'synthetic-team', name: 'team@example.invalid', kind: 'internal', capabilities: ['projects.read', 'workspaces.read', 'workspaces.write'] };
const access = (role: 'viewer' | 'editor' | 'manager', status: 'active' | 'expired' | 'revoked' | 'none' = 'active') => ({ project_id: 'p', status, role });

test('an external viewer cannot write, an external editor or manager can', () => {
  assert.equal(projectWriteAllowed(external, access('viewer')), false);
  assert.equal(projectWriteAllowed(external, access('editor')), true);
  assert.equal(projectWriteAllowed(external, access('manager')), true);
});

test('an external person is read-only until the role is known, and when the access is no longer active', () => {
  assert.equal(projectWriteAllowed(external, null), false);
  assert.equal(projectWriteAllowed(external, access('editor', 'expired')), false);
  assert.equal(projectWriteAllowed(external, access('editor', 'revoked')), false);
  assert.equal(projectWriteAllowed(external, { project_id: 'p', status: 'none' }), false);
});

test('team members keep the capability rule, with or without an access answer', () => {
  assert.equal(projectWriteAllowed(team, null), true);
  assert.equal(projectWriteAllowed(team, access('viewer')), true);
  assert.equal(projectWriteAllowed({ ...team, capabilities: ['projects.read', 'workspaces.read'] }, null), false);
  assert.equal(projectWriteAllowed({ id: 'legacy', name: 'Legacy fixture actor', capabilities: ['workspaces.write'] }, null), true);
});
