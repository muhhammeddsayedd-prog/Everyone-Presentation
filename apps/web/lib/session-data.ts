import { currentActor } from './session';
import { getStudio } from './studio';
import { readRuntimeConfig } from './config';
import { readCentralConfig, readPrincipalKind, type CentralCapabilities } from '@eps/central';
import { getCentralClient } from './central-client';
import { studioTimeZone } from './studio-time-zone';
import { getUserProfileService } from './user-profile-service';
import { getDisplayPreferencesService } from './user-preferences-service';
import type { DisplayPreferencesOperations, Theme } from '@eps/domain';

/** The signed-in user's saved theme (m57). null when the preferences are unavailable, so the client keeps its local choice. */
export async function sessionPreferences(principalId: string, load: () => Promise<DisplayPreferencesOperations> = getDisplayPreferencesService)
  : Promise<{ theme: Theme; row_version: number } | null> {
  try {
    const saved = await (await load()).getDisplayPreferences({ principal_id: principalId });
    return { theme: saved.theme, row_version: saved.row_version };
  } catch { return null; }
}

/** What the top bar shows for the signed-in user (m51 profile). A missing or unavailable profile keeps the plain name. */
async function profileIdentity(principalId: string) {
  try {
    const profile = await (await getUserProfileService()).getUserProfile({ principal_id: principalId });
    const photo = profile.has_photo ? profile.photo_updated_at : profile.google_picture_url ? 'google' : null;
    return { display_name: profile.display_name ?? undefined, email: profile.email, photo_url: photo ? `/api/v1/me/profile/photo?v=${encodeURIComponent(photo)}` : null };
  } catch { return {}; }
}

/** kind: internal = Team (organisation domain); external = Guest (joined only through invitations, m47). */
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
  // Guests see no Cast Library or Settings (m47). Before m47 everyone signed in is Team.
  const kind = mode === 'supabase' ? await readPrincipalKind(await getCentralClient()) : 'internal';
  const identity = projectSessionIdentity(actor.principal_id, name, capabilities, kind);
  const email = mode === 'supabase' && 'verifiedIdentity' in studio ? studio.verifiedIdentity.email ?? null : null;
  const [profile, preferences] = await Promise.all([profileIdentity(actor.principal_id), sessionPreferences(actor.principal_id)]);
  return { mode, ...identity, actor: { ...identity.actor, ...profile, email: profile.email ?? email }, preferences, actors,
    ...(mode === 'supabase' ? { storage_origin: readCentralConfig(process.env).url } : {}) };
}
