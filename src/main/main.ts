import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, Tray, type IpcMainInvokeEvent } from 'electron';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { alerts, Store } from './store';

const SHORTCUT = 'CommandOrControl+Shift+E';
const PAGE = join(__dirname, 'renderer', 'index.html');
const QUICK = join(__dirname, 'renderer', 'quick.html');
const ICON = join(__dirname, 'icon.png');
const PREFS = { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false };
// The local date, not UTC.
const today = () => new Date().toLocaleDateString('en-CA');

if (process.env.FINTRACK_DATA) app.setPath('userData', process.env.FINTRACK_DATA);

let win: BrowserWindow | null = null;
let quick: BrowserWindow | null = null;
let tray: Tray | null = null;   // kept in a variable so it is not garbage collected
let store: Store;
let quitting = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 780, minWidth: 720, minHeight: 560, show: false, icon: ICON, title: 'FinTrack',
    webPreferences: PREFS,
  });
  win.removeMenu();
  win.loadFile(PAGE);
  win.once('ready-to-show', () => win?.show());
  // The app is a single local page: block navigation and new windows.
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Closing hides to the tray; "Quit" in the tray menu exits.
  win.on('close', e => { if (!quitting && tray) { e.preventDefault(); win?.hide(); } });
  win.on('closed', () => { win = null; });
}

function show() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** A one-line box that opens over whatever you are doing. */
function quickAdd() {
  if (quick) return quick.focus();
  quick = new BrowserWindow({
    width: 520, height: 150, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, center: true,
    show: false, icon: ICON, webPreferences: PREFS,
  });
  quick.loadFile(QUICK);
  quick.once('ready-to-show', () => { quick?.show(); quick?.focus(); });
  quick.on('blur', () => quick?.close());
  quick.on('closed', () => { quick = null; });
  quick.webContents.on('will-navigate', e => e.preventDefault());
}

const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: store.setting('currency', 'INR') }).format(n);

const live = new Set<Notification>();   // held so Windows events and clicks are not lost

/** Shows a system notification and reports what the system said about it. */
function popUp(body: string, onClick: () => void = show): Promise<string> {
  if (!Notification.isSupported()) return Promise.resolve('This system does not support notifications.');
  const note = new Notification({ title: 'FinTrack', body, icon: ICON });
  live.add(note);
  if (live.size > 20) live.delete(live.values().next().value!);
  return new Promise(done => {
    note.on('click', () => onClick());
    note.on('show', () => done('The system accepted the pop-up. If you did not see it, check Do not disturb and notification settings.'));
    note.on('failed', (_event, error) => done(`The system refused the pop-up: ${error}`));
    setTimeout(() => done('The system did not answer.'), 5000);
    note.show();
  });
}

/** Alerts also appear inside the app, in case the system hides the pop-up. */
function notify(body: string, onClick?: () => void) {
  win?.webContents.send('alert', body);
  void popUp(body, onClick);
}

function remind() {
  for (const r of store.reminders(today(), new Date().toTimeString().slice(0, 5))) {
    notify(r.message, r.kind === 'log' ? quickAdd : show);
  }
}

/** Brings the tray text and any open window up to date. */
function changed() {
  const m = store.month(today());
  tray?.setToolTip(`FinTrack: ${money(m.perDay)} a day left, ${money(m.todaySpent)} spent today`);
  win?.webContents.send('changed');
}

/** Runs a change, then warns if it pushed a budget over a line. */
function withAlerts<T>(change: () => T): T {
  const before = store.month(today());
  const result = change();
  for (const message of alerts(before, store.month(today()))) notify(message);
  changed();
  return result;
}

function postBills() {
  const count = withAlerts(() => store.postDue(today()));
  if (count) notify(`Recorded ${count} scheduled payment(s).`);
}

function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  } catch { return; }   // some Linux desktops have no tray
  tray.setToolTip('FinTrack');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open FinTrack', click: show },
    { label: 'Quick add', accelerator: SHORTCUT, click: quickAdd },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
  tray.on('click', show);
}

