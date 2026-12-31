import Chart from 'chart.js/auto';
import type { Api, Category, Dashboard, Kind, Month, NewTransaction, Range, Transaction } from '../shared/types';

declare global { interface Window { fintrack: Api } }
const api = window.fintrack;

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const editor = $<HTMLDialogElement>('#editor'), manager = $<HTMLDialogElement>('#manager');
const entry = $<HTMLFormElement>('#entry'), filter = $<HTMLFormElement>('#filter');
const field = <T extends HTMLInputElement | HTMLSelectElement>(form: HTMLFormElement, name: string) =>
  form.elements.namedItem(name) as T;

let categories: Category[] = [];
let range: Range = {};
let editing: number | null = null;
let monthChart: Chart | undefined, categoryChart: Chart | undefined;
const currency = $<HTMLSelectElement>('#currency');

const money = (n: number) =>
  new Intl.NumberFormat(currency.value === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: currency.value }).format(n);
// The local date. toISOString() would give yesterday in India until 5:30 in the morning.
const today = () => new Date().toLocaleDateString('en-CA');

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;   // textContent only, so notes and names are never run as HTML
  node.className = className;
  return node;
}

function toast(message: string) {
  const box = $('#toast');
  box.textContent = message;
  box.classList.add('on');
  setTimeout(() => box.classList.remove('on'), 3500);
}

function row(t: Transaction) {
  const tr = element('tr');
  const actions = element('td');
  const edit = element('button', 'Edit'), remove = element('button', 'Delete');
  edit.onclick = () => openEditor(t);
  remove.onclick = async () => { if (await api.deleteTransaction(t.id)) await refresh(); };
  actions.append(edit, remove);
  tr.append(element('td', t.date), element('td', t.category), element('td', t.notes),
    element('td', `${t.type === 'income' ? '+' : '−'}${money(t.amount)}`, `num ${t.type === 'income' ? 'in' : 'out'}`), actions);
  return tr;
}

function draw(data: Dashboard) {
  const style = getComputedStyle(document.body);
  Chart.defaults.color = style.color;
  Chart.defaults.borderColor = 'rgba(128,128,128,.2)';
  monthChart?.destroy();
  categoryChart?.destroy();
  monthChart = new Chart($<HTMLCanvasElement>('#months'), {
    type: 'bar',
    data: { labels: data.months.map(m => m.month), datasets: [
      { label: 'Income', data: data.months.map(m => m.income), backgroundColor: '#2bb583' },
      { label: 'Expenses', data: data.months.map(m => m.expense), backgroundColor: '#e8546c' }] },
    options: { maintainAspectRatio: false, animation: false },
  });
  categoryChart = new Chart($<HTMLCanvasElement>('#cats'), {
    type: 'doughnut',
    data: { labels: data.byCategory.map(c => c.category), datasets: [{ data: data.byCategory.map(c => c.total),
      backgroundColor: ['#5b4bdb', '#e8546c', '#f5a524', '#2bb583', '#3aa0e8', '#b364d9', '#8a93ad', '#d97757'] }] },
    options: { maintainAspectRatio: false, animation: false, plugins: { legend: { position: 'right' } } },
  });
}

async function refresh() {
  const [data, list, month, settings] = await Promise.all(
    [api.dashboard(range), api.categories(), api.month(), api.settings()]);
  categories = list;
  currency.value = settings.currency;
  login.checked = settings.startAtLogin;
  remindTime.value = settings.remindAt;
  showMonth(month);
  $('#income').textContent = money(data.income);
  $('#expense').textContent = money(data.expense);
  $('#balance').textContent = money(data.balance);
  $('#rows').replaceChildren(...data.transactions.map(row));
  $('#empty').hidden = data.transactions.length > 0;
  draw(data);
}

function fillCategories(selected = '') {
  const type = field(entry, 'type').value as Kind;
  const names = categories.filter(c => c.type === type).map(c => c.name);
  field(entry, 'category').replaceChildren(...names.map(n => element('option', n)));
  if (names.includes(selected)) field(entry, 'category').value = selected;
}

function openEditor(t?: Transaction) {
  if (editor.open || manager.open) return;
  editing = t?.id ?? null;
  entry.reset();
  entry.querySelector('.error')!.textContent = '';
  $('#editor-title').textContent = t ? 'Edit transaction' : 'Add transaction';
  field(entry, 'type').value = t?.type ?? 'expense';
  field(entry, 'amount').value = t ? String(t.amount) : '';
  field(entry, 'date').value = t?.date ?? today();
  field(entry, 'notes').value = t?.notes ?? '';
  fillCategories(t?.category);
  editor.showModal();
  field(entry, 'amount').focus();
}

function listCategories() {
  $('#category-list').replaceChildren(...categories.map(c => {
    const item = element('li'), label = element('span', c.name);
    label.append(element('small', c.type));
    item.append(label);
    if (c.custom) {
      const remove = element('button', 'Delete');
      remove.onclick = () => categoryAction(() => api.deleteCategory(c.id));
      item.append(remove);
    }
    return item;
  }));
}

async function categoryAction(run: () => Promise<void>) {
  const error = manager.querySelector('.error')!;
  try { await run(); error.textContent = ''; await refresh(); listCategories(); return true; }
  catch (e) { error.textContent = (e as Error).message; return false; }
}

field(entry, 'type').onchange = () => fillCategories();
entry.onsubmit = async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(entry)) as Record<string, string>;
  const t = { ...values, amount: Number(values.amount) } as unknown as NewTransaction;
  try {
    if (editing === null) await api.addTransaction(t);
    else await api.updateTransaction(editing, t);
    editor.close();
    await refresh();
    toast('Saved');
  } catch (e) { entry.querySelector('.error')!.textContent = (e as Error).message; }
};

