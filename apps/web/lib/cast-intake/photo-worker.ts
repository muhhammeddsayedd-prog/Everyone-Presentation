// c18 upload speed: photos are decoded, resized and hashed off the page's main thread (a dedicated worker per slot).
import { photoHash, preparePhoto } from './fingerprint';

type Request = { id: number; kind: 'prepare'; file: Blob } | { id: number; kind: 'hash'; file: Blob };
const scope = self as unknown as { onmessage: ((event: MessageEvent<Request>) => void) | null; postMessage(message: unknown): void };
scope.onmessage = async event => {
  const { id, kind, file } = event.data;
  try {
    if (kind === 'prepare') scope.postMessage({ id, ok: true, value: await preparePhoto(file) });
    else scope.postMessage({ id, ok: true, value: await photoHash(file) });
  } catch (error) { scope.postMessage({ id, ok: false, message: error instanceof Error ? error.message : 'This photo could not be prepared.' }); }
};
