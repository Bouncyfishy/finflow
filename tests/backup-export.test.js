const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
const script = html.slice(html.indexOf('async function exportBackupJson()'), html.indexOf('function importBackupJson(e)'));
const appData = { accounts: [{ name: 'Счёт' }], transactions: [{ amount: 125.67, notes: 'Покупка' }] };
const fileName = 'finflow_v2.7.2_backup_2026-12-31.json';

function exporter(capacitor) {
  const toasts = [];
  const button = { disabled: false };
  const link = { clicks: 0, click() { this.clicks++; } };
  let download;
  const context = vm.createContext({
    APP_VERSION: '2.7.2', appData, getTodayStr: () => '2026-12-31',
    window: { Capacitor: capacitor }, Blob,
    URL: { createObjectURL(blob) { download = blob; return 'blob:backup'; } },
    document: {
      getElementById(id) { assert.equal(id, 'exportBackupBtn'); return button; },
      createElement(tag) { assert.equal(tag, 'a'); return link; }
    },
    showToast: (...args) => toasts.push(args)
  });
  vm.runInContext(script, context);
  return { exportJson: context.exportBackupJson, button, link, toasts, download: () => download };
}

const android = saveJson => ({ getPlatform: () => 'android', Plugins: { BackupExport: { saveJson } } });

test('Android passes an import-compatible JSON backup to the native exporter once', async () => {
  let finish;
  let calls = 0;
  const app = exporter(android(({ fileName: proposedName, json }) => {
    calls++;
    assert.equal(proposedName, fileName);
    assert.deepEqual(JSON.parse(json), { version: '2.7.2', ...appData });
    return new Promise(resolve => { finish = resolve; });
  }));
  const first = app.exportJson();
  assert.equal(app.button.disabled, true);
  await app.exportJson();
  assert.equal(calls, 1);
  finish({ saved: true, inDownloads: true });
  await first;
  assert.match(app.toasts[0][0], /Загрузки/);
  assert.equal(app.link.clicks, 0);
  assert.equal(app.button.disabled, false);
});

test('Android cancellation and write failure leave the export button usable', async () => {
  const canceled = exporter(android(async () => ({ saved: false })));
  await canceled.exportJson();
  assert.deepEqual(canceled.toasts, []);
  assert.equal(canceled.button.disabled, false);

  const failed = exporter(android(async () => { throw new Error('test write failure'); }));
  await failed.exportJson();
  assert.equal(failed.toasts[0][1], 'error');
  assert.equal(failed.button.disabled, false);
});

test('desktop backup still downloads JSON with the same name and contents', async () => {
  const app = exporter(undefined);
  await app.exportJson();
  assert.equal(app.link.clicks, 1);
  assert.equal(app.link.download, fileName);
  assert.equal(app.download().type, 'application/json');
  assert.deepEqual(JSON.parse(await app.download().text()), { version: '2.7.2', ...appData });
});
