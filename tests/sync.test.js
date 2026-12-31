const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const sync = require('../www/js/sync');

const html = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
const serverCode = html.match(/<script type="text\/plain" id="gas-template">([\s\S]*?)<\/script>/)[1];
const clientCode = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .find(([, script]) => script.includes('const APP_VERSION'))[1];
const url = 'https://example.invalid/exec';

function makeSheet() {
  const cells = new Map();
  let maxRows = 10;
  return {
    getMaxRows: () => maxRows,
    insertRowsAfter(row, count) { assert.equal(row, maxRows); maxRows += count; },
    clear: () => cells.clear(),
    getRange(row, column = 1, height = 1, width = 1) {
      if (row === 'A1') row = 1;
      const get = (i, j) => cells.get(`${row + i},${column + j}`) ?? '';
      return {
        getValue: () => get(0, 0),
        getValues: () => Array.from({ length: height }, (_, i) => Array.from({ length: width }, (_, j) => get(i, j))),
        setValues(rows) {
          assert.ok(row + rows.length - 1 <= maxRows);
          assert.equal(rows.length, height);
          rows.forEach((values, i) => {
            assert.equal(values.length, width);
            values.forEach((value, j) => {
              assert.ok(String(value).length <= 50000);
              cells.set(`${row + i},${column + j}`, value);
            });
          });
        }
      };
    }
  };
}

function fakeCloud() {
  const sheets = new Map();
  let locked = false;
  let revision = 0;
  const server = vm.createContext({
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: name => sheets.get(name),
        insertSheet: name => { const sheet = makeSheet(); sheets.set(name, sheet); return sheet; }
      }),
      flush: () => assert.ok(locked)
    },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (locked) return false; locked = true; return true; },
      releaseLock: () => { assert.ok(locked); locked = false; }
    }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => text }) },
    Utilities: { getUuid: () => `test-${++revision}` }
  });
  vm.runInContext(serverCode, server);
  const post = body => JSON.parse(server.doPost({ postData: { contents: JSON.stringify(body) } }));
  return {
    sheets,
    post,
    pull: () => post({ protocol: 2, action: 'pull' }),
    async fetch(input, options) {
      assert.equal(new URL(input).hostname, 'example.invalid');
      const payload = options.method === 'POST' ? post(JSON.parse(options.body)) :
        JSON.parse(server.doGet({ parameter: { action: new URL(input).searchParams.get('action') } }));
      return { ok: true, json: async () => payload };
    }
  };
}

function device(fetch, storage = new Map()) {
  const sandbox = vm.createContext({
    FinFlowSync: sync, URL, fetch, window: { addEventListener() {} },
    document: { getElementById: () => ({}) }, console,
    localStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    }
  });
  const run = script => vm.runInContext(script, sandbox);
  run(clientCode);
  run(`applyTheme = renderAll = showToast = () => {};
       let status;
       updateSyncIndicators = (state, text, detail) => { status = {state, text, detail}; };
       loadState();
       syncCfg.url = '${url}';
       syncCfg.autoSync = false;`);
  return {
    storage,
    run,
    data: () => JSON.parse(run('JSON.stringify(appData)')),
    status: () => run('status'),
    sync: () => run('syncNow(true)'),
    seed() {
      run(`appData.accounts = [{ id: 'card', name: 'Карта', type: 'checking', balance: 1000, isPrimary: false, creditLimit: 0 }]; persistState();`);
    },
    expense(id, amount) {
      sandbox.input = { id, type: 'expense', accountId: 'card', amount, merchant: id };
      run('appData.transactions.push(input); applyTxBalances(input); persistState();');
    }
  };
}

async function connectedDevices(cloud = fakeCloud()) {
  const phone = device(cloud.fetch);
  phone.seed();
  await phone.sync();
  const pc = device(cloud.fetch);
  await pc.sync();
  return { cloud, phone, pc };
}

function assertExpenses(data, ids, balance) {
  assert.deepEqual(data.transactions.map(tx => tx.id).sort(), ids);
  assert.equal(data.accounts[0].balance, balance);
}

test('phone and PC merge offline expenses on the same account after restarting', async () => {
  const { cloud, phone, pc } = await connectedDevices();
  phone.expense('phone', 75.51);
  pc.expense('pc', 24.49);
  const restartedPc = device(cloud.fetch, pc.storage);
  await phone.sync();
  await restartedPc.sync();
  await phone.sync();
  for (const data of [phone.data(), restartedPc.data(), cloud.pull().data]) {
    assertExpenses(data, ['pc', 'phone'], 900);
  }
});

test('simultaneous writes retry against the newer revision instead of overwriting it', async () => {
  const cloud = fakeCloud();
  let inject = false;
  let pc;
  const phone = device(async (input, options) => {
    if (inject && options.body && JSON.parse(options.body).action === 'push') {
      inject = false;
      await pc.sync();
    }
    return cloud.fetch(input, options);
  });
  phone.seed();
  await phone.sync();
  pc = device(cloud.fetch);
  await pc.sync();
  phone.expense('phone', 30);
  pc.expense('pc', 20);
  inject = true;
  await phone.sync();
  assertExpenses(cloud.pull().data, ['pc', 'phone'], 950);
  assertExpenses(phone.data(), ['pc', 'phone'], 950);
});

