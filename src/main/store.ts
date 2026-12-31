import { DatabaseSync } from 'node:sqlite';
import { parseCsv, toCsv, unguard } from './csv';
import { parseEntry } from '../shared/parse';
import type { Bill, Category, Dashboard, ImportResult, Kind, Month, NewTransaction, Range, Transaction } from '../shared/types';

const DEFAULTS: Record<Kind, string[]> = {
  income: ['Salary', 'Freelance', 'Business', 'Investments', 'Rental Income', 'Gifts', 'Other Income'],
  expense: ['Food & Dining', 'Shopping', 'Transportation', 'Bills & Utilities', 'Entertainment', 'Healthcare',
    'Travel', 'Education', 'Groceries', 'Rent/Mortgage', 'Insurance', 'Other Expenses'],
};
const HEADER = ['ID', 'Amount', 'Category', 'Type', 'Date', 'Notes', 'Created At'];

const isKind = (v: unknown): v is Kind => v === 'income' || v === 'expense';
const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

/** Checks input from the window or a file. Money is kept in whole paise/cents to avoid rounding drift. */
function clean(t: NewTransaction) {
  const cents = Math.round(Number(t?.amount) * 100);
  const category = String(t?.category ?? '').trim();
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Enter an amount greater than zero.');
  if (!isKind(t.type)) throw new Error('Choose income or expense.');
  if (!category || category.length > 60) throw new Error('Choose a category.');
  if (!isDate(t.date)) throw new Error('Enter a valid date.');
  return { cents, type: t.type, category, date: t.date, notes: String(t.notes ?? '').slice(0, 500) };
}

