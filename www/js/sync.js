(function () {
  'use strict';

  const collections = {
    accounts: ['id', 'счёт'], transactions: ['id', 'операция'], budgets: ['category', 'бюджет'],
    goals: ['id', 'цель'], bills: ['id', 'подписка'], templates: ['id', 'шаблон']
  };

  function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function equal(left, right) {
    if (left === right) return true;
    if (Array.isArray(left) && Array.isArray(right)) {
      return left.length === right.length && left.every((value, i) => equal(value, right[i]));
    }
    if (!record(left) || !record(right)) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length &&
      keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
  }

  function sameData(left, right) {
    const { updatedAt: leftTime, ...leftContent } = left;
    const { updatedAt: rightTime, ...rightContent } = right;
    return equal(leftContent, rightContent);
  }

  function choose(base, local, cloud, name) {
    if (equal(local, cloud) || equal(cloud, base)) return local;
    if (equal(local, base)) return cloud;
    throw new Error(`Конфликт синхронизации: ${name}. Изменения сохранены на устройствах. Сверьте обе версии записи и повторите синхронизацию.`);
  }

  function mergePreferences(base, local, cloud) {
    if (!record(base) || !record(local) || !record(cloud)) {
      return choose(base, local, cloud, 'настройки');
    }
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(cloud)]);
    return Object.fromEntries([...keys].map(key => [key, mergePreferences(base[key], local[key], cloud[key])])
      .filter(([, value]) => value !== undefined));
  }

  function indexRows(rows, key, label) {
    const indexed = new Map();
    for (const row of rows) {
      const id = row?.[key];
      if (typeof id !== 'string' || !id || indexed.has(id)) {
        throw new Error(`Синхронизация остановлена: отсутствует или повторяется идентификатор записи (${label}).`);
      }
      indexed.set(id, row);
    }
    return indexed;
  }

  function mergeRows(base, local, cloud, key, label, merge = choose) {
    const before = indexRows(base, key, label);
    const here = indexRows(local, key, label);
    const there = indexRows(cloud, key, label);
    const ids = new Set([...here.keys(), ...there.keys()]);
    return [...ids].map(id => {
      const localRow = here.get(id);
      const cloudRow = there.get(id);
      const row = localRow || cloudRow;
      return merge(before.get(id), localRow, cloudRow, `${label} «${row.name || row.merchant || row.category || id}»`);
    }).filter(Boolean);
  }

  function transactionDeltas(tx, accountType) {
    const amount = Math.round(Number(tx.amount || 0) * 100);
    const sourceSign = accountType(tx.accountId) === 'loan' ? -1 : 1;
    if (tx.type === 'income') return [[tx.accountId, sourceSign * amount]];
    if (tx.type === 'expense') return [[tx.accountId, -sourceSign * amount]];
    if (tx.type !== 'transfer') return [];
    const targetSign = accountType(tx.toAccountId) === 'loan' ? -1 : 1;
    return [[tx.accountId, -sourceSign * amount], [tx.toAccountId, targetSign * amount]];
  }

  function totals(accounts, transactions) {
    const types = new Map(accounts.map(account => [account.id, account.type]));
    const result = new Map();
    for (const tx of transactions) {
      for (const [id, delta] of transactionDeltas(tx, id => types.get(id))) {
        result.set(id, (result.get(id) || 0) + delta);
      }
    }
    return result;
  }

  // Keep the part of the balance not explained by the journal, including opening balances and manual adjustments.
  function withoutJournal(data) {
    const deltas = totals(data.accounts, data.transactions);
    return data.accounts.map(({ balance, ...account }) => ({
      ...account, openingCents: Math.round(Number(balance || 0) * 100) - (deltas.get(account.id) || 0)
    }));
  }

  function mergeAccount(base, local, cloud, name) {
    if (!base || !local || !cloud) return choose(base, local, cloud, name);
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(cloud)]);
    return Object.fromEntries([...keys].map(key => [key, choose(base[key], local[key], cloud[key], name)])
      .filter(([, value]) => value !== undefined));
  }

  function checkAccountLinks(merged, local, cloud) {
    const available = new Set(merged.accounts.map(account => account.id));
    const localIds = new Set(local.accounts.map(account => account.id));
    const cloudIds = new Set(cloud.accounts.map(account => account.id));
    const beforeLocal = new Map(local.transactions.map(tx => [tx.id, tx]));
    const beforeCloud = new Map(cloud.transactions.map(tx => [tx.id, tx]));
    for (const tx of merged.transactions) {
      for (const field of ['accountId', 'toAccountId']) {
        const id = tx[field];
        if (!id || available.has(id)) continue;
        if ((localIds.has(id) && beforeLocal.get(tx.id)?.[field] === id) ||
            (cloudIds.has(id) && beforeCloud.get(tx.id)?.[field] === id)) {
          throw new Error(`Конфликт синхронизации: счёт операции «${tx.merchant || tx.id}» удалён на другом устройстве.`);
        }
      }
    }
  }

  function mergeData(base, local, cloud) {
    const merged = {
      updatedAt: Math.max(base.updatedAt, local.updatedAt, cloud.updatedAt),
      preferences: mergePreferences(base.preferences, local.preferences, cloud.preferences)
    };
    for (const [name, [key, label]] of Object.entries(collections)) {
      if (name !== 'accounts') merged[name] = mergeRows(base[name], local[name], cloud[name], key, label);
    }
    const accounts = mergeRows(withoutJournal(base), withoutJournal(local), withoutJournal(cloud), 'id', 'счёт', mergeAccount);
    const deltas = totals(accounts, merged.transactions);
    merged.accounts = accounts.map(({ openingCents, ...account }) => ({
      ...account, balance: (openingCents + (deltas.get(account.id) || 0)) / 100
    }));
    checkAccountLinks(merged, local, cloud);
    return merged;
  }

  function reconcile(base, local, cloud, empty) {
    if (cloud === null) {
      if (base) throw new Error('В таблице исчезла ранее подключённая база. Проверьте подключение и резервную копию.');
      return local;
    }
    if (sameData(local, cloud)) return local;
    if (base) {
      if (sameData(cloud, base)) return local;
      if (sameData(local, base)) return cloud;
      return mergeData(base, local, cloud);
    }
    if (!local.updatedAt && sameData(local, empty)) return cloud;
    throw new Error('Первое подключение: локальная и облачная базы различаются. Сохраните обе копии и сверяйте их перед объединением.');
  }

  const sync = { sameData, reconcile, transactionDeltas, indexRows, collections };
  if (typeof module !== 'undefined' && module.exports) module.exports = sync;
  else window.FinFlowSync = sync;
})();
