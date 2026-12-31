import type { Api } from '../shared/types';

const api = (window as unknown as { fintrack: Api }).fintrack;
const line = document.querySelector<HTMLInputElement>('#line')!;
const result = document.querySelector('#result')!;

document.querySelector<HTMLFormElement>('#quick')!.onsubmit = async event => {
  event.preventDefault();
  try {
    result.textContent = await api.quickEntry(line.value);
    line.disabled = true;
    setTimeout(() => api.closeQuick(), 1400);
  } catch (error) { result.textContent = (error as Error).message; }
};
document.addEventListener('keydown', e => { if (e.key === 'Escape') api.closeQuick(); });
