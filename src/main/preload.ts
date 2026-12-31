import { contextBridge, ipcRenderer } from 'electron';
import type { Api } from '../shared/types';

// The window gets these named actions only, never ipcRenderer, Node or the file system.
const call = (channel: string) => async (...args: unknown[]) => {
  const reply = await ipcRenderer.invoke(channel, ...args);
  if (reply.error) throw new Error(reply.error);
  return reply.value;
};

const api: Api = {
  dashboard: call('dashboard'),
  categories: call('categories'),
  addTransaction: call('transaction:add'),
  updateTransaction: call('transaction:update'),
  deleteTransaction: call('transaction:delete'),
  addCategory: call('category:add'),
  deleteCategory: call('category:delete'),
  exportCsv: call('csv:export'),
  importCsv: call('csv:import'),
  month: call('month'),
  quickEntry: call('quick:entry'),
  setBudget: call('budget:set'),
  addBill: call('bill:add'),
  deleteBill: call('bill:delete'),
  settings: call('settings'),
  saveSettings: call('settings:save'),
  testNotification: call('notify:test'),
  onAlert: run => { ipcRenderer.on('alert', (_event, message: string) => run(message)); },
  closeQuick: call('quick:close'),
  onChanged: run => { ipcRenderer.on('changed', () => run()); },
};

contextBridge.exposeInMainWorld('fintrack', api);
