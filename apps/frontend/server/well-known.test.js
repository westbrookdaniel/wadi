import assert from 'node:assert/strict';
import test from 'node:test';
import config from '../next.config.mjs';

test('sends a password manager to the page that changes the password', async () => {
    const redirect = (await config.redirects()).find(({ source }) => source === '/.well-known/change-password');
    assert.equal(redirect.destination, '/settings/account#password');
    assert.ok([302, 303, 307].includes(redirect.statusCode));
});