/** Registers a handler that only answers our own page and returns errors as data. */
function handle(channel: string, run: (...args: any[]) => unknown) {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args) => {
    const url = event.senderFrame?.url;
    if (url !== pathToFileURL(PAGE).href && url !== pathToFileURL(QUICK).href) return { error: 'Blocked.' };
    try { return { value: await run(...args) }; }
    catch (error) { return { error: error instanceof Error ? error.message : 'Something went wrong.' }; }
  });
}

function registerHandlers() {
  handle('dashboard', range => store.dashboard(range));
  handle('categories', () => store.categories());
  handle('transaction:add', t => withAlerts(() => store.add(t)));
  handle('transaction:update', (id, t) => withAlerts(() => store.update(Number(id), t)));
  handle('month', () => store.month(today()));
  handle('quick:entry', line => {
    const t = withAlerts(() => store.quick(String(line).slice(0, 600), today()));
    return `${t.type === 'income' ? '+' : ''}${money(t.amount)} in ${t.category}. ${money(store.month(today()).perDay)} a day left.`;
  });
  handle('notify:test', () => popUp('This is a test notification.'));
  handle('quick:close', () => { quick?.close(); });
  handle('budget:set', (category, limit) => { store.setBudget(category, limit); changed(); });
  handle('bill:add', bill => { store.addBill(bill, today()); postBills(); });
  handle('bill:delete', id => { store.removeBill(Number(id)); changed(); });
  handle('settings', () => ({ currency: store.setting('currency', 'INR'), startAtLogin: app.getLoginItemSettings().openAtLogin,
    remindAt: store.setting('remindAt', '21:00') }));
  handle('settings:save', s => {
    if (['INR', 'USD', 'EUR', 'GBP'].includes(s?.currency)) store.saveSetting('currency', s.currency);
    if (/^(([01]\d|2[0-3]):[0-5]\d)?$/.test(s?.remindAt)) store.saveSetting('remindAt', s.remindAt);
    app.setLoginItemSettings({ openAtLogin: Boolean(s?.startAtLogin) });
    changed();
  });
  handle('transaction:delete', async id => {
    const { response } = await dialog.showMessageBox(win!, {
      type: 'warning', buttons: ['Cancel', 'Delete'], defaultId: 0, cancelId: 0, message: 'Delete this transaction?',
    });
    if (response !== 1) return false;
    store.remove(Number(id));
    changed();
    return true;
  });
  handle('category:add', (name, type) => store.addCategory(name, type));
  handle('category:delete', id => store.removeCategory(Number(id)));
  handle('csv:export', async range => {
    const { filePath } = await dialog.showSaveDialog(win!, {
      defaultPath: join(app.getPath('documents'), 'fintrack-transactions.csv'),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (!filePath) return null;
    writeFileSync(filePath, store.exportCsv(range), 'utf8');
    return filePath;
  });
  handle('csv:import', async () => {
    const { filePaths } = await dialog.showOpenDialog(win!, {
      properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (!filePaths[0]) return null;
    if (statSync(filePaths[0]).size > 5_000_000) throw new Error('That file is larger than 5 MB.');
    return withAlerts(() => store.importCsv(readFileSync(filePaths[0], 'utf8')));
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show);
  app.whenReady().then(() => {
    app.setAppUserModelId('com.anandpandey.fintrack');
    // A fixed ID, so Windows recognises the app across restarts and updates.
    if (process.platform === 'win32') app.setToastActivatorCLSID('{6B0F4C2A-9D1E-4A57-B3C8-2F7E91A5D406}');
    store = new Store(join(app.getPath('userData'), 'fintrack.db'));
    registerHandlers();
    createWindow();
    createTray();
    postBills();
    setInterval(postBills, 15 * 60 * 1000);   // catches bills and the new day while running
    remind();
    setInterval(remind, 60 * 1000);
    if (!globalShortcut.register(SHORTCUT, quickAdd)) console.warn(`${SHORTCUT} is taken by another app.`);
    app.on('activate', show);
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); store?.close(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
