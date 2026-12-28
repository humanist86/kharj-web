import { MONTH_NAMES, formatJalali, normalizeDigits, nowTehran, parseJalaliString } from './jalali.js';
import {
  CATEGORIES,
  SMS_SEPARATOR,
  formatToman,
  matchCategoryFromVoice,
  parsePendingQueue,
} from './parser.js';
import {
  byAccount,
  byCategory,
  compareExpensesDesc,
  createExpense,
  expensesToJsonl,
  formatTomanFa,
  loadBalances,
  loadDismissedKeys,
  loadExpenses,
  loadPrefs,
  mergeExpenses,
  parseBackupFile,
  periodInsight,
  periodLabel,
  periodPrefix,
  saveBalances,
  saveDismissedKeys,
  saveExpenses,
  savePrefs,
  series,
  shiftDay,
  shiftMonth,
  sumPeriod,
  toPersianDigits,
} from './store.js';
import { generateKharjXlsxBytes } from './xlsx-export.js';

const SHORTCUT_SAVE_NAME = 'Kharj-Save';
const SR = 16000;
const MAX_REC_SEC = 15;
const SILENCE_STOP_MS = 1600;
const CAT_COLORS = [
  '#c8933e', '#5d3a24', '#0d6e6e', '#2563eb', '#dc2626',
  '#7c3aed', '#16a34a', '#db2777', '#ea580c', '#64748b',
];

const $ = (s) => document.querySelector(s);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------- App State ----------
const todayInfo = nowTehran();
const state = {
  nav: 'home',
  expenses: loadExpenses().sort(compareExpensesDesc),
  dismissed: loadDismissedKeys(),
  prefs: loadPrefs(),
  balances: loadBalances(),
  search: '',
  catFilter: 'ALL',
  reportMode: 'month',
  reportDate: { ...todayInfo.jalali },

  // Pending bank SMS queue
  pending: [],
  pendingIdx: 0,
  batchSaved: [],

  // Active modal sheet
  sheetMode: null, // 'bank' | 'cash' | 'edit'
  editingId: null,
  selectedCategory: null,

  // Shenava ASR state
  asrReady: false,
  asrBusy: false,
  recording: false,
};

// ---------- Theme & Palette ----------
function applyTheme() {
  document.documentElement.dataset.palette = state.prefs.palette;
  document.documentElement.dataset.theme = state.prefs.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.content = state.prefs.theme === 'dark' ? '#120d0a'
      : state.prefs.palette === 'navy' ? '#1e3a5f'
        : state.prefs.palette === 'emerald' ? '#0d6e6e'
          : '#5d3a24';
  }
  $('#theme-toggle-btn').textContent = state.prefs.theme === 'dark' ? '☀️' : '🌙';
  $('#set-theme-btn').textContent = state.prefs.theme === 'dark' ? 'تاریک' : 'روشن';
  for (const btn of document.querySelectorAll('.palette-card')) {
    btn.classList.toggle('active', btn.dataset.pal === state.prefs.palette);
  }
  $('#set-sync-btn').textContent = state.prefs.shortcutSync ? 'روشن ✅' : 'خاموش';
  $('#set-budget-lbl').textContent =
    state.prefs.monthlyBudget > 0 ? `${formatTomanFa(state.prefs.monthlyBudget)} تومان` : 'تنظیم نشده';
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2700);
}

// ---------- Navigation ----------
function setNav(nav) {
  state.nav = nav;
  for (const sec of ['home', 'reports', 'settings']) {
    $(`#screen-${sec}`).classList.toggle('hidden', sec !== nav);
  }
  for (const btn of document.querySelectorAll('.nav-btn')) {
    btn.classList.toggle('active', btn.dataset.nav === nav);
  }
  if (nav === 'home') renderHome();
  else if (nav === 'reports') renderReports();
  else renderSettings();
}

for (const btn of document.querySelectorAll('.nav-btn')) {
  btn.onclick = () => setNav(btn.dataset.nav);
}

