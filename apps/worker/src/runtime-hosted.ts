import { holdHostedWorker, hostedWorkerEnvironment, waitForNativeIdle } from './runtime-hosted-config.ts';
import { assertNativeSandboxIdle, nativeImageIdentity, nativeSandboxCleanupUnconfirmed, nativeSandboxOutstanding, nativeSandboxConfiguration, nativeSandboxSourceIdentity } from './native-sandbox.ts';
import { startSpecsWorker } from './runtime-main.ts';

// No private file is baked, loaded or accepted as an argument. Keep the OIDC
// token file in the credentialed daemon; SDK reads it afresh for scoped auth.
async function main() {
  if (process.platform !== 'linux' || process.argv.length !== 2 || !/^v24\./u.test(process.version)) throw new Error('HOSTED_WORKER_CONFIGURATION_INVALID');
  const environment = hostedWorkerEnvironment(process.env);
  for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, environment);
  const native = nativeSandboxConfiguration(); if (!native) throw new Error('HOSTED_WORKER_CONFIGURATION_INVALID');
  // A restart never adopts/resumes a VM left by a prior process. Owner must
  // reconcile its exact identity before a fresh credentialed poller may start.
  await assertNativeSandboxIdle();
  process.stdout.write(JSON.stringify({ event: 'hosted_worker_source_identity', ...nativeSandboxSourceIdentity() }) + '\n');
  for (const key of ['EPS_MEDIA_IMAGE_ID', 'EPS_FRAME_IMAGE_ID', 'EPS_PDF_RASTER_IMAGE_ID', 'EPS_PORTRAIT_IMAGE_ID']) process.env[key] = nativeImageIdentity(native);
  // Portrait framing (native face detection, no provider) is always available hosted; the live switch is
  // eps.portrait_framing_config.enabled, which also freezes this native image into every framing job.
  process.env.EPS_PORTRAIT_FRAMING_ENABLED = 'true';
  const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
  const checkExpiry = () => { const remaining = Date.parse(environment.EPS_PILOT_EXPIRES_AT) - Date.now(); if (remaining <= 0) { process.stdout.write('{"event":"hosted_worker_pilot_expired"}\n'); controller.abort(); } else timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647)); };
  if (environment.EPS_RELEASE_MODE === 'controlled_pilot' && environment.EPS_PILOT_OWNER_CONTROLLED !== 'true') checkExpiry();
  try {
    await startSpecsWorker({ signal: controller.signal });
    if (nativeSandboxCleanupUnconfirmed()) {
      process.stderr.write('{"event":"hosted_worker_paused","code":"NATIVE_CLEANUP_UNCONFIRMED"}\n');
      // c22: the pause used to last until a person restarted the daemon, even when the VM was already gone (2026-12-20).
      // Once no VM of ours is listed, exit so the platform starts a fresh process, whose start makes the same check.
      const released = new AbortController(); const until = AbortSignal.any([controller.signal, released.signal]);
      const idle = waitForNativeIdle(until, nativeSandboxOutstanding).then(found => {
        if (!found) return; process.stderr.write('{"event":"hosted_worker_restarting","code":"NATIVE_IDLE_CONFIRMED"}\n'); process.exitCode = 75; released.abort();
      });
      await holdHostedWorker(until); released.abort(); await idle;
    }
  } finally { clearTimeout(timer); }
}
// 75 = idle confirmed after a pause: leave even if a handle lingers, so the platform starts a fresh, re-checked process.
main().then(() => { if (process.exitCode === 75) process.exit(75); }).catch(() => { process.stderr.write('{"event":"hosted_worker_unconfirmed"}\n'); process.exitCode = 1; });
