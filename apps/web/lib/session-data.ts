import { currentActor } from './session';
import { getStudio } from './studio';
import { readRuntimeConfig } from './config';
import { readCentralConfig, readPrincipalKind, type CentralCapabilities } from '@eps/central';
import { getCentralClient } from './central-client';
import { studioTimeZone } from './studio-time-zone';

/** kind: internal = Team (organisation domain); external = Guest (joined only through invitations, m46). */
export function projectSessionIdentity(principalId: string, name: string, capabilities: CentralCapabilities, kind: 'internal' | 'external' = 'internal') {
  return { timezone: studioTimeZone(capabilities.timezone), actor: { id: principalId, name, kind, capabilities: capabilities.capabilities,
    upload_purposes: capabilities.upload_policy.available_purposes, upload_maximum_bytes: capabilities.upload_policy.maximum_file_bytes } };
}

export async function getSessionData() {
  const mode = readRuntimeConfig().adapterMode;
  const actor = await currentActor(false);
  if (mode === 'supabase' && !actor) return { mode, actor: null, actors: [] };
  const studio = await getStudio();
  const actors = mode === 'local_fixture' ? studio.fixtureActors().map(item => ({ id: item.id, name: item.display_name, description: item.role })) : [];
  if (!actor) return { mode, actor: null, actors };
  const capabilities = await studio.getCapabilities(actor);
  const name = mode === 'local_fixture' ? actors.find(item => item.id === actor.principal_id)?.name ?? 'Development user'
    : ('verifiedIdentity' in studio ? studio.verifiedIdentity.email : null) ?? 'Everyone user';
  // Guests see no Cast Library or Settings (m46). Before m46 everyone signed in is Team.
  const kind = mode === 'supabase' ? await readPrincipalKind(await getCentralClient()) : 'internal';
  return { mode, ...projectSessionIdentity(actor.principal_id, name, capabilities, kind), actors,
    ...(mode === 'supabase' ? { storage_origin: readCentralConfig(process.env).url } : {}) };
}
