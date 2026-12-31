const test = require('node:test');
const assert = require('node:assert/strict');
const { teamChangeProblem } = require('../src/admin/admin-team');

const person = (over = {}) => ({ id: 'target', email: 'ada@example.com', adminRole: null, emailVerificationRequired: true, emailVerifiedAt: new Date(), ...over });

test('a verified account can be added, moved between roles and removed', () => {
  assert.equal(teamChangeProblem('me', person(), 'SUPPORT', 1), null);
  assert.equal(teamChangeProblem('me', person({ adminRole: 'SUPPORT' }), 'FINANCE', 1), null);
  assert.equal(teamChangeProblem('me', person({ adminRole: 'FINANCE' }), 'SUPER', 1), null);
  assert.equal(teamChangeProblem('me', person({ adminRole: 'FINANCE' }), null, 1), null);
  // An account from before email verification existed was never asked to verify.
  assert.equal(teamChangeProblem('me', person({ emailVerificationRequired: false, emailVerifiedAt: null }), 'SUPPORT', 1), null);
});
test('nobody changes or removes their own access, whatever the role', () => {
  for (const next of ['SUPPORT', 'FINANCE', 'SUPER', null]) {
    assert.match(teamChangeProblem('target', person({ adminRole: 'SUPER' }), next, 3), /your own admin access/);
  }
});
test('an account that never proved its email cannot be made an administrator', () => {
  assert.match(teamChangeProblem('me', person({ emailVerifiedAt: null }), 'SUPPORT', 1), /has not verified its email/);
  // Someone who is already an administrator is not blocked from a role change by it.
  assert.equal(teamChangeProblem('me', person({ adminRole: 'SUPPORT', emailVerifiedAt: null }), 'FINANCE', 1), null);
});
test('the last super admin cannot be lowered or removed; with two, one can', () => {
  for (const next of ['FINANCE', 'SUPPORT', null]) {
    assert.match(teamChangeProblem('me', person({ adminRole: 'SUPER' }), next, 1), /at least one super admin/);
    assert.equal(teamChangeProblem('me', person({ adminRole: 'SUPER' }), next, 2), null);
  }
});
test('no-op changes, deleted accounts and unknown roles are refused in words', () => {
  assert.match(teamChangeProblem('me', person({ adminRole: 'FINANCE' }), 'FINANCE', 2), /already has the Finance role/);
  assert.match(teamChangeProblem('me', person(), null, 2), /not an administrator/);
  assert.match(teamChangeProblem('me', person({ email: 'deleted_123@accounts.invalid' }), 'SUPPORT', 2), /has been deleted/);
  assert.match(teamChangeProblem('me', person(), 'OWNER', 2), /Choose a role/);
});
