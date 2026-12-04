import { test } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { residentApi, postApi } from './api.js';
import { startDemoSession } from './demo.js';

const storage = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
};

test('late identity and 401 responses cannot replace or sign out a newer session', async () => {
  const original = axios.defaults.adapter;
  try {
    for (const failure of [false, true]) {
      globalThis.sessionStorage = storage(); globalThis.localStorage = storage(); globalThis.window = new EventTarget();
      sessionStorage.setItem('gatepass_token', 'old.account.token');
      let release, entered;
      const started = new Promise(resolve => { entered = resolve; });
      axios.defaults.adapter = config => new Promise((resolve, reject) => {
        release = () => failure ? reject(Object.assign(new Error('Revoked old token'), { config, response: { status: 401 } })) : resolve({ config, data: { role: 'admin' }, status: 200 });
        entered();
      });
      const pending = residentApi.me();
      const rejected = assert.rejects(pending, { code: 'ERR_SESSION_CHANGED' });
      await started;
      sessionStorage.setItem('gatepass_token', 'new.account.token');
      sessionStorage.setItem('gatepass_user', 'new-account-cache');
      release(); await rejected;
      assert.equal(sessionStorage.getItem('gatepass_token'), 'new.account.token');
      assert.equal(sessionStorage.getItem('gatepass_user'), 'new-account-cache');
    }
  } finally { axios.defaults.adapter = original; }
});

test('a late failed real mutation cannot fall back into a newly started demo', async () => {
  globalThis.sessionStorage = storage(); globalThis.localStorage = storage(); globalThis.window = new EventTarget();
  sessionStorage.setItem('gatepass_token', 'real.account.token');
  const original = axios.defaults.adapter;
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  axios.defaults.adapter = config => new Promise((resolve, reject) => {
    release = () => reject(Object.assign(new Error('Offline'), { config })); entered();
  });
  try {
    const pending = postApi.create('Real announcement', 'Must not enter demo', 'General');
    const rejected = assert.rejects(pending, { code: 'ERR_SESSION_CHANGED' });
    await started;
    startDemoSession('resident');
    release(); await rejected;
    assert.equal((await postApi.getAll()).some(p => p.title === 'Real announcement'), false);
  } finally { axios.defaults.adapter = original; }
});

test('restarting the same demo role invalidates pending operations from the old demo', async () => {
  globalThis.sessionStorage = storage(); globalThis.localStorage = storage(); globalThis.window = new EventTarget();
  startDemoSession('admin');
  const token = sessionStorage.getItem('gatepass_token');
  const pending = postApi.create('Old demo post', 'Must not survive a demo restart', 'General');
  const rejected = assert.rejects(pending, { code: 'ERR_SESSION_CHANGED' });
  startDemoSession('admin');
  assert.notEqual(sessionStorage.getItem('gatepass_token'), token);
  await rejected;
  assert.equal((await postApi.getAll()).some(p => p.title === 'Old demo post'), false);
});
