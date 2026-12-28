// Local expense database, reports engine (port of Reports.kt), and JSONL backup/restore
import { MONTH_NAMES, formatJalali, jalaliMonthLength, isLeapJalali, parseJalaliString } from './jalali.js';
import { CATEGORIES } from './parser.js';

const KEY_EXPENSES = 'kharj_expenses_v2';
const KEY_DISMISSED = 'kharj_dismissed_v2';
const KEY_PREFS = 'kharj_prefs_v2';
const KEY_BALANCES = 'kharj_balances_v2';

export const DEFAULT_PREFS = {
  palette: 'luxury',      // 'luxury' | 'navy' | 'emerald'
  theme: 'light',         // 'light' | 'dark'
  monthlyBudget: 0,       // Toman (0 = off)
  shortcutSync: false,    // auto-enabled once opened with ?from=shortcut
};

export function toPersianDigits(val) {
  return String(val ?? '').replace(/\d/g, (d) => String.fromCharCode(0x06f0 + Number(d)));
}

export function formatTomanFa(num) {
  const n = Math.round(Number(num) || 0);
  return toPersianDigits(n.toLocaleString('en-US'));
}

export function loadExpenses() {
  try {
    const raw = localStorage.getItem(KEY_EXPENSES);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveExpenses(list) {
  localStorage.setItem(KEY_EXPENSES, JSON.stringify(list));
}

export function loadDismissedKeys() {
  try {
    const raw = localStorage.getItem(KEY_DISMISSED);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list : []);
  } catch {
    return new Set();
  }
}

export function saveDismissedKeys(set) {
  localStorage.setItem(KEY_DISMISSED, JSON.stringify([...set].slice(-1000)));
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY_PREFS);
    return { ...DEFAULT_PREFS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs) {
  localStorage.setItem(KEY_PREFS, JSON.stringify(prefs));
}

export function loadBalances() {
  try {
    const raw = localStorage.getItem(KEY_BALANCES);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveBalances(map) {
  localStorage.setItem(KEY_BALANCES, JSON.stringify(map));
}

export function makeExpenseId() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createExpense({ date, month, note, category, amount, time, type, account, txKey = null }) {
  const parsed = parseJalaliString(date);
  return {
    id: makeExpenseId(),
    date: parsed ? formatJalali(parsed) : String(date),
    month: parsed ? parsed.month : Number(month) || 1,
    note: String(note || '').trim(),
    category: String(category || 'متفرقه'),
    amount: Number(amount) || 0,
    time: String(time || '00:00').trim(),
    type: type === 'نقدی' ? 'نقدی' : 'بانکی',
    account: String(account || (type === 'نقدی' ? 'نقدی' : 'پاسارگاد')),
    txKey: txKey || null,
    createdAt: Date.now(),
  };
}

/** Serialize expenses to JSONL (1 line per record) for On My iPhone/Kharj/expenses.jsonl */
export function expensesToJsonl(list) {
  return list.map((e) => JSON.stringify(e)).join('\n');
}

/** Parse JSONL or JSON array backup file and merge cleanly without duplicates */
export function parseBackupFile(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  }
  const rows = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    try {
      const obj = JSON.parse(l);
      if (obj && typeof obj === 'object' && obj.amount > 0 && obj.date) {
        rows.push(obj);
      }
    } catch {
      // Skip malformed line
    }
  }
  return rows;
}

export function mergeExpenses(existing, incoming) {
  const byId = new Map();
  const seenTxKeys = new Set();
  for (const e of existing) {
    byId.set(e.id, e);
    if (e.txKey) seenTxKeys.add(e.txKey);
  }
  let added = 0;
  for (const raw of incoming) {
    if (raw.txKey && seenTxKeys.has(raw.txKey)) continue;
    if (raw.id && byId.has(raw.id)) continue;
    const norm = raw.id ? raw : createExpense(raw);
    byId.set(norm.id, norm);
    if (norm.txKey) seenTxKeys.add(norm.txKey);
    added++;
  }
  const merged = [...byId.values()].sort(compareExpensesDesc);
  return { merged, added };
}

export function compareExpensesDesc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.time !== b.time) return a.time < b.time ? 1 : -1;
  return (b.createdAt || 0) - (a.createdAt || 0);
}

export function compareExpensesAsc(a, b) {
  return -compareExpensesDesc(a, b);
}

// ---------- Calendar & Report Helpers (port of Reports.kt / Jalali.kt) ----------
export function shiftDay(d, step) {
  let { year, month, day } = d;
  day += step;
  while (day < 1) {
    month--;
    if (month < 1) { month = 12; year--; }
    day += jalaliMonthLength(year, month);
  }
  while (day > jalaliMonthLength(year, month)) {
    day -= jalaliMonthLength(year, month);
    month++;
    if (month > 12) { month = 1; year++; }
  }
  return { year, month, day };
}

