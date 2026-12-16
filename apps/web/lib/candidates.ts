import { DomainError } from '@eps/domain';
import { createCentralCandidates, createCentralCandidateFilters, createCentralFrameExtraction, createCentralCandidateSupport, createCentralCandidatePhotos, createCentralAutoFrames, createCentralCastIntake, readCentralConfig } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

export async function getCandidatesService() {
  if (readRuntimeConfig().adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Cast Library requires the central business connection.', 503);
  const client = await getCentralClient();
  const candidates = await createCentralCandidates(client);
  // c18 Bring in cast: start, photo uploads and batch status (built on first use).
  let intakeService: ReturnType<typeof createCentralCastIntake> | undefined;
  const intake = () => (intakeService ??= createCentralCastIntake(client, readCentralConfig().url));
  type Intake = Awaited<ReturnType<typeof createCentralCastIntake>>;
  return { ...candidates,
    async startCastIntake(...args: Parameters<Intake['startCastIntake']>) { return (await intake()).startCastIntake(...args); },
    async reservePhotoUpload(...args: Parameters<Intake['reservePhotoUpload']>) { return (await intake()).reservePhotoUpload(...args); },
    async getPhotoUpload(...args: Parameters<Intake['getPhotoUpload']>) { return (await intake()).getPhotoUpload(...args); },
    async completePhotoUpload(...args: Parameters<Intake['completePhotoUpload']>) { return (await intake()).completePhotoUpload(...args); },
    async cancelPhotoUpload(...args: Parameters<Intake['cancelPhotoUpload']>) { return (await intake()).cancelPhotoUpload(...args); },
    async reservePhotoUploads(...args: Parameters<Intake['reservePhotoUploads']>) { return (await intake()).reservePhotoUploads(...args); },
    async completePhotoUploads(...args: Parameters<Intake['completePhotoUploads']>) { return (await intake()).completePhotoUploads(...args); },
    async cleanPhotoLeftovers(...args: Parameters<Intake['cleanPhotoLeftovers']>) { return (await intake()).cleanPhotoLeftovers(...args); },
    async photoFingerprintTargets(...args: Parameters<Intake['photoFingerprintTargets']>) { return (await intake()).photoFingerprintTargets(...args); },
    async setPhotoFingerprints(...args: Parameters<Intake['setPhotoFingerprints']>) { return (await intake()).setPhotoFingerprints(...args); },
    async castIntakeStatus(...args: Parameters<Intake['castIntakeStatus']>) { return (await intake()).castIntakeStatus(...args); },
    async createIntakeTicket(...args: Parameters<Intake['createIntakeTicket']>) { return (await intake()).createIntakeTicket(...args); },
    async getIntakeTicket(...args: Parameters<Intake['getIntakeTicket']>) { return (await intake()).getIntakeTicket(...args); },
    async saveIntakeTicket(...args: Parameters<Intake['saveIntakeTicket']>) { return (await intake()).saveIntakeTicket(...args); },
    async suggestCandidateFilters(...args: Parameters<Awaited<ReturnType<typeof createCentralCandidateFilters>>['suggestCandidateFilters']>) {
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