// ---------- Shortcut Sync (On My iPhone/Kharj/expenses.jsonl & pending.txt) ----------
function syncToOnMyIphone({ newRows = [], updatePending = false, remainingPending = '' }) {
  if (!state.prefs.shortcutSync) return;
  const jsonlLines = newRows.map((r) => JSON.stringify(r)).join('\n');
  const payload = {
    jsonl: jsonlLines,
    hasRows: newRows.length > 0 ? 1 : 0,
    updatePending: updatePending ? 1 : 0,
    remainingPending,
  };
  const url = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_SAVE_NAME)}&input=text&text=${encodeURIComponent(JSON.stringify(payload))}`;
  setTimeout(() => { window.location.href = url; }, 180);
}

// ---------- Render Home ----------
function catMeta(name) {
  return CATEGORIES.find((c) => c.name === name) || { name, icon: '📦' };
}

function renderPendingBanner() {
  const rem = state.pending.length - state.pendingIdx;
  const banner = $('#pending-banner');
  if (rem <= 0) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  $('#pending-title').textContent = `${toPersianDigits(rem)} پیامک برداشت بانکی در انتظار تکمیل`;
  const nextTx = state.pending[state.pendingIdx];
  $('#pending-sub').textContent = `${formatTomanFa(nextTx.amountToman)} تومان · ${nextTx.account}`;
}

function renderHome() {
  const now = nowTehran();
  $('#today-label').textContent = `امروز ${toPersianDigits(now.day || now.jalali.day)} ${MONTH_NAMES[now.jalali.month - 1]} ${toPersianDigits(now.jalali.year)}`;

  const dayP = periodPrefix(now.jalali, 'day');
  const monthP = periodPrefix(now.jalali, 'month');
  const yearP = periodPrefix(now.jalali, 'year');

  const daySum = sumPeriod(state.expenses, dayP);
  const monthSum = sumPeriod(state.expenses, monthP);
  const yearSum = sumPeriod(state.expenses, yearP);
  const monthCount = state.expenses.filter((e) => e.date.startsWith(monthP)).length;

  $('#hero-month-title').textContent = `مجموع خرج ${MONTH_NAMES[now.jalali.month - 1]} ${toPersianDigits(now.jalali.year)}`;
  $('#hero-month-count').textContent = `${toPersianDigits(monthCount)} خرج`;
  $('#hero-month-sum').textContent = formatTomanFa(monthSum);
  $('#hero-day-sum').textContent = `${formatTomanFa(daySum)} تومان`;
  $('#hero-year-sum').textContent = `${formatTomanFa(yearSum)} تومان`;

  // Budget bar
  const bWrap = $('#budget-wrap');
  if (state.prefs.monthlyBudget > 0) {
    bWrap.classList.remove('hidden');
    const pct = Math.round((monthSum * 100) / state.prefs.monthlyBudget);
    $('#budget-label').textContent = `بودجه: ${formatTomanFa(state.prefs.monthlyBudget)} تومان`;
    $('#budget-pct').textContent = `${toPersianDigits(pct)}٪`;
    const fill = $('#budget-fill');
    fill.style.width = `${Math.min(100, pct)}%`;
    fill.classList.toggle('over', pct > 100);
  } else {
    bWrap.classList.add('hidden');
  }

  // Bank cards carousel
  const accs = byAccount(state.expenses, monthP);
  const defaultAccounts = ['پاسارگاد (282.7000)', 'پاسارگاد (395.8000)', 'نقدی'];
  const mergedAccs = [];
  const seenAcc = new Set();
  for (const a of accs) { mergedAccs.push(a); seenAcc.add(a.label); }
  for (const name of defaultAccounts) {
    if (!seenAcc.has(name)) mergedAccs.push({ label: name, type: name === 'نقدی' ? 'نقدی' : 'بانکی', count: 0, amount: 0 });
  }
  const carousel = $('#bank-carousel');
  carousel.replaceChildren();
  mergedAccs.forEach((a, i) => {
    const div = document.createElement('div');
    const cls = a.label === 'نقدی' ? 'cash' : i % 2 === 0 ? 'b1' : 'b2';
    div.className = `bank-card ${cls}`;
    const bal = state.balances[a.label];
    const balHtml = bal ? `<div class="bank-card-sub">آخرین مانده: ${formatTomanFa(Math.round(bal / 10))} تومان</div>` : `<div class="bank-card-sub">${toPersianDigits(a.count)} تراکنش در این ماه</div>`;
    div.innerHTML = `
      <div class="bank-card-top">
        <span>${a.label === 'نقدی' ? '💵 کیف پول نقدی' : '💳 بانک پاسارگاد'}</span>
        <span class="bank-card-num">${a.label.replace('پاسارگاد ', '')}</span>
      </div>
      <div class="bank-card-val">${formatTomanFa(a.amount)} <span style="font-size:11px;font-weight:600">تومان</span></div>
      ${balHtml}
    `;
    carousel.appendChild(div);
  });

  // Category filter chips
  const chips = $('#cat-filter-chips');
  chips.replaceChildren();
  const chipOpts = [{ name: 'ALL', label: 'همه' }, ...CATEGORIES.map((c) => ({ name: c.name, label: `${c.icon} ${c.name}` }))];
  for (const opt of chipOpts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `filter-chip${state.catFilter === opt.name ? ' active' : ''}`;
    b.textContent = opt.label;
    b.onclick = () => { state.catFilter = opt.name; renderHome(); };
    chips.appendChild(b);
  }

  // Filtered expense list
  const q = state.search.trim().toLowerCase();
  const filtered = state.expenses.filter((e) => {
    if (state.catFilter !== 'ALL' && e.category !== state.catFilter) return false;
    if (!q) return true;
    return (
      (e.note || '').toLowerCase().includes(q) ||
      (e.category || '').toLowerCase().includes(q) ||
      (e.account || '').toLowerCase().includes(q) ||
      (e.date || '').includes(q)
    );
  });

  $('#list-count-lbl').textContent = `${toPersianDigits(filtered.length)} مورد`;
  const listEl = $('#expense-list');
  listEl.replaceChildren();

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card empty-state';
    empty.innerHTML = `
      <div class="big-ico">✨</div>
      <h3>هنوز خرجی ثبت نشده</h3>
      <p>برای ثبت خرج نقدی دکمه <b>+</b> پایین صفحه را بزن، یا از بخش تنظیمات «تست با پیامک نمونه پاسارگاد» را امتحان کن.</p>
    `;
    listEl.appendChild(empty);
    return;
  }

  for (const exp of filtered.slice(0, 120)) {
    const meta = catMeta(exp.category);
    const row = document.createElement('div');
    row.className = 'tx-item';
    row.onclick = () => openEditSheet(exp);
    row.innerHTML = `
      <div class="tx-ico">${meta.icon}</div>
      <div class="tx-body">
        <div class="tx-title">${exp.category}</div>
        ${exp.note ? `<div class="tx-note">${escapeHtml(exp.note)}</div>` : ''}
        <div class="tx-sub">
          <span>${toPersianDigits(exp.date)} · ${toPersianDigits(exp.time)}</span>
          <span>${escapeHtml(exp.account)}</span>
        </div>
      </div>
      <div class="tx-right">
        <div class="tx-price">${formatTomanFa(exp.amount)}</div>
        <span class="tx-unit">تومان</span>
      </div>
    `;
    listEl.appendChild(row);
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

$('#search-input').addEventListener('input', (e) => {
  state.search = e.target.value;
  renderHome();
});

// ---------- Render Reports ----------
function renderReports() {
  for (const btn of document.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === state.reportMode);
  }
  const now = nowTehran();
  const prefix = periodPrefix(state.reportDate, state.reportMode);
  $('#rep-period-label').textContent = periodLabel(state.reportDate, state.reportMode);

  const ins = periodInsight(state.expenses, state.reportMode, state.reportDate, now.jalali);
  const deltaStr =
    ins.deltaPercent === null
      ? 'دوره قبل خالی'
      : ins.delta >= 0
        ? `<span class="delta-up">+${toPersianDigits(ins.deltaPercent)}٪ بیشتر</span>`
        : `<span class="delta-down">${toPersianDigits(Math.abs(ins.deltaPercent))}٪ کمتر</span>`;

  $('#insight-grid').innerHTML = `
    <div class="insight-tile">
      <small>مجموع این دوره (${toPersianDigits(ins.count)} خرج)</small>
      <strong>${formatTomanFa(ins.currentTotal)} تومان</strong>
    </div>
    <div class="insight-tile">
      <small>مقایسه با دوره قبل</small>
      <strong>${deltaStr}</strong>
    </div>
    <div class="insight-tile">
      <small>میانگین روزانه</small>
      <strong>${formatTomanFa(ins.dailyAvg)} تومان</strong>
    </div>
    <div class="insight-tile">
      <small>${ins.projectedMonth ? 'پیش‌بینی آخر ماه' : 'مجموع دوره قبل'}</small>
      <strong>${formatTomanFa(ins.projectedMonth ?? ins.previousTotal)} تومان</strong>
    </div>
  `;

  // Category breakdown + SVG Donut
  const cats = byCategory(state.expenses, prefix);
  const total = ins.currentTotal;
  const donutBox = $('#donut-container');
  const barsBox = $('#cat-bars');
  donutBox.replaceChildren();
  barsBox.replaceChildren();

  if (cats.length === 0) {
    donutBox.innerHTML = `<div class="empty-state" style="padding:18px 0"><p>در این بازه خرجی ثبت نشده است.</p></div>`;
  } else {
    const r = 48;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    const circles = cats
      .map((c, i) => {
        const frac = total > 0 ? c.amount / total : 0;
        const dash = frac * circ;
        const el = `<circle cx="64" cy="64" r="${r}" fill="none" stroke="${CAT_COLORS[i % CAT_COLORS.length]}" stroke-width="18" stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"/>`;
        offset += dash;
        return el;
      })
      .join('');

    const legend = cats
      .slice(0, 5)
      .map((c, i) => {
        const pct = total > 0 ? Math.round((c.amount * 100) / total) : 0;
        return `<div class="legend-row"><span class="legend-dot" style="background:${CAT_COLORS[i % CAT_COLORS.length]}"></span><span class="legend-name">${c.label}</span><strong>${toPersianDigits(pct)}٪</strong></div>`;
      })
      .join('');

    donutBox.innerHTML = `
      <div class="donut-wrap">
        <svg class="donut-svg" viewBox="0 0 128 128">
          <circle cx="64" cy="64" r="${r}" fill="none" stroke="var(--card-soft)" stroke-width="18"/>
          ${circles}
        </svg>
        <div class="donut-legend">${legend}</div>
      </div>
    `;

    cats.forEach((c, i) => {
      const pct = total > 0 ? Math.round((c.amount * 100) / total) : 0;
      const meta = catMeta(c.label);
      const row = document.createElement('div');
      row.className = 'cat-bar-row';
      row.innerHTML = `
        <div class="cat-bar-top">
          <span>${meta.icon} <b>${c.label}</b> <small style="color:var(--muted)">(${toPersianDigits(c.count)})</small></span>
          <span><b>${formatTomanFa(c.amount)}</b> <small style="color:var(--muted)">تومان · ${toPersianDigits(pct)}٪</small></span>
        </div>
        <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${pct}%;background:${CAT_COLORS[i % CAT_COLORS.length]}"></div></div>
      `;
      barsBox.appendChild(row);
    });
  }

  // Daily or Monthly Series Chart
  const len = state.reportMode === 'year' ? 7 : 10;
  $('#series-title').textContent = state.reportMode === 'year' ? 'جمع ماهانه' : 'جمع روزانه';
  const ser = series(state.expenses, prefix, len);
  const chartEl = $('#bar-chart');
  const listEl = $('#series-list');
  chartEl.replaceChildren();
  listEl.replaceChildren();

  if (ser.length === 0) {
    chartEl.innerHTML = `<div style="width:100%;text-align:center;color:var(--muted);font-size:12.5px;align-self:center">داده‌ای برای نمایش نمودار نیست</div>`;
  } else {
    const maxV = Math.max(...ser.map((x) => x.amount), 1);
    for (const item of ser) {
      const h = Math.max(6, Math.round((item.amount / maxV) * 96));
      const shortLbl = len === 7 ? MONTH_NAMES[Number(item.label.slice(5, 7)) - 1]?.slice(0, 3) || item.label : toPersianDigits(item.label.slice(8, 10));
      const col = document.createElement('div');
      col.className = 'bar-col';
      col.innerHTML = `<div class="bar-stick" style="height:${h}px"></div><span class="bar-lbl">${shortLbl}</span>`;
      chartEl.appendChild(col);
    }
    for (const item of [...ser].reverse()) {
      const lbl = len === 7
        ? `${MONTH_NAMES[Number(item.label.slice(5, 7)) - 1]} ${toPersianDigits(item.label.slice(0, 4))}`
        : toPersianDigits(item.label);
      const r = document.createElement('div');
      r.className = 'setting-row';
      r.style.padding = '8px 0';
      r.innerHTML = `<span>${lbl} <small style="color:var(--muted)">(${toPersianDigits(item.count)} خرج)</small></span><strong>${formatTomanFa(item.amount)} تومان</strong>`;
      listEl.appendChild(r);
    }
  }
}

