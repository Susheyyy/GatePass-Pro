const { test } = require('node:test');
const assert = require('node:assert/strict');
const SystemSetting = require('../models/SystemSetting');
const Visitor = require('../models/Visitor');
const Resident = require('../models/Resident');
const FailedAttempt = require('../models/FailedAttempt');
const Blocklist = require('../models/Blocklist');
const settings = require('../controllers/settingController');
const visits = require('../controllers/visitorController');
const residents = require('../controllers/residentController');

const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
const query = value => ({ select() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });

test('lockdown rejects a correct-looking pass before lookup or consumption', async t => {
  t.mock.method(SystemSetting, 'findOne', async () => ({ value: true }));
  t.mock.method(Visitor, 'find', () => assert.fail('Lookup must not occur during lockdown'));
  t.mock.method(Visitor, 'findOneAndUpdate', () => assert.fail('Pass must not be consumed'));
  const res = response();
  await visits.verifyPasscode({ user: { role: 'security' }, body: { flatNo: 'A-101', passcode: '123456' } }, res);
  assert.equal(res.code, 423);
});

test('invalid or unavailable gate restrictions fail closed', async t => {
  t.mock.method(SystemSetting, 'findOne', async () => ({ value: 'false' }));
  await assert.rejects(settings.lockdownEnabled(), /Invalid lockdown/);
  const res = response(); await settings.getLockdown({}, res); assert.equal(res.code, 503);
  t.mock.method(SystemSetting, 'findOne', async () => { throw new Error('Database unavailable'); });
  t.mock.method(Visitor, 'find', () => assert.fail('Entry cannot continue without gate restrictions'));
  const entry = response();
  await visits.verifyPasscode({ user: { role: 'security' }, body: { flatNo: 'A-101', passcode: '123456' } }, entry);
  assert.equal(entry.code, 500);
});

test('verification rechecks lockdown after pass comparison before consuming entry', async t => {
  let reads = 0;
  t.mock.method(SystemSetting, 'findOne', async () => ({ value: ++reads > 1 }));
  t.mock.method(FailedAttempt, 'findOne', async () => null);
  t.mock.method(FailedAttempt, 'exists', async () => null);
  t.mock.method(Blocklist, 'exists', async () => null);
  t.mock.method(Resident, 'exists', async () => ({ _id: 'host' }));
  t.mock.method(Visitor, 'find', () => query([{ flatNo: 'A-101', hostResidentId: 'host', hostOccupancyId: 'occupancy', matchPasscode: async () => true }]));
  t.mock.method(Visitor, 'findOneAndUpdate', () => assert.fail('Pass must not be consumed after lockdown activates'));
  const res = response();
  await visits.verifyPasscode({ user: { role: 'security' }, body: { flatNo: 'A-101', passcode: '123456' } }, res);
  assert.equal(res.code, 423); assert.equal(reads, 2);
});

test('lockdown requires a boolean, persists before returning, and handles first-write races', async t => {
  let calls = 0;
  t.mock.method(SystemSetting, 'updateOne', async (filter, update, options) => {
    calls++;
    assert.equal(filter.key, 'lockdown'); assert.equal(update.$set.value, true);
    if (options.upsert) throw Object.assign(new Error('Concurrent insert'), { code: 11000 });
    return { modifiedCount: 1 };
  });
  for (const lockdown of ['true', 1, null, undefined]) {
    const res = response(); await settings.setLockdown({ body: { lockdown } }, res); assert.equal(res.code, 400);
  }
  assert.equal(calls, 0);
  const res = response(); await settings.setLockdown({ body: { lockdown: true } }, res);
  assert.equal(calls, 2); assert.deepEqual(res.body, { lockdown: true });
});

test('ordinary profile edits cannot change recovery email for residents or admins', async t => {
  t.mock.method(Resident, 'findById', () => query({ _id: 'resident', gmail: 'verified@example.com', flatNo: 'A-101', status: 'Approved' }));
  t.mock.method(Resident, 'findOneAndUpdate', () => assert.fail('Recovery email edit must not persist'));
  for (const role of ['resident', 'admin']) {
    const res = response();
    await residents.updateResident({ params: { id: 'resident' }, body: { gmail: 'unverified@example.com' }, user: { role } }, res);
    assert.equal(res.code, 400); assert.match(res.body.message, /require verification/);
  }
});

test('echoing an unchanged normalized email does not break normal profile saves', async t => {
  let saved = false;
  const record = { _id: 'resident', gmail: 'verified@example.com', flatNo: 'A-101', status: 'Pending', name: 'Resident', save: async () => { saved = true; } };
  t.mock.method(Resident, 'findById', () => query(record));
  const res = response();
  await residents.updateResident({ params: { id: 'resident' }, body: { gmail: ' VERIFIED@EXAMPLE.COM ', bio: 'Updated bio' }, user: { role: 'resident' } }, res);
  assert.equal(res.code, 200); assert.equal(saved, true); assert.equal(record.bio, 'Updated bio');
});
