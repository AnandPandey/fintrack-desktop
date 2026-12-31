export type Kind = 'income' | 'expense';

export interface NewTransaction { amount: number; type: Kind; category: string; date: string; notes: string }
export interface Transaction extends NewTransaction { id: number; createdAt: string }
export interface Category { id: number; name: string; type: Kind; custom: boolean }
export interface Range { from?: string; to?: string }
export interface Dashboard {
  income: number; expense: number; balance: number;
  transactions: Transaction[];
  months: { month: string; income: number; expense: number }[];
  byCategory: { category: string; total: number }[];
}
export interface Bill { id: number; amount: number; type: Kind; category: string; notes: string; day: number }
export interface Budget { category: string; limit: number; spent: number }
export interface Month {
  spent: number; earned: number; upcoming: number; left: number; perDay: number; daysLeft: number;
  todaySpent: number; budgets: Budget[]; bills: Bill[];
}
export interface Settings { currency: string; startAtLogin: boolean; remindAt: string }
export interface ImportResult { imported: number; skipped: number }

/** Everything the window is allowed to ask the main process to do. */
export interface Api {
  dashboard(range: Range): Promise<Dashboard>;
  categories(): Promise<Category[]>;
  addTransaction(t: NewTransaction): Promise<void>;
  updateTransaction(id: number, t: NewTransaction): Promise<void>;
  deleteTransaction(id: number): Promise<boolean>;
  addCategory(name: string, type: Kind): Promise<void>;
  deleteCategory(id: number): Promise<void>;
  exportCsv(range: Range): Promise<string | null>;
  importCsv(): Promise<ImportResult | null>;
  month(): Promise<Month>;
  quickEntry(line: string): Promise<string>;
  setBudget(category: string, limit: number): Promise<void>;
  addBill(bill: Omit<Bill, 'id'>): Promise<void>;
  deleteBill(id: number): Promise<void>;
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  testNotification(): Promise<string>;
  onAlert(run: (message: string) => void): void;
  closeQuick(): Promise<void>;
  onChanged(run: () => void): void;
}