for (const btn of document.querySelectorAll('.seg-btn')) {
  btn.onclick = () => { state.reportMode = btn.dataset.mode; renderReports(); };
}
$('#rep-prev').onclick = () => {
  if (state.reportMode === 'day') state.reportDate = shiftDay(state.reportDate, -1);
  else if (state.reportMode === 'month') state.reportDate = shiftMonth(state.reportDate, -1);
  else state.reportDate = { ...state.reportDate, year: state.reportDate.year - 1 };
  renderReports();
};
$('#rep-next').onclick = () => {
  if (state.reportMode === 'day') state.reportDate = shiftDay(state.reportDate, 1);
  else if (state.reportMode === 'month') state.reportDate = shiftMonth(state.reportDate, 1);
  else state.reportDate = { ...state.reportDate, year: state.reportDate.year + 1 };
  renderReports();
};

// ---------- Settings ----------
function renderSettings() {
  applyTheme();
  $('#set-asr-detail').textContent = state.asrReady ? 'شنوا آفلاین (INT8) آماده و فعال ✅' : 'در حال بارگذاری مدل...';
}

for (const btn of document.querySelectorAll('.palette-card')) {
  btn.onclick = () => {
    state.prefs.palette = btn.dataset.pal;
    savePrefs(state.prefs);
    applyTheme();
  };
}

