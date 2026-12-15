import { DomainError } from '@eps/domain';
import { createCentralCandidates, createCentralCandidateFilters, createCentralFrameExtraction, createCentralCandidateSupport, createCentralCandidatePhotos, createCentralAutoFrames, readCentralConfig } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

export async function getCandidatesService() {
  if (readRuntimeConfig().adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Cast Library requires the central business connection.', 503);
  const client = await getCentralClient();
  const candidates = await createCentralCandidates(client);
  return { ...candidates, async suggestCandidateFilters(...args: Parameters<Awaited<ReturnType<typeof createCentralCandidateFilters>>['suggestCandidateFilters']>) {
    return (await createCentralCandidateFilters(client)).suggestCandidateFilters(...args);
  }, async extractCandidateFrames(...args: Parameters<Awaited<ReturnType<typeof createCentralFrameExtraction>>['extractCandidateFrames']>) {
    return (await createCentralFrameExtraction(client)).extractCandidateFrames(...args);
  }, async requestAutoFrames(...args: Parameters<Awaited<ReturnType<typeof createCentralAutoFrames>>['requestAutoFrames']>) {
    return (await createCentralAutoFrames(client)).requestAutoFrames(...args);
  }, async listCandidateSupport(...args: Parameters<Awaited<ReturnType<typeof createCentralCandidateSupport>>['listCandidateSupport']>) {
    return (await createCentralCandidateSupport(client)).listCandidateSupport(...args);
  }, async archiveCandidateSupport(...args: Parameters<Awaited<ReturnType<typeof createCentralCandidateSupport>>['archiveCandidateSupport']>) {
    return (await createCentralCandidateSupport(client)).archiveCandidateSupport(...args);
  }, async listCandidatePhotos(...args: Parameters<Awaited<ReturnType<typeof createCentralCandidatePhotos>>['listCandidatePhotos']>) {
    return (await createCentralCandidatePhotos(client)).listCandidatePhotos(...args);
  }, async getCandidatePhotoContent(...args: Parameters<Awaited<ReturnType<typeof createCentralCandidatePhotos>>['getCandidatePhotoContent']>) {
    return (await createCentralCandidatePhotos(client)).getCandidatePhotoContent(...args);
  }, async signCandidatePhotos(actor: Parameters<Awaited<ReturnType<typeof createCentralCandidatePhotos>>['signCandidatePhotos']>[0], ids: readonly string[]) {
    return (await createCentralCandidatePhotos(client)).signCandidatePhotos(actor, ids, readCentralConfig().url);
  } };
}
