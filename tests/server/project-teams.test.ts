import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, parseTeamProjectIds, personDisplayName, personInitials, personProfileDto, projectTeamDto, projectTeamsDto, teamFaces,
  type Actor, type PersonProfile, type ProjectTeam, type ProjectTeamOperations, type TeamPerson } from '@eps/domain';
import { handleProjectTeamsRequest, isProjectTeamsRoute } from '../../apps/web/lib/project-teams-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic people only (m53: project teams on the folders, other people's profiles view only).
const actor: Actor = { principal_id: 'c5300000-0000-4000-8000-0000000000a1' };
const P = 'c5300000-0000-4000-8000-0000000000b1';
const person = (n: number, extra: Partial<TeamPerson> = {}): TeamPerson => ({ principal_id: `c5300000-0000-4000-8000-00000000000${n}`, name: `Synthetic ${n}`, has_photo: false, photo_version: null, ...extra });
const team = (count: number, creator = true): ProjectTeam => {
  const members = Array.from({ length: count }, (_, i) => person(i + 1));
  return { project_id: P, creator: creator ? members[0] ?? null : null, members, total: count };
};
const profile = (extra: Partial<PersonProfile> = {}): PersonProfile => ({ principal_id: person(2).principal_id, is_self: false, display_name: 'Sam', full_name: 'Synthetic Two',
  job_title: 'Stylist', department: 'Wardrobe', phone: '+20 100 000 0000', location: 'Cairo', bio: 'Hello', email: 'two@example.test', has_photo: true,
  photo_version: '20261206100000000000', google_picture_url: null, ...extra });

test('faces: two or fewer people show each face; more show the creator and a count of the others', () => {
  assert.deepEqual(teamFaces(team(1)).faces.map(p => p.name), ['Synthetic 1']);
  const two = teamFaces(team(2)); assert.equal(two.faces.length, 2); assert.equal(two.moreCount, 0);
  const five = teamFaces(team(5));
  assert.deepEqual(five.faces.map(p => p.name), ['Synthetic 1']); assert.equal(five.moreCount, 4); assert.equal(five.more.length, 4);
  // Older projects without a recorded creator lead with the first member.
  const noCreator = teamFaces(team(3, false)); assert.equal(noCreator.faces[0].name, 'Synthetic 1'); assert.equal(noCreator.moreCount, 2);
  // More people than listed (the list holds 50): the count follows the total.
  assert.equal(teamFaces({ ...team(3), total: 80 }).moreCount, 79);
  assert.deepEqual(teamFaces(team(0)), { faces: [], more: [], moreCount: 0 });
});

test('names and initials', () => {
  assert.equal(personInitials('Synthetic Casting Producer'), 'SP'); assert.equal(personInitials('sam'), 'S'); assert.equal(personInitials('  '), '?');
  assert.equal(personDisplayName({ display_name: null, full_name: null, email: 'someone@example.test' }), 'someone');
  assert.equal(personDisplayName({ display_name: null, full_name: 'Full Name', email: null }), 'Full Name');
});