function toggleDark() {
  state.prefs.theme = state.prefs.theme === 'dark' ? 'light' : 'dark';
  savePrefs(state.prefs);
  applyTheme();
}
$('#theme-toggle-btn').onclick = toggleDark;
$('#set-theme-btn').onclick = toggleDark;

$('#set-budget-btn').onclick = () => {
  const raw = prompt('بودجه ماهانه به تومان (برای خاموش کردن 0 بزن):', String(state.prefs.monthlyBudget || ''));
  if (raw === null) return;
  const n = Number(normalizeDigits(raw).replace(/[^\d]/g, '')) || 0;
  state.prefs.monthlyBudget = n;
  savePrefs(state.prefs);
  applyTheme();
  renderHome();
  showToast(n > 0 ? `بودجه روی ${formatTomanFa(n)} تومان تنظیم شد` : 'بودجه ماهانه خاموش شد');
};

$('#set-sync-btn').onclick = () => {
  state.prefs.shortcutSync = !state.prefs.shortcutSync;
  savePrefs(state.prefs);
  applyTheme();
  showToast(state.prefs.shortcutSync ? 'همگام‌سازی خودکار با حافظه گوشی روشن شد' : 'همگام‌سازی Shortcuts خاموش شد');
};

// ---------- Excel Export (.xlsx) ----------
async function exportExcel() {
  if (state.expenses.length === 0) {
    showToast('اول حداقل یک خرج ثبت کن تا اکسل بسازم');
    return;
  }
  try {
    const now = nowTehran();
    const bytes = await generateKharjXlsxBytes(state.expenses, now.jalali);
    const filename = `kharj-${now.date.replace(/\//g, '-')}.xlsx`;
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const file = new File([blob], filename, { type: blob.type });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'گزارش اکسل خرج' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    showToast('فایل اکسل ۵ شیته آماده شد 📊');
  } catch (e) {
    if (e && e.name !== 'AbortError') showToast('خطا در ساخت اکسل: ' + e.message);
  }
}