test('conflicting edits to one operation preserve both copies', async () => {
  const { cloud, phone, pc } = await connectedDevices();
  phone.expense('shared', 10);
  await phone.sync();
  await pc.sync();
  phone.run("appData.transactions[0].notes = 'phone'; persistState();");
  pc.run("appData.transactions[0].notes = 'pc'; persistState();");
  await phone.sync();
  await pc.sync();
  assert.equal(pc.status().state, 'err');
  assert.match(pc.status().detail, /Конфликт синхронизации/);
  assert.equal(pc.data().transactions[0].notes, 'pc');
  assert.equal(cloud.pull().data.transactions[0].notes, 'phone');
});

test('deleting one operation and adding another changes the balance once', async () => {
  const { cloud, phone, pc } = await connectedDevices();
  phone.expense('old', 100);
  await phone.sync();
  await pc.sync();
  phone.run('applyTxBalances(appData.transactions.pop(), -1); persistState();');
  pc.expense('new', 20);
  await phone.sync();
  await pc.sync();
  assertExpenses(cloud.pull().data, ['new'], 980);
});

test('an edit during the upload stays local until the next successful sync', async () => {
  const cloud = fakeCloud();
  let inject = false;
  const phone = device(async (input, options) => {
    if (inject && options.body && JSON.parse(options.body).action === 'push') {
      inject = false;
      phone.expense('during-upload', 20);
    }
    return cloud.fetch(input, options);
  });
  phone.seed();
  await phone.sync();
  phone.expense('first', 10);
  inject = true;
  await phone.sync();
  assertExpenses(phone.data(), ['during-upload', 'first'], 970);
  assertExpenses(cloud.pull().data, ['first'], 990);
  await phone.sync();
  assertExpenses(cloud.pull().data, ['during-upload', 'first'], 970);
});

test('a lost response after a successful write does not duplicate expenses', async () => {
  const cloud = fakeCloud();
  let drop = false;
  const phone = device(async (input, options) => {
    const response = await cloud.fetch(input, options);
    if (drop && options.body && JSON.parse(options.body).action === 'push') {
      drop = false;
      throw new Error('test network error');
    }
    return response;
  });
  phone.seed();
  await phone.sync();
  const pc = device(cloud.fetch);
  await pc.sync();
  phone.expense('phone', 25);
  drop = true;
  await phone.sync();
  pc.expense('pc', 75);
  await pc.sync();
  await phone.sync();
  assertExpenses(phone.data(), ['pc', 'phone'], 900);
  assertExpenses(cloud.pull().data, ['pc', 'phone'], 900);
});

test('the first connection with divergent existing records does not overwrite either database', async () => {
  const { cloud, phone } = await connectedDevices();
  phone.expense('cloud', 10);
  await phone.sync();
  const newPc = device(cloud.fetch);
  newPc.seed();
  newPc.expense('local', 20);
  await newPc.sync();
  assert.match(newPc.status().detail, /Первое подключение/);
  assertExpenses(cloud.pull().data, ['cloud'], 990);
  assertExpenses(newPc.data(), ['local'], 980);
});

test('an old Apps Script deployment is never sent a POST', async () => {
  const old = device(async (_input, options) => {
    assert.equal(options.method, undefined);
    return { ok: true, json: async () => ({ ok: true, data: null }) };
  });
  old.seed();
  await old.sync();
  assert.match(old.status().detail, /Обновите код/);
});

test('the new server reads legacy data and rejects non-versioned writes', async () => {
  const cloud = fakeCloud();
  const phone = device(cloud.fetch);
  phone.seed();
  phone.expense('old', 10);
  const sheet = makeSheet();
  sheet.getRange(1, 1, 1, 1).setValues([[JSON.stringify(phone.data())]]);
  cloud.sheets.set('_FinFlow_DB', sheet);
  assert.deepEqual(cloud.pull().data, phone.data());
  assert.equal(cloud.post({ data: {} }).ok, false);
  await phone.sync();
  phone.expense('new', 20);
  await phone.sync();
  assertExpenses(cloud.pull().data, ['new', 'old'], 970);
  assert.notEqual(cloud.pull().revision, 'legacy');
});

test('the server stores snapshots larger than a single cell, including Unicode', async () => {
  const cloud = fakeCloud();
  const pc = device(cloud.fetch);
  pc.seed();
  for (let i = 0; i < 21; i++) pc.expense(`tx-${i}`, 0.01);
  pc.run("appData.transactions.forEach(tx => { tx.notes = 'код🙂'.repeat(1000); }); persistState();");
  await pc.sync();
  assert.ok(JSON.stringify(pc.data()).length > 50000);
  assert.deepEqual(cloud.pull().data, pc.data());
});
