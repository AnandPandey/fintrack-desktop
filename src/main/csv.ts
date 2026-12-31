/** Reads CSV text, including quoted fields that contain commas, quotes or new lines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (body[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ''));
}

// A cell that starts with one of these is run as a formula by spreadsheet apps.
const RISKY = /^[=+\-@\t\r]/;

export function toCsv(rows: (string | number)[][]): string {
  return rows.map(r => r.map(value => {
    let s = String(value);
    if (typeof value === 'string' && RISKY.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n') + '\r\n';
}

export const unguard = (s: string): string => (s.startsWith("'") && RISKY.test(s.slice(1)) ? s.slice(1) : s);