$('#home-excel-link').onclick = exportExcel;
$('#rep-excel-btn').onclick = exportExcel;
$('#set-excel-btn').onclick = exportExcel;

// ---------- Backup & Restore (.jsonl on On My iPhone) ----------
$('#set-backup-btn').onclick = async () => {
  const text = expensesToJsonl(state.expenses);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const file = new File([blob], 'expenses.jsonl', { type: 'text/plain' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'پشتیبان خرج' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'expenses.jsonl';
      a.click();
    }
    showToast('فایل پشتیبان آماده ذخیره در On My iPhone است');
  } catch {}
};

$('#set-restore-btn').onclick = () => $('#restore-file-input').click();
$('#restore-file-input').onchange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const txt = await file.text();
    const incoming = parseBackupFile(txt);
    const { merged, added } = mergeExpenses(state.expenses, incoming);
    state.expenses = merged;
    saveExpenses(state.expenses);
    renderHome();
    showToast(`${toPersianDigits(added)} خرج از فایل حافظه گوشی بازیابی شد ✅`);
  } catch {
    showToast('فرمت فایل پشتیبان معتبر نیست');
  }
};

// ---------- Bottom Sheet Modal (Bank SMS / Cash / Edit) ----------
function buildSheetCategories() {
  const grid = $('#sheet-cats');
  grid.replaceChildren();
  for (const cat of CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cat-btn${state.selectedCategory === cat.name ? ' selected' : ''}`;
    btn.dataset.cat = cat.name;
    btn.innerHTML = `<span>${cat.icon}</span><span>${cat.name}</span>`;
    btn.onclick = () => selectSheetCategory(cat.name);
    grid.appendChild(btn);
  }
}

function selectSheetCategory(name) {
  state.selectedCategory = name;
  for (const btn of document.querySelectorAll('#sheet-cats .cat-btn')) {
    btn.classList.toggle('selected', btn.dataset.cat === name);
  }
}

function openCashSheet() {
  const now = nowTehran();
  state.sheetMode = 'cash';
  state.editingId = null;
  state.selectedCategory = null;
  $('#sheet-title').textContent = 'ثبت خرج نقدی';
  $('#sheet-bank-hero').classList.add('hidden');
  $('#sheet-form-fields').classList.remove('hidden');
  $('#sheet-extra-actions').classList.add('hidden');
  $('#sheet-save').textContent = 'ثبت خرج نقدی';
  $('#f-amount').value = '';
  $('#f-date').value = now.date;
  $('#f-time').value = now.time;
  $('#f-note').value = '';
  buildSheetCategories();
  $('#modal-backdrop').classList.remove('hidden');
}

function openEditSheet(exp) {
  state.sheetMode = 'edit';
  state.editingId = exp.id;
  state.selectedCategory = exp.category;
  $('#sheet-title').textContent = `ویرایش خرج (${exp.account})`;
  $('#sheet-bank-hero').classList.add('hidden');
  $('#sheet-form-fields').classList.remove('hidden');
  $('#sheet-extra-actions').classList.remove('hidden');
  $('#sheet-not-expense').classList.add('hidden');
  $('#sheet-later').classList.add('hidden');
  $('#sheet-delete').classList.remove('hidden');
  $('#sheet-save').textContent = 'ذخیره تغییرات';
  $('#f-amount').value = formatToman(exp.amount);
  $('#f-date').value = exp.date;
  $('#f-time').value = exp.time;
  $('#f-note').value = exp.note || '';
  buildSheetCategories();
  $('#modal-backdrop').classList.remove('hidden');
}

function openBankSheet() {
  const tx = state.pending[state.pendingIdx];
  if (!tx) { closeSheet(); return; }
  state.sheetMode = 'bank';
  state.editingId = null;
  state.selectedCategory = null;
  $('#sheet-title').textContent = 'ثبت پیامک بانکی';
  $('#sheet-bank-hero').classList.remove('hidden');
  $('#sheet-form-fields').classList.add('hidden');
  $('#sheet-extra-actions').classList.remove('hidden');
  $('#sheet-not-expense').classList.remove('hidden');
  $('#sheet-delete').classList.add('hidden');
  $('#sheet-later').classList.toggle('hidden', state.pending.length - state.pendingIdx <= 1 && state.batchSaved.length === 0);
  $('#sheet-save').textContent = 'ثبت خرج بانکی';

  $('#sb-account').textContent = tx.account;
  $('#sb-step').textContent = `${toPersianDigits(state.pendingIdx + 1)} از ${toPersianDigits(state.pending.length)}`;
  $('#sb-amount').textContent = formatTomanFa(tx.amountToman);
  $('#sb-date').textContent = `📅 ${toPersianDigits(tx.date)}`;
  $('#sb-time').textContent = `🕒 ${toPersianDigits(tx.time)}`;
  $('#f-note').value = '';
  buildSheetCategories();
  $('#modal-backdrop').classList.remove('hidden');
}

function closeSheet() {
  if (state.recording) stopRecording();
  $('#modal-backdrop').classList.add('hidden');
  state.sheetMode = null;
  renderPendingBanner();
  renderHome();
  if (state.nav === 'reports') renderReports();
}

$('#fab-add').onclick = openCashSheet;
$('#pending-banner').onclick = openBankSheet;
$('#sheet-close').onclick = closeSheet;
$('#modal-backdrop').onclick = (e) => { if (e.target === $('#modal-backdrop')) closeSheet(); };
$('#sheet-clear-note').onclick = () => { $('#f-note').value = ''; };

function parseAmountInput() {
  const d = normalizeDigits($('#f-amount').value).replace(/[^\d]/g, '');
  return d ? Number(d) : 0;
}
$('#f-amount').addEventListener('input', () => {
  const v = parseAmountInput();
  $('#f-amount').value = v > 0 ? formatToman(v) : '';
});
for (const chip of document.querySelectorAll('.quick-chip')) {
  chip.onclick = () => {
    const next = parseAmountInput() + (Number(chip.dataset.add) || 0);
    $('#f-amount').value = formatToman(next);
  };
}

function finalizeBankBatch() {
  const rows = [...state.batchSaved];
  const remaining = state.pending.slice(state.pendingIdx).map((t) => t.rawSms).join(`\n${SMS_SEPARATOR}\n`);
  state.batchSaved = [];
  closeSheet();
  syncToOnMyIphone({ newRows: rows, updatePending: true, remainingPending: remaining });
}

$('#sheet-save').onclick = () => {
  if (!state.selectedCategory) {
    showToast('اول گروه هزینه را انتخاب کن');
    return;
  }

  if (state.sheetMode === 'bank') {
    const tx = state.pending[state.pendingIdx];
    if (!tx) return;
    const exp = createExpense({
      date: tx.date,
      month: tx.month,
      note: $('#f-note').value.trim(),
      category: state.selectedCategory,
      amount: tx.amountToman,
      time: tx.time,
      type: 'بانکی',
      account: tx.account,
      txKey: tx.key,
    });
    state.expenses = [exp, ...state.expenses].sort(compareExpensesDesc);
    saveExpenses(state.expenses);
    if (tx.balanceRial > 0) {
      state.balances[tx.account] = tx.balanceRial;
      saveBalances(state.balances);
    }
    state.batchSaved.push(exp);
    state.pendingIdx++;
    if (state.pendingIdx >= state.pending.length) {
      showToast('خرج بانکی ثبت شد ✅');
      finalizeBankBatch();
    } else {
      showToast('ثبت شد — پیامک بعدی');
      openBankSheet();
    }
    return;
  }

  const amount = parseAmountInput();
  if (!amount || amount <= 0) { showToast('مبلغ را وارد کن'); return; }
  const parsedDate = parseJalaliString($('#f-date').value);
  if (!parsedDate) { showToast('تاریخ شمسی معتبر نیست (مثلاً 1405/10/07)'); return; }
  const timeStr = normalizeDigits($('#f-time').value).trim() || nowTehran().time;

  if (state.sheetMode === 'cash') {
    const exp = createExpense({
      date: formatJalali(parsedDate),
      month: parsedDate.month,
      note: $('#f-note').value.trim(),
      category: state.selectedCategory,
      amount,
      time: timeStr,
      type: 'نقدی',
      account: 'نقدی',
    });
    state.expenses = [exp, ...state.expenses].sort(compareExpensesDesc);
    saveExpenses(state.expenses);
    closeSheet();
    showToast('خرج نقدی ثبت شد ✅');
    syncToOnMyIphone({ newRows: [exp], updatePending: false });
  } else if (state.sheetMode === 'edit') {
    state.expenses = state.expenses
      .map((e) =>
        e.id === state.editingId
          ? {
              ...e,
              amount,
              date: formatJalali(parsedDate),
              month: parsedDate.month,
              time: timeStr,
              category: state.selectedCategory,
              note: $('#f-note').value.trim(),
            }
          : e
      )
      .sort(compareExpensesDesc);
    saveExpenses(state.expenses);
    closeSheet();
    showToast('تغییرات ذخیره شد ✅');
  }
};

$('#sheet-not-expense').onclick = () => {
  const tx = state.pending[state.pendingIdx];
  if (tx) {
    state.dismissed.add(tx.key);
    saveDismissedKeys(state.dismissed);
  }
  state.pendingIdx++;
  if (state.pendingIdx >= state.pending.length) {
    showToast('نادیده گرفته شد');
    finalizeBankBatch();
  } else {
    showToast('نادیده گرفته شد — پیامک بعدی');
    openBankSheet();
  }
};

$('#sheet-later').onclick = finalizeBankBatch;

$('#sheet-delete').onclick = () => {
  if (!state.editingId) return;
  if (!confirm('این خرج حذف شود؟')) return;
  state.expenses = state.expenses.filter((e) => e.id !== state.editingId);
  saveExpenses(state.expenses);
  closeSheet();
  showToast('خرج حذف شد');
};

// Demo button
$('#set-demo-btn').onclick = () => {
  const demo = [
    '282.7000.12345678.1\n-2,150,000\n10/05_14:30\nمانده: 97,882,434',
    '395.8000.12345678.1\n-39,000\n10/07_00:27\nمانده: 1,346,180,097',
    '395.8000.12345678.1\n-450,000\n10/07_11:15\nمانده: 1,345,730,097',
  ].join(`\n${SMS_SEPARATOR}\n`);
  state.pending = parsePendingQueue(demo, nowTehran());
  state.pendingIdx = 0;
  state.batchSaved = [];
  setNav('home');
  renderPendingBanner();
  openBankSheet();
  showToast('۲ پیامک بالای ۱۰ هزار تومان آماده شد (۳,۹۰۰ تومانی خودکار حذف شد)');
};

// ---------- Load URL Parameters (?pending=...&from=shortcut) ----------
function loadUrlIncoming() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('from') === 'shortcut' && !state.prefs.shortcutSync) {
    state.prefs.shortcutSync = true;
    savePrefs(state.prefs);
  }
  const raw = params.get('pending') || params.get('sms') || '';
  if (!raw.trim()) return;

  const existingKeys = new Set(state.expenses.map((e) => e.txKey).filter(Boolean));
  const parsed = parsePendingQueue(raw, nowTehran()).filter(
    (tx) => !existingKeys.has(tx.key) && !state.dismissed.has(tx.key)
  );
  if (parsed.length > 0) {
    state.pending = parsed;
    state.pendingIdx = 0;
    state.batchSaved = [];
    renderPendingBanner();
    openBankSheet();
  }
  // Clean URL so refreshing does not re-trigger the same query
  try { window.history.replaceState({}, '', window.location.pathname); } catch {}
}

// ---------- Shenava Offline Persian Voice (INT8) ----------
let worker = null;
const progressMap = {};

function updateMicUi(mode = '') {
  const btn = $('#sheet-mic');
  const ico = $('#sheet-mic-ico');
  const lbl = $('#sheet-mic-lbl');
  btn.disabled = !state.asrReady || (state.asrBusy && mode !== 'processing');
  btn.classList.remove('recording', 'processing');
  if (mode === 'recording') {
    btn.classList.add('recording');
    ico.textContent = '⏹️';
    lbl.textContent = 'در حال گوش دادن... (برای توقف بزن)';
  } else if (mode === 'processing') {
    btn.classList.add('processing');
    ico.textContent = '⏳';
    lbl.textContent = 'در حال تبدیل صدا به فارسی...';
  } else {
    ico.textContent = '🎙️';
    lbl.textContent = state.asrReady ? 'توضیح صوتی فارسی (شنوا)' : 'در حال آماده‌سازی شنوا...';
  }
}

function initWorker() {
  if (worker) worker.terminate();
  state.asrReady = false;
  $('#dl-bar').classList.remove('hidden');
  $('#asr-dot').className = 'asr-dot';
  $('#asr-label').textContent = 'شنوا...';
  updateMicUi();

  worker = new Worker('./worker.js', { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'progress') {
      progressMap[m.key] = m;
      let loaded = 0, total = 0;
      for (const p of Object.values(progressMap)) { loaded += p.loaded; total += p.total || p.loaded; }
      const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
      $('#dl-fill').style.width = `${pct}%`;
      $('#dl-pct').textContent = `${toPersianDigits(pct)}٪`;
    } else if (m.type === 'ready') {
      state.asrReady = true;
      $('#dl-bar').classList.add('hidden');
      $('#asr-dot').className = 'asr-dot ready';
      $('#asr-label').textContent = 'شنوا آماده';
      updateMicUi();
      if (state.nav === 'settings') renderSettings();
    } else if (m.type === 'result') {
      state.asrBusy = false;
      updateMicUi();
      if (m.text) {
        const input = $('#f-note');
        input.value = input.value.trim() ? `${input.value.trim()} ${m.text}` : m.text;
        if (!state.selectedCategory) {
          const guess = matchCategoryFromVoice(m.text);
          if (guess) {
            selectSheetCategory(guess);
            showToast(`دسته «${guess}» خودکار انتخاب شد`);
          }
        }
      } else {
        showToast('صدایی تشخیص داده نشد، دوباره بگو');
      }
    } else if (m.type === 'error') {
      state.asrBusy = false;
      state.recording = false;
      $('#asr-dot').className = 'asr-dot err';
      $('#asr-label').textContent = 'خطا';
      updateMicUi();
      showToast('خطای شنوا: ' + m.msg);
    }
  };
  worker.postMessage({ type: 'init', gpu: 'gpu' in navigator });
}

$('#set-reload-asr').onclick = initWorker;
$('#asr-pill').onclick = () => showToast(state.asrReady ? 'صدای فارسی آفلاین شنوا (INT8) آماده است 🎙️' : 'در حال آماده‌سازی مدل شنوا...');

// ---------- Microphone Capture (16kHz Mono + Auto-Silence Stop) ----------
let audioCtx = null, micStream = null, workletNode = null;
let recSamples = [], recLen = 0, spoke = false, speechFrames = 0, lastSpeechTime = 0, recStartTime = 0, noiseFloor = 0.015, calibCount = 0;

const WORKLET_CODE = `
class KharjCap extends AudioWorkletProcessor {
  constructor(o) { super(); this.r = o.processorOptions.ratio; this.b = new Float32Array(1600); this.n = 0; this.p = 0; this.e = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
    const r = this.r;
    if (r === 1) { for (let k = 0; k < ch.length; k++) this.put(ch[k]); }
    else {
      while (this.p < ch.length) {
        const j = Math.floor(this.p), f = this.p - j;
        const a = ch[j], b = j + 1 < ch.length ? ch[j + 1] : a;
        this.put(a + (b - a) * f); this.p += r;
      }
      this.p -= ch.length;
    }
    return true;
  }
  put(v) {
    this.b[this.n++] = v; this.e += v * v;
    if (this.n === 1600) { this.port.postMessage({ x: this.b.slice(), rms: Math.sqrt(this.e / 1600) }); this.n = 0; this.e = 0; }
  }
}
registerProcessor('kharj-cap', KharjCap);
`;

async function startRecording() {
  if (!state.asrReady || state.asrBusy) return;
  state.recording = true;
  recSamples = []; recLen = 0; spoke = false; speechFrames = 0; calibCount = 0; noiseFloor = 0.015;
  recStartTime = performance.now(); lastSpeechTime = recStartTime;

  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    try { audioCtx = new AudioContext({ sampleRate: SR }); } catch { audioCtx = new AudioContext(); }
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    let src;
    try { src = audioCtx.createMediaStreamSource(micStream); }
    catch { await audioCtx.close(); audioCtx = new AudioContext(); src = audioCtx.createMediaStreamSource(micStream); }
    const url = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'text/javascript' }));
    await audioCtx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    workletNode = new AudioWorkletNode(audioCtx, 'kharj-cap', { processorOptions: { ratio: audioCtx.sampleRate / SR } });
    workletNode.port.onmessage = ({ data }) => {
      if (!state.recording) return;
      recSamples.push(data.x); recLen += data.x.length;
      const rms = data.rms;
      document.documentElement.style.setProperty('--lvl', Math.min(1, rms * 9).toFixed(3));
      const t = performance.now();
      if (calibCount < 3) {
        noiseFloor = calibCount === 0 ? rms : noiseFloor * 0.6 + rms * 0.4;
        noiseFloor = Math.max(0.008, Math.min(0.08, noiseFloor));
        calibCount++; return;
      }
      const thr = Math.max(noiseFloor * 2.4, 0.02);
      if (rms >= thr) { speechFrames++; if (speechFrames >= 2) { spoke = true; lastSpeechTime = t; } }
      else { speechFrames = 0; if (!spoke) noiseFloor = Math.max(0.008, Math.min(0.08, noiseFloor * 0.9 + rms * 0.1)); }
      if ((spoke && t - lastSpeechTime >= SILENCE_STOP_MS) || t - recStartTime >= MAX_REC_SEC * 1000) stopRecording();
    };
    src.connect(workletNode);
    updateMicUi('recording');
  } catch (err) {
    state.recording = false;
    updateMicUi();
    showToast('دسترسی به میکروفون داده نشد');
  }
}

async function stopRecording() {
  if (!state.recording) return;
  state.recording = false;
  document.documentElement.style.setProperty('--lvl', '0');
  try { workletNode && workletNode.disconnect(); } catch {}
  try { micStream && micStream.getTracks().forEach((t) => t.stop()); } catch {}
  try { audioCtx && (await audioCtx.close()); } catch {}
  workletNode = null; micStream = null; audioCtx = null;

  if (recLen < SR * 0.25) { updateMicUi(); showToast('صدا خیلی کوتاه بود'); return; }
  const merged = new Float32Array(recLen);
  let off = 0;
  for (const c of recSamples) { merged.set(c, off); off += c.length; }
  state.asrBusy = true;
  updateMicUi('processing');
  worker.postMessage({ type: 'transcribe', samples: merged }, [merged.buffer]);
}

$('#sheet-mic').onclick = () => (state.recording ? stopRecording() : startRecording());

// ---------- Boot ----------
applyTheme();
renderHome();
loadUrlIncoming();
initWorker();
