import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alerts, Store } from '../src/main/store';
import { parseCsv, toCsv } from '../src/main/csv';

const tx = { amount: 0.1, type: 'expense' as const, category: 'Travel', date: '2026-12-01', notes: '' };

test('adds money without rounding drift', () => {
  const s = new Store(':memory:');
  s.add(tx);
  s.add({ ...tx, amount: 0.2 });
  s.add({ ...tx, type: 'income', category: 'Salary', amount: 1 });
  const d = s.dashboard({});
  assert.equal(d.expense, 0.3);
  assert.equal(d.balance, 0.7);
  assert.deepEqual(d.byCategory, [{ category: 'Travel', total: 0.3 }]);
});

test('rejects bad input', () => {
  const s = new Store(':memory:');
  for (const bad of [{ amount: -1 }, { amount: NaN }, { date: '2026-02-30' }, { category: ' ' }, { type: 'x' }])
    assert.throws(() => s.add({ ...tx, ...bad } as never));
});

test('filters by date and updates', () => {
  const s = new Store(':memory:');
  s.add(tx);
  s.add({ ...tx, date: '2027-01-05' });
  assert.equal(s.dashboard({ from: '2027-01-01' }).transactions.length, 1);
  const { id } = s.dashboard({}).transactions[0];
  s.update(id, { ...tx, amount: 9 });
  assert.equal(s.dashboard({}).expense, 9.1);
  s.remove(id);
  assert.equal(s.dashboard({}).transactions.length, 1);
});

test('CSV survives a round trip and neutralises formulas', () => {
  const s = new Store(':memory:');
  s.add({ ...tx, notes: '=1+1, "quoted"\nsecond line' });
  const csv = s.exportCsv({});
  assert.ok(csv.includes(`"'=1+1`));
  const t = new Store(':memory:');
  assert.deepEqual(t.importCsv(csv), { imported: 1, skipped: 0 });
  assert.equal(t.dashboard({}).transactions[0].notes, '=1+1, "quoted"\nsecond line');
});

test('import skips bad rows and needs the right columns', () => {
  const s = new Store(':memory:');
  assert.deepEqual(s.importCsv('Amount,Category,Type,Date\n5,Pets,Expense,2026-12-02\nabc,Pets,expense,2026-12-02\n'),
    { imported: 1, skipped: 1 });
  assert.ok(s.categories().some(c => c.name === 'Pets' && c.custom));
  assert.throws(() => s.importCsv('a,b\n1,2\n'));
  assert.deepEqual(parseCsv(toCsv([['a,b', 'c']])), [['a,b', 'c']]);
});

test('protects categories in use', () => {
  const s = new Store(':memory:');
  s.addCategory('Pets', 'expense');
  s.add({ ...tx, category: 'Pets' });
  const pets = s.categories().find(c => c.name === 'Pets')!;
  assert.throws(() => s.removeCategory(pets.id), /used by 1/);
});

const day = '2026-12-10';

test('understands one-line entries and learns from history', () => {
  const s = new Store(':memory:');
  assert.equal(s.quick('250 chai', day).category, 'Food & Dining');
  assert.deepEqual(s.quick('+15,000 stipend', day), { amount: 15000, type: 'income', category: 'Salary', date: day, notes: 'stipend' });
  assert.equal(s.quick('90 auto yesterday', day).date, '2026-12-09');
  s.add({ ...tx, category: 'Education', notes: 'Sharma ji' });
  assert.equal(s.quick('40 sharma ji', day).category, 'Education');
  assert.equal(s.quick('10 xyz', day).category, 'Other Expenses');
  assert.throws(() => s.quick('chai', day));
});

test('posts monthly bills once, including missed months and short months', () => {
  const s = new Store(':memory:');
  s.addBill({ amount: 500, type: 'expense', category: 'Rent/Mortgage', notes: 'Rent', day: 31 }, day);
  assert.equal(s.postDue(day), 0);
  assert.equal(s.postDue('2027-03-01'), 3);
  assert.equal(s.postDue('2027-03-01'), 0);
  assert.deepEqual(s.dashboard({}).transactions.map(t => t.date), ['2027-02-28', '2027-01-31', '2026-12-31']);
});

test('works out what is safe to spend and warns at budget lines', () => {
  const s = new Store(':memory:');
  s.setBudget('', 10000);
  s.addBill({ amount: 2000, type: 'expense', category: 'Bills & Utilities', notes: 'Fees', day: 25 }, day);
  const before = s.month(day);
  assert.equal(before.upcoming, 2000);
  assert.equal(before.perDay, Math.floor(8000 / 22));
  s.quick('8500 rent', day);
  assert.deepEqual(alerts(before, s.month(day)), ['Monthly budget is 85% used.']);
  const nearly = s.month(day);
  s.quick('2000 books', day);
  assert.deepEqual(alerts(nearly, s.month(day)), ['Monthly budget exceeded.']);
  assert.equal(s.month(day).perDay, 0);
});

test('reminds once: to log at the chosen time, and the day before a bill', () => {
  const s = new Store(':memory:');
  s.addBill({ amount: 500, type: 'expense', category: 'Rent/Mortgage', notes: 'Rent', day: 11 }, day);
  assert.deepEqual(s.reminders(day, '20:59').map(r => r.kind), ['bill']);
  assert.deepEqual(s.reminders(day, '21:00').map(r => r.kind), ['log']);
  assert.deepEqual(s.reminders(day, '23:00'), []);
  // The bill posting itself does not count as logging.
  s.postDue('2026-12-11');
  assert.deepEqual(s.reminders('2026-12-11', '21:30').map(r => r.kind), ['log']);
  s.quick('20 chai', '2026-12-12');
  assert.deepEqual(s.reminders('2026-12-12', '22:00'), []);
  s.saveSetting('remindAt', '');
  assert.deepEqual(s.reminders('2026-12-13', '23:00'), []);
});

test('knows common snacks and meals', () => {
  const s = new Store(':memory:');
  for (const food of ['samosa', 'masala dosa', 'veg thali', 'momos']) assert.equal(s.quick(`50 ${food}`, day).category, 'Food & Dining', food);
});