export function shiftMonth(d, step) {
  const idx = d.year * 12 + (d.month - 1) + step;
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  return { year, month, day: Math.min(d.day, jalaliMonthLength(year, month)) };
}

export function periodPrefix(dateObj, mode) {
  const full = formatJalali(dateObj);
  if (mode === 'day') return full;
  if (mode === 'month') return full.slice(0, 7);
  return full.slice(0, 4);
}

export function periodLabel(dateObj, mode) {
  if (mode === 'day') return `${toPersianDigits(dateObj.day)} ${MONTH_NAMES[dateObj.month - 1]} ${toPersianDigits(dateObj.year)}`;
  if (mode === 'month') return `${MONTH_NAMES[dateObj.month - 1]} ${toPersianDigits(dateObj.year)}`;
  return `سال ${toPersianDigits(dateObj.year)}`;
}

export function inPeriod(expenses, prefix) {
  return expenses.filter((e) => e.date && e.date.startsWith(prefix));
}

export function sumPeriod(expenses, prefix) {
  return inPeriod(expenses, prefix).reduce((s, e) => s + (Number(e.amount) || 0), 0);
}

export function byCategory(expenses, prefix) {
  const map = new Map();
  for (const e of inPeriod(expenses, prefix)) {
    const cur = map.get(e.category) || { label: e.category, count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Number(e.amount) || 0;
    map.set(e.category, cur);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

export function byAccount(expenses, prefix) {
  const map = new Map();
  for (const e of inPeriod(expenses, prefix)) {
    const key = e.account || (e.type === 'نقدی' ? 'نقدی' : 'بانکی');
    const cur = map.get(key) || { label: key, type: e.type, count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Number(e.amount) || 0;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

/** Series grouped by day (length=10) or month (length=7), oldest first */
export function series(expenses, prefix, length) {
  const map = new Map();
  for (const e of inPeriod(expenses, prefix)) {
    const label = e.date.slice(0, length);
    const cur = map.get(label) || { label, count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Number(e.amount) || 0;
    map.set(label, cur);
  }
  return [...map.values()].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

export function categoryMatrix(expenses, todayObj) {
  const dayP = periodPrefix(todayObj, 'day');
  const monthP = periodPrefix(todayObj, 'month');
  const yearP = periodPrefix(todayObj, 'year');
  const sumCat = (p, name) =>
    inPeriod(expenses, p)
      .filter((e) => e.category === name)
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);

  return CATEGORIES.map((c) => ({
    label: c.name,
    day: sumCat(dayP, c.name),
    month: sumCat(monthP, c.name),
    year: sumCat(yearP, c.name),
  }));
}

export function periodInsight(expenses, mode, dateObj, todayObj) {
  const curPrefix = periodPrefix(dateObj, mode);
  const prevDate =
    mode === 'day'
      ? shiftDay(dateObj, -1)
      : mode === 'month'
        ? shiftMonth(dateObj, -1)
        : { year: dateObj.year - 1, month: 1, day: 1 };
  const prevPrefix = periodPrefix(prevDate, mode);

  const currentTotal = sumPeriod(expenses, curPrefix);
  const previousTotal = sumPeriod(expenses, prevPrefix);
  const delta = currentTotal - previousTotal;
  const deltaPercent = previousTotal > 0 ? Math.round((delta * 100) / previousTotal) : null;

  let elapsedDays = 1;
  if (mode === 'month') {
    elapsedDays =
      dateObj.year === todayObj.year && dateObj.month === todayObj.month
        ? Math.max(1, todayObj.day)
        : jalaliMonthLength(dateObj.year, dateObj.month);
  } else if (mode === 'year') {
    if (dateObj.year === todayObj.year) {
      let d = todayObj.day;
      for (let m = 1; m < todayObj.month; m++) d += jalaliMonthLength(todayObj.year, m);
      elapsedDays = Math.max(1, d);
    } else {
      elapsedDays = isLeapJalali(dateObj.year) ? 366 : 365;
    }
  }

  const dailyAvg = Math.round(currentTotal / elapsedDays);
  const projectedMonth =
    mode === 'month' && dateObj.year === todayObj.year && dateObj.month === todayObj.month && currentTotal > 0
      ? dailyAvg * jalaliMonthLength(dateObj.year, dateObj.month)
      : null;

  return {
    currentTotal,
    previousTotal,
    delta,
    deltaPercent,
    dailyAvg,
    projectedMonth,
    count: inPeriod(expenses, curPrefix).length,
  };
}