test('DTOs: teams and profiles are checked against their contract', () => {
  assert.deepEqual(projectTeamDto(team(2)), team(2));
  assert.throws(() => projectTeamDto({ ...team(2), creator: person(2) }), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
  assert.throws(() => projectTeamDto({ ...team(2), total: 1 }), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
  assert.throws(() => projectTeamDto({ ...team(1), members: [person(1, { has_photo: false, photo_version: 'google' })] }), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
  assert.throws(() => projectTeamsDto([team(1)], ['c5300000-0000-4000-8000-0000000000ff']), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
  assert.deepEqual(personProfileDto(profile()), profile());
  assert.throws(() => personProfileDto({ ...profile(), extra: 1 }), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
  assert.throws(() => personProfileDto(profile(), person(3).principal_id), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
  assert.throws(() => personProfileDto(profile({ google_picture_url: 'https://evil.example.test/a.png' })), (e: DomainError) => e.code === 'CENTRAL_RESPONSE_INVALID');
});

test('project_ids: 1 to 100 distinct ids', () => {
  assert.deepEqual(parseTeamProjectIds('a, b,a'), ['a', 'b']);
  for (const bad of [null, '', ',', Array.from({ length: 101 }, (_, i) => `p${i}`).join(','), 'a b']) assert.throws(() => parseTeamProjectIds(bad), (e: DomainError) => e.code === 'INVALID_REQUEST');
});

function operations(calls: string[] = []): ProjectTeamOperations {
  return {
    async listProjectTeams(_actor, ids) { calls.push(`list:${ids.join(',')}`); return ids.includes(P) ? [team(3)] : []; },
    async getPersonProfile(_actor, id) {
      calls.push(`profile:${id}`);
      if (id === person(2).principal_id) return profile();
      if (id === person(3).principal_id) return profile({ principal_id: id, has_photo: true, photo_version: 'google', google_picture_url: 'https://lh3.googleusercontent.com/a/synthetic=s96-c' });
      throw new DomainError('PERSON_NOT_FOUND', 'This profile is not available.', 404);
    },
    async getPersonProfilePhoto(_actor, id) { return id === person(2).principal_id ? { bytes: Uint8Array.from([82, 73, 70, 70]), photo_updated_at: '2026-12-06T10:00:00Z' } : null; },
  };
}

test('HTTP: list teams, read a profile and stream the photo (own photo, then the Google picture)', async () => {
  const calls: string[] = [];
  const call = (url: string, method = 'GET') => {
    const parsed = new URL(`http://studio.test/api/v1${url}`);
    return handleProjectTeamsRequest(new Request(parsed, { method }), parsed.pathname.split('/').filter(Boolean).slice(2), actor, operations(calls), { requestId: 'req-teams' },
      async () => Uint8Array.from([1, 2, 3]));
  };
  assert.ok(isProjectTeamsRoute(['project-teams'])); assert.ok(isProjectTeamsRoute(['people', 'x', 'profile', 'photo'])); assert.ok(!isProjectTeamsRoute(['people', 'x']));
  const list = await call(`/project-teams?project_ids=${P},other`);
  assert.equal(list.status, 200); assert.equal((await list.json()).data[0].total, 3); assert.equal(calls[0], `list:${P},other`);
  assert.equal((await call('/project-teams')).status, 400);
  assert.equal((await call(`/project-teams?project_ids=${P}&x=1`)).status, 400);
  const read = await call(`/people/${person(2).principal_id}/profile`);
  assert.equal(read.status, 200); assert.equal((await read.json()).data.phone, '+20 100 000 0000');
  assert.equal((await call(`/people/${person(9).principal_id}/profile`)).status, 404);
  const own = await call(`/people/${person(2).principal_id}/profile/photo?v=20261206100000000000`);
  assert.equal(own.status, 200); assert.equal(own.headers.get('content-type'), 'image/webp'); assert.deepEqual([...new Uint8Array(await own.arrayBuffer())], [82, 73, 70, 70]);
  const google = await call(`/people/${person(3).principal_id}/profile/photo?v=google`);
  assert.equal(google.status, 200); assert.deepEqual([...new Uint8Array(await google.arrayBuffer())], [1, 2, 3]);
  assert.equal((await call(`/people/${person(2).principal_id}/profile/photo?size=1`)).status, 400);
  assert.equal((await call(`/people/${person(2).principal_id}/profile`, 'PATCH')).status, 405);
});

test('MCP: list_project_teams and get_person_profile use the same operations', async () => {
  const names = implementedMcpTools().map(tool => tool.name);
  for (const name of ['list_project_teams', 'get_person_profile']) assert.ok(names.includes(name), name);
  const services = { studio: syntheticMcpStudio(actor.principal_id), teams: operations() } as unknown as McpServices;
  const teams = await invokeMcpTool('list_project_teams', { project_ids: P }, actor, services);
  assert.equal(teams.isError, undefined, JSON.stringify(teams.structuredContent));
  assert.equal((teams.structuredContent as { data: ProjectTeam[] }).data[0].creator?.name, 'Synthetic 1');
  const read = await invokeMcpTool('get_person_profile', { principal_id: person(2).principal_id }, actor, services);
  assert.equal(read.isError, undefined, JSON.stringify(read.structuredContent));
  assert.equal((read.structuredContent as { data: PersonProfile }).data.email, 'two@example.test');
  const hidden = await invokeMcpTool('get_person_profile', { principal_id: person(9).principal_id }, actor, services);
  assert.equal(hidden.isError, true);
  const missing = await invokeMcpTool('list_project_teams', { project_ids: P }, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(missing.isError, true);
});
