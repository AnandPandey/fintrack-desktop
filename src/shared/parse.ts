import type { Kind, NewTransaction } from './types';

const WORDS: [string, Kind, string][] = [
  ['Food & Dining', 'expense', 'chai tea coffee food lunch dinner breakfast mess canteen snack snacks swiggy zomato pizza maggi samosa vada dosa idli poha paratha thali biryani momos sandwich burger juice lassi chaat'],
  ['Transportation', 'expense', 'auto uber ola rapido bus metro train cab petrol fuel ticket'],
  ['Bills & Utilities', 'expense', 'recharge wifi internet electricity water mobile bill'],
  ['Groceries', 'expense', 'grocery groceries milk vegetables fruits'],
  ['Education', 'expense', 'book books course fees exam print xerox stationery'],
  ['Entertainment', 'expense', 'movie netflix spotify hotstar game games'],
  ['Healthcare', 'expense', 'medicine doctor pharmacy hospital gym'],
  ['Shopping', 'expense', 'amazon flipkart myntra clothes shoes'],
  ['Rent/Mortgage', 'expense', 'rent hostel pg'],
  ['Travel', 'expense', 'flight hotel trip'],
  ['Salary', 'income', 'salary stipend'],
  ['Freelance', 'income', 'freelance client project'],
  ['Gifts', 'income', 'gift pocket'],
];

export interface Known { categories: { name: string; type: Kind }[]; history: { notes: string; type: Kind; category: string }[] }

/**
 * Turns one line into a transaction: "250 chai", "+15000 stipend", "90 auto yesterday".
 * A leading + means income. The category comes from your own history first, then common words.
 */
export function parseEntry(line: string, today: string, known: Known): NewTransaction {
  const match = /^\s*(\+)?\s*(?:₹|rs\.?\s*)?(\d[\d,]*(?:\.\d{1,2})?)(?:\s+(.*))?$/i.exec(line);
  if (!match) throw new Error('Start with the amount, for example "250 chai".');
  let notes = (match[3] ?? '').trim();
  let date = today;
  if (/\byesterday\b/i.test(notes)) {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    date = d.toISOString().slice(0, 10);
    notes = notes.replace(/\byesterday\b/i, '').trim();
  }
  const text = notes.toLowerCase();
  const words = text.split(/[^a-z]+/).filter(Boolean);
  let type: Kind = match[1] ? 'income' : 'expense';
  const past = known.history.find(h => h.notes.toLowerCase() === text && text && (!match[1] || h.type === 'income'));
  const named = known.categories.find(c => c.type === type && text.includes(c.name.toLowerCase()));
  const common = WORDS.find(([, kind, list]) => (!match[1] || kind === 'income') && list.split(' ').some(w => words.includes(w)));
  let category = type === 'income' ? 'Other Income' : 'Other Expenses';
  if (past) ({ type, category } = past);
  else if (named) category = named.name;
  else if (common) [category, type] = common;
  return { amount: Number(match[2].replace(/,/g, '')), type, category, date, notes };
}