/** The bill's day in a month, moved back for short months (31 becomes 28 in February). */
function dueDate(month: string, day: number): string {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

function shift(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Messages for budgets that this change pushed past 80% or 100%. */
export function alerts(before: Month, after: Month): string[] {
  const level = (spent: number, limit: number) => (spent > limit ? 2 : spent >= limit * 0.8 ? 1 : 0);
  return after.budgets.flatMap(b => {
    const was = before.budgets.find(x => x.category === b.category)?.spent ?? 0;
    const now = level(b.spent, b.limit);
    if (now <= level(was, b.limit)) return [];
    const name = b.category || 'Monthly';
    return [now === 2 ? `${name} budget exceeded.` : `${name} budget is ${Math.floor((b.spent / b.limit) * 100)}% used.`];
  });
}

export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, cents INTEGER NOT NULL, category TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('income','expense')), date TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE INDEX IF NOT EXISTS transactions_date ON transactions(date);
      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('income','expense')),
        custom INTEGER NOT NULL DEFAULT 1, UNIQUE (name, type));
      CREATE TABLE IF NOT EXISTS budgets (category TEXT PRIMARY KEY, cents INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bills (
        id INTEGER PRIMARY KEY AUTOINCREMENT, cents INTEGER NOT NULL, type TEXT NOT NULL, category TEXT NOT NULL,
        notes TEXT NOT NULL, day INTEGER NOT NULL, posted TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    const seed = this.db.prepare('INSERT OR IGNORE INTO categories (name, type, custom) VALUES (?, ?, 0)');
    for (const type of ['income', 'expense'] as const) for (const name of DEFAULTS[type]) seed.run(name, type);
  }

  close() { this.db.close(); }

  private rows(range: Range): Transaction[] {
    const from = isDate(range?.from) ? range.from : '0000-01-01';
    const to = isDate(range?.to) ? range.to : '9999-12-31';
    return this.db.prepare(`SELECT id, cents / 100.0 AS amount, category, type, date, notes, created_at AS createdAt
      FROM transactions WHERE date BETWEEN ? AND ? ORDER BY date DESC, id DESC`).all(from, to) as unknown as Transaction[];
  }

  dashboard(range: Range): Dashboard {
    const transactions = this.rows(range);
    const cents = (t: Transaction) => Math.round(t.amount * 100);
    let income = 0, expense = 0;
    const months = new Map<string, { income: number; expense: number }>();
    const categories = new Map<string, number>();
    for (const t of transactions) {
      const month = months.get(t.date.slice(0, 7)) ?? { income: 0, expense: 0 };
      month[t.type] += cents(t);
      months.set(t.date.slice(0, 7), month);
      if (t.type === 'income') income += cents(t);
      else {
        expense += cents(t);
        categories.set(t.category, (categories.get(t.category) ?? 0) + cents(t));
      }
    }
    return {
      income: income / 100, expense: expense / 100, balance: (income - expense) / 100, transactions,
      months: [...months].sort().map(([month, m]) => ({ month, income: m.income / 100, expense: m.expense / 100 })),
      byCategory: [...categories].sort((a, b) => b[1] - a[1]).map(([category, total]) => ({ category, total: total / 100 })),
    };
  }

  add(input: NewTransaction) {
    const t = clean(input);
    this.db.prepare('INSERT INTO transactions (cents, category, type, date, notes) VALUES (?, ?, ?, ?, ?)')
      .run(t.cents, t.category, t.type, t.date, t.notes);
  }

  update(id: number, input: NewTransaction) {
    const t = clean(input);
    const done = this.db.prepare('UPDATE transactions SET cents=?, category=?, type=?, date=?, notes=? WHERE id=?')
      .run(t.cents, t.category, t.type, t.date, t.notes, id);
    if (!done.changes) throw new Error('That transaction no longer exists.');
  }

  remove(id: number) { this.db.prepare('DELETE FROM transactions WHERE id = ?').run(id); }

  categories(): Category[] {
    return (this.db.prepare('SELECT id, name, type, custom FROM categories ORDER BY name').all() as unknown as Category[])
      .map(c => ({ ...c, custom: Boolean(c.custom) }));
  }

  addCategory(name: string, type: Kind) {
    const value = String(name ?? '').trim();
    if (!value || value.length > 60 || !isKind(type)) throw new Error('Enter a name of up to 60 characters.');
    const done = this.db.prepare('INSERT OR IGNORE INTO categories (name, type) VALUES (?, ?)').run(value, type);
    if (!done.changes) throw new Error('That category already exists.');
  }

  removeCategory(id: number) {
    const c = this.db.prepare('SELECT name, type FROM categories WHERE id = ? AND custom = 1').get(id) as
      { name: string; type: Kind } | undefined;
    if (!c) throw new Error('Only categories you added can be deleted.');
    const used = this.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE category = ? AND type = ?')
      .get(c.name, c.type) as { n: number };
    if (used.n) throw new Error(`This category is used by ${used.n} transaction(s).`);
    this.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  }

  /** Adds a one-line entry such as "250 chai" and returns what was saved. */
  quick(line: string, today: string): NewTransaction {
    const history = this.db.prepare(`SELECT notes, type, category FROM transactions WHERE notes <> ''
      ORDER BY id DESC LIMIT 500`).all() as unknown as { notes: string; type: Kind; category: string }[];
    const entry = parseEntry(line, today, { categories: this.categories(), history });
    this.add(entry);
    return entry;
  }

  /** A budget for one expense category, or for the whole month when the category is ''. Zero removes it. */
  setBudget(category: string, limit: number) {
    const cents = Math.round(Number(limit) * 100);
    if (!Number.isSafeInteger(cents) || cents < 0) throw new Error('Enter a budget of zero or more.');
    if (cents === 0) this.db.prepare('DELETE FROM budgets WHERE category = ?').run(String(category));
    else this.db.prepare('INSERT INTO budgets VALUES (?, ?) ON CONFLICT(category) DO UPDATE SET cents = excluded.cents')
      .run(String(category), cents);
  }

  /** A monthly bill or income. It first falls due on the next matching day, today included. */
  addBill(bill: Omit<Bill, 'id'>, today: string) {
    const t = clean({ ...bill, date: today });
    const day = Number(bill.day);
    if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error('Choose a day from 1 to 31.');
    const month = today.slice(0, 7);
    const posted = dueDate(month, day) < today ? month : shift(month, -1);
    this.db.prepare('INSERT INTO bills (cents, type, category, notes, day, posted) VALUES (?, ?, ?, ?, ?, ?)')
      .run(t.cents, t.type, t.category, t.notes, day, posted);
  }

  removeBill(id: number) { this.db.prepare('DELETE FROM bills WHERE id = ?').run(id); }

  private bills() {
    return this.db.prepare('SELECT id, cents / 100.0 AS amount, type, category, notes, day, posted FROM bills ORDER BY day')
      .all() as unknown as (Bill & { posted: string })[];
  }

  /** Records every bill that has fallen due, including months when the app was closed. */
  postDue(today: string): number {
    let count = 0;
    for (const bill of this.bills()) {
      for (let month = shift(bill.posted, 1); dueDate(month, bill.day) <= today; month = shift(month, 1)) {
        this.add({ ...bill, date: dueDate(month, bill.day) });
        this.db.prepare('UPDATE bills SET posted = ? WHERE id = ?').run(month, bill.id);
        count++;
      }
    }
    return count;
  }

  /** Where this month stands: what is left after upcoming bills, and how much that is per day. */
  month(today: string): Month {
    const month = today.slice(0, 7);
    const data = this.dashboard({ from: `${month}-01`, to: dueDate(month, 31) });
    const limits = this.db.prepare('SELECT category, cents / 100.0 AS "limit" FROM budgets ORDER BY category')
      .all() as unknown as { category: string; limit: number }[];
    const bills = this.bills();
    const upcoming = bills.filter(b => b.type === 'expense' && b.posted < month)
      .reduce((sum, b) => sum + b.amount, 0);
    const overall = limits.find(l => l.category === '')?.limit;
    const left = Math.round(((overall ?? data.income) - data.expense - upcoming) * 100) / 100;
    const daysLeft = Number(dueDate(month, 31).slice(8)) - Number(today.slice(8)) + 1;
    return {
      spent: data.expense, earned: data.income, upcoming, left, daysLeft,
      perDay: Math.max(0, Math.floor(left / daysLeft)),
      todaySpent: data.transactions.filter(t => t.type === 'expense' && t.date === today).reduce((s, t) => s + t.amount, 0),
      budgets: limits.map(l => ({ ...l, spent: l.category === '' ? data.expense
        : data.byCategory.find(c => c.category === l.category)?.total ?? 0 })),
      bills: bills.map(({ posted, ...b }) => b),
    };
  }

  /**
   * Reminders that are due at this local date and time. Each kind is returned at most once a day.
   * 'log' means nothing has been entered today; 'bill' means a payment falls due tomorrow.
   */
  reminders(today: string, time: string): { kind: 'log' | 'bill'; message: string }[] {
    const due: { kind: 'log' | 'bill'; message: string }[] = [];
    const bills = this.bills();
    const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
    const month = tomorrow.slice(0, 7);
    const next = bills.filter(b => b.type === 'expense' && b.posted < month && dueDate(month, b.day) === tomorrow);
    if (next.length && this.setting('billReminded', '') !== today) {
      this.saveSetting('billReminded', today);
      for (const b of next) due.push({ kind: 'bill', message: `Due tomorrow: ${b.notes || b.category}` });
    }
    const at = this.setting('remindAt', '21:00');
    if (at && time >= at && this.setting('logReminded', '') !== today) {
      // Entries that monthly bills made by themselves do not count as logging.
      const automatic = bills.filter(b => dueDate(b.posted, b.day) === today).length;
      if (this.rows({ from: today, to: today }).length <= automatic) {
        this.saveSetting('logReminded', today);
        due.push({ kind: 'log', message: 'Nothing logged today. Add what you spent while you remember it.' });
      }
    }
    return due;
  }

  setting(key: string, fallback: string): string {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? fallback;
  }

  saveSetting(key: string, value: string) {
    this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  exportCsv(range: Range): string {
    return toCsv([HEADER, ...this.rows(range).map(t =>
      [t.id, t.amount, t.category, t.type, t.date, t.notes, t.createdAt])]);
  }

  /** Accepts files from this app and from the FinTrack web app. */
  importCsv(text: string): ImportResult {
    const [header = [], ...rows] = parseCsv(text);
    const at = (name: string) => header.findIndex(h => h.trim().toLowerCase() === name);
    const col = { amount: at('amount'), category: at('category'), type: at('type'), date: at('date'), notes: at('notes') };
    if ([col.amount, col.category, col.type, col.date].includes(-1))
      throw new Error('The file needs Amount, Category, Type and Date columns.');
    let imported = 0, skipped = 0;
    const remember = this.db.prepare('INSERT OR IGNORE INTO categories (name, type) VALUES (?, ?)');
    this.db.exec('BEGIN');
    try {
      for (const r of rows) {
        const t = {
          amount: Number(r[col.amount]), type: r[col.type]?.trim().toLowerCase() as Kind,
          category: unguard(r[col.category] ?? '').trim(), date: r[col.date]?.trim() ?? '',
          notes: unguard(r[col.notes] ?? ''),
        };
        try { this.add(t); remember.run(t.category, t.type); imported++; }
        catch { skipped++; }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { imported, skipped };
  }
}
