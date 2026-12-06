import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedNext } from '../../apps/web/lib/auth-next';

test('sign-in may return only to /invite or to one exact Claude connection request', () => {
  assert.equal(allowedNext('/invite'), '/invite');
  assert.equal(allowedNext('/oauth/consent?authorization_id=abcdefghijklmnopqrstuvwxyz234567'), '/oauth/consent?authorization_id=abcdefghijklmnopqrstuvwxyz234567');
  for (const bad of ['/home', 'https://evil.example/oauth/consent?authorization_id=abcdefghijklmnopqrstuvwxyz234567',
    '//evil.example/oauth/consent?authorization_id=abcdefghijklmnopqrstuvwxyz234567', '/oauth/consent?authorization_id=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
    '/oauth/consent?authorization_id=abcdefghijklmnopqrstuvwxyz234567&next=https://evil.example', '/oauth/consent?authorization_id=short',
    '/oauth/consent', null, 42]) assert.equal(allowedNext(bad), null, String(bad));
});