const categoryForm = $<HTMLFormElement>('#category');
categoryForm.onsubmit = async event => {
  event.preventDefault();
  const name = field(categoryForm, 'name').value, type = field(categoryForm, 'type').value as Kind;
  if (await categoryAction(() => api.addCategory(name, type))) categoryForm.reset();
};

filter.onsubmit = event => {
  event.preventDefault();
  range = { from: field(filter, 'from').value, to: field(filter, 'to').value };
  refresh();
};
filter.onreset = () => { range = {}; refresh(); };

$('#add').onclick = () => openEditor();
$('#manage').onclick = () => { manager.querySelector('.error')!.textContent = ''; listCategories(); manager.showModal(); };
$('#export').onclick = async () => {
  try { const path = await api.exportCsv(range); if (path) toast(`Saved to ${path}`); }
  catch (e) { toast((e as Error).message); }
};
$('#import').onclick = async () => {
  try {
    const result = await api.importCsv();
    if (result) { await refresh(); toast(`Imported ${result.imported}, skipped ${result.skipped}`); }
  } catch (e) { toast((e as Error).message); }
};
const planner = $<HTMLDialogElement>('#planner');
const budgetForm = $<HTMLFormElement>('#budget'), billForm = $<HTMLFormElement>('#bill');
const login = $<HTMLInputElement>('#login');
const remindTime = $<HTMLInputElement>('#remind');
const saveSettings = () => api.saveSettings({ currency: currency.value, startAtLogin: login.checked, remindAt: remindTime.value });
currency.onchange = saveSettings;
login.onchange = saveSettings;
remindTime.onchange = saveSettings;

api.onAlert(message => {
  $('#alert-list').append(element('li', message));
  $('#alert-card').hidden = false;
});
$<HTMLButtonElement>('#alert-close').onclick = () => {
  $('#alert-list').replaceChildren();
  $('#alert-card').hidden = true;
};
$<HTMLButtonElement>('#test-note').onclick = async () => {
  $('#test-result').textContent = 'Sending…';
  $('#test-result').textContent = await api.testNotification();
};

const options = (names: string[]) => names.map(n => element('option', n));
const expenseNames = () => categories.filter(c => c.type === 'expense').map(c => c.name);
function fillBillCategories() {
  const type = field(billForm, 'type').value as Kind;
  field(billForm, 'category').replaceChildren(...options(categories.filter(c => c.type === type).map(c => c.name)));
}
field(billForm, 'type').onchange = fillBillCategories;

async function plan(run: () => Promise<void>, form?: HTMLFormElement) {
  const error = planner.querySelector('.error')!;
  try { await run(); form?.reset(); fillBillCategories(); error.textContent = ''; await refresh(); }
  catch (e) { error.textContent = (e as Error).message; }
}
budgetForm.onsubmit = event => {
  event.preventDefault();
  const category = field(budgetForm, 'category').value, limit = Number(field(budgetForm, 'limit').value);
  plan(() => api.setBudget(category, limit), budgetForm);
};
billForm.onsubmit = event => {
  event.preventDefault();
  const v = Object.fromEntries(new FormData(billForm)) as Record<string, string>;
  plan(() => api.addBill({ type: v.type as Kind, notes: v.notes, category: v.category,
    amount: Number(v.amount), day: Number(v.day) }), billForm);
};
$('#plan').onclick = () => {
  const whole = element('option', 'Whole month');
  whole.value = '';
  field(budgetForm, 'category').replaceChildren(whole, ...options(expenseNames()));
  fillBillCategories();
  planner.querySelector('.error')!.textContent = '';
  planner.showModal();
};

const quickForm = $<HTMLFormElement>('#quick'), line = $<HTMLInputElement>('#line');
quickForm.onsubmit = async event => {
  event.preventDefault();
  try {
    $('#quick-result').textContent = `Added ${await api.quickEntry(line.value)}`;
    line.value = '';
    await refresh();
  } catch (e) { $('#quick-result').textContent = (e as Error).message; }
};

function showMonth(m: Month) {
  $('#per-day').textContent = money(m.perDay);
  $('#per-day').className = m.left > 0 ? '' : 'out';
  const budgeted = m.budgets.some(b => b.category === '');
  $('#month-note').textContent = !budgeted && !m.earned
    ? 'Set a monthly budget, or add this month’s income, to see your daily amount.'
    : `${money(m.left)} left for ${m.daysLeft} day(s)` +
      (m.upcoming ? `, after ${money(m.upcoming)} of bills still to come` : '') +
      `. Spent today: ${money(m.todaySpent)}.`;
  $('#budget-card').hidden = !m.budgets.length;
  $('#budgets').replaceChildren(...m.budgets.map(b => {
    const box = element('div'), bar = element('progress');
    bar.max = b.limit;
    bar.value = Math.min(b.spent, b.limit);
    bar.className = b.spent > b.limit ? 'over' : b.spent >= b.limit * 0.8 ? 'warn' : '';
    box.append(element('div', `${b.category || 'Whole month'}: ${money(b.spent)} of ${money(b.limit)}`), bar);
    return box;
  }));
  $('#bill-list').replaceChildren(...m.bills.map(b => {
    const item = element('li'), label = element('span', `${b.notes}: ${money(b.amount)}`);
    label.append(element('small', `day ${b.day}, ${b.type}`));
    const remove = element('button', 'Delete');
    remove.onclick = () => plan(() => api.deleteBill(b.id));
    item.append(label, remove);
    return item;
  }));
}
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(b => b.onclick = () => b.closest('dialog')!.close());
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); openEditor(); }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => refresh());
api.onChanged(() => refresh());
refresh().catch(e => toast(e.message));
