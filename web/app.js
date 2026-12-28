import { nowTehran, parseJalaliString, formatJalali, normalizeDigits } from './jalali.js';
import {
  CATEGORIES,
  SMS_SEPARATOR,
  formatToman,
  matchCategoryFromVoice,
  parsePendingQueue,
} from './parser.js';

const SHORTCUT_SAVE_NAME = 'Kharj-Save';
const SR = 16000;
const MAX_REC_SEC = 15;
const SILENCE_STOP_MS = 1600;

const $ = (s) => document.querySelector(s);

// Register offline Service Worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------- App State ----------
const state = {
  activeTab: 'bank',
  pending: [],
  idx: 0,
  savedRows: [],
  bankCategory: null,
  cashCategory: null,
  asrReady: false,
  asrBusy: false,
  recordingTarget: null, // 'bank' | 'cash' | null
};

const now = nowTehran();
$('#today-label').textContent = `امروز ${now.date} · ${now.time}`;
$('#cash-date').value = now.date;
$('#cash-time').value = now.time;

// ---------- Toast ----------
let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- Render Category Grids ----------
function buildCategoryGrid(containerId, target) {
  const box = $(containerId);
  box.replaceChildren();
  for (const cat of CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-btn';
    btn.dataset.cat = cat.name;
    btn.innerHTML = `<span class="ico">${cat.icon}</span><span>${cat.name}</span>`;
    btn.onclick = () => selectCategory(target, cat.name);
    box.appendChild(btn);
  }
}

function selectCategory(target, name) {
  if (target === 'bank') state.bankCategory = name;
  else state.cashCategory = name;
  const container = target === 'bank' ? '#bank-cats' : '#cash-cats';
  for (const btn of document.querySelectorAll(`${container} .cat-btn`)) {
    btn.classList.toggle('selected', btn.dataset.cat === name);
  }
}

buildCategoryGrid('#bank-cats', 'bank');
buildCategoryGrid('#cash-cats', 'cash');

// ---------- Tabs ----------
function switchTab(tab) {
  state.activeTab = tab;
  $('#tab-bank').classList.toggle('active', tab === 'bank');
  $('#tab-cash').classList.toggle('active', tab === 'cash');
  $('#panel-bank').classList.toggle('hidden', tab !== 'bank');
  $('#panel-cash').classList.toggle('hidden', tab !== 'cash');
}

$('#tab-bank').onclick = () => switchTab('bank');
$('#tab-cash').onclick = () => switchTab('cash');
$('#goto-cash-btn').onclick = () => switchTab('cash');

// ---------- Load Pending SMS from URL (?pending=... or ?sms=...) ----------
function loadFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('pending') || params.get('sms') || '';
  const mode = params.get('mode');
  state.pending = parsePendingQueue(raw, nowTehran());
  state.idx = 0;
  state.savedRows = [];

  renderBankPanel();
  if (mode === 'cash' || state.pending.length === 0) {
    switchTab('cash');
  } else {
    switchTab('bank');
  }
}

function renderBankPanel() {
  const remaining = state.pending.length - state.idx;
  const badge = $('#bank-badge');
  badge.textContent = String(Math.max(0, remaining));
  badge.classList.toggle('hidden', remaining <= 0);

  if (remaining <= 0) {
    $('#bank-empty').classList.remove('hidden');
    $('#bank-flow').classList.add('hidden');
    return;
  }

  $('#bank-empty').classList.add('hidden');
  $('#bank-flow').classList.remove('hidden');

  const tx = state.pending[state.idx];
  $('#tx-account').textContent = tx.account;
  $('#tx-step').textContent = `${state.idx + 1} از ${state.pending.length}`;
  $('#tx-amount').textContent = formatToman(tx.amountToman);
  $('#tx-date').textContent = `📅 ${tx.date}`;
  $('#tx-time').textContent = `🕒 ${tx.time}`;

  state.bankCategory = null;
  selectCategory('bank', null);
  $('#bank-note').value = '';

  const finishLater = $('#bank-finish-later-btn');
  finishLater.classList.toggle('hidden', state.savedRows.length === 0 && remaining <= 1);
}

// ---------- Dispatch Payload Back to Apple Shortcuts (Kharj-Save) ----------
function sendToShortcut(payload) {
  const json = JSON.stringify(payload);
  const url = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_SAVE_NAME)}&input=text&text=${encodeURIComponent(json)}`;
  showToast('در حال ارسال به Apple Numbers...');
  window.location.href = url;
}

function finalizeBankQueue() {
  const untouched = state.pending.slice(state.idx).map((t) => t.rawSms);
  const remainingPending = untouched.join(`\n${SMS_SEPARATOR}\n`);
  sendToShortcut({
    rows: state.savedRows,
    updatePending: true,
    remainingPending,
  });
}

$('#bank-save-btn').onclick = () => {
  const tx = state.pending[state.idx];
  if (!tx) return;
  if (!state.bankCategory) {
    showToast('لطفاً اول گروه هزینه را انتخاب کن');
    return;
  }
  state.savedRows.push({
    date: tx.date,
    month: tx.month,
    note: $('#bank-note').value.trim(),
    category: state.bankCategory,
    amount: tx.amountToman,
    time: tx.time,
    type: 'بانکی',
    account: tx.account,
  });
  state.idx++;
  if (state.idx >= state.pending.length) {
    finalizeBankQueue();
  } else {
    renderBankPanel();
    showToast(`ذخیره شد (${state.savedRows.length}) — مورد بعدی`);
  }
};

$('#bank-not-expense-btn').onclick = () => {
  if (state.idx >= state.pending.length) return;
  state.idx++;
  if (state.idx >= state.pending.length) {
    finalizeBankQueue();
  } else {
    renderBankPanel();
    showToast('نادیده گرفته شد (ثبت نمی‌شود)');
  }
};

$('#bank-finish-later-btn').onclick = () => {
  finalizeBankQueue();
};

// ---------- Cash Expense Handlers ----------
function parseCashAmount() {
  const digits = normalizeDigits($('#cash-amount').value).replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

$('#cash-amount').addEventListener('input', () => {
  const val = parseCashAmount();
  $('#cash-amount').value = val > 0 ? formatToman(val) : '';
});

for (const chip of document.querySelectorAll('.quick-chip')) {
  chip.onclick = () => {
    const add = Number(chip.dataset.add) || 0;
    const next = parseCashAmount() + add;
    $('#cash-amount').value = formatToman(next);
  };
}

$('#cash-save-btn').onclick = () => {
  const amount = parseCashAmount();
  if (!amount || amount <= 0) {
    showToast('مبلغ خرج نقدی را وارد کن');
    $('#cash-amount').focus();
    return;
  }
  if (!state.cashCategory) {
    showToast('لطفاً گروه هزینه را انتخاب کن');
    return;
  }
  const parsedDate = parseJalaliString($('#cash-date').value);
  if (!parsedDate) {
    showToast('تاریخ شمسی معتبر نیست (مثلاً 1405/10/07)');
    return;
  }
  const cleanTime = normalizeDigits($('#cash-time').value).trim() || nowTehran().time;

  sendToShortcut({
    rows: [
      {
        date: formatJalali(parsedDate),
        month: parsedDate.month,
        note: $('#cash-note').value.trim(),
        category: state.cashCategory,
        amount,
        time: cleanTime,
        type: 'نقدی',
        account: 'نقدی',
      },
    ],
    updatePending: false,
    remainingPending: '',
  });
};

$('#bank-clear-note').onclick = () => { $('#bank-note').value = ''; };
$('#cash-clear-note').onclick = () => { $('#cash-note').value = ''; };

// Demo button for quick testing directly in Safari
$('#demo-sms-btn').onclick = () => {
  const demo = [
    '282.7000.12345678.1\n-2,150,000\n10/05_14:30\nمانده: 97,882,434',
    '395.8000.12345678.1\n-39,000\n10/07_00:27\nمانده: 1,346,180,097',
    '395.8000.12345678.1\n-450,000\n10/07_11:15\nمانده: 1,345,730,097',
  ].join(`\n${SMS_SEPARATOR}\n`);
  state.pending = parsePendingQueue(demo, nowTehran());
  state.idx = 0;
  state.savedRows = [];
  renderBankPanel();
  switchTab('bank');
  showToast('۲ پیامک بالای ۱۰ هزار تومان بارگذاری شد (۳,۹۰۰ تومانی حذف شد)');
};

// ---------- Shenava Offline Persian Voice Worker ----------
let worker = null;
const progressMap = {};

function setMicButtons(label, disabled, mode = '') {
  for (const prefix of ['bank', 'cash']) {
    const btn = $(`#${prefix}-mic`);
    const lbl = $(`#${prefix}-mic-label`);
    const ico = $(`#${prefix}-mic-ico`);
    btn.disabled = disabled;
    btn.classList.remove('recording', 'processing');
    if (mode && state.recordingTarget === prefix) btn.classList.add(mode);
    if (mode === 'recording' && state.recordingTarget === prefix) {
      ico.textContent = '⏹️';
      lbl.textContent = 'در حال گوش دادن... (برای توقف بزن)';
    } else if (mode === 'processing' && state.recordingTarget === prefix) {
      ico.textContent = '⏳';
      lbl.textContent = 'در حال تبدیل صدا به فارسی...';
    } else {
      ico.textContent = '🎙️';
      lbl.textContent = label;
    }
  }
}

function updateProgress() {
  let loaded = 0;
  let total = 0;
  for (const p of Object.values(progressMap)) {
    loaded += p.loaded;
    total += p.total || p.loaded;
  }
  const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
  $('#progress-fill').style.width = `${pct}%`;
  $('#progress-text').textContent = `${pct}%`;
}

function initWorker() {
  if (worker) worker.terminate();
  state.asrReady = false;
  $('#progress-wrap').classList.remove('hidden');
  $('#asr-status').textContent = 'در حال آماده‌سازی شنوا...';
  $('#asr-status').className = 'pill';
  setMicButtons('در حال آماده‌سازی شنوا...', true);

  worker = new Worker('./worker.js', { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'progress') {
      progressMap[m.key] = m;
      updateProgress();
    } else if (m.type === 'ready') {
      state.asrReady = true;
      $('#progress-wrap').classList.add('hidden');
      $('#asr-status').textContent = `شنوا آفلاین آماده ✅`;
      $('#asr-status').className = 'pill ok';
      setMicButtons('توضیح صوتی فارسی (شنوا)', false);
    } else if (m.type === 'result') {
      const target = state.recordingTarget;
      state.asrBusy = false;
      state.recordingTarget = null;
      setMicButtons('توضیح صوتی فارسی (شنوا)', false);
      if (target && m.text) {
        const input = $(`#${target}-note`);
        input.value = input.value.trim() ? `${input.value.trim()} ${m.text}` : m.text;
        const currentCat = target === 'bank' ? state.bankCategory : state.cashCategory;
        if (!currentCat) {
          const guessed = matchCategoryFromVoice(m.text);
          if (guessed) {
            selectCategory(target, guessed);
            showToast(`دسته «${guessed}» خودکار انتخاب شد`);
          }
        }
      } else if (!m.text) {
        showToast('صدایی تشخیص داده نشد، دوباره امتحان کن');
      }
    } else if (m.type === 'error') {
      state.asrBusy = false;
      state.recordingTarget = null;
      $('#asr-status').textContent = 'خطا در شنوا';
      $('#asr-status').className = 'pill err';
      setMicButtons('دوباره تلاش برای شنوا', !state.asrReady);
      showToast('خطای صوتی: ' + m.msg);
    }
  };
  worker.postMessage({ type: 'init', gpu: 'gpu' in navigator });
}

$('#reload-model-btn').onclick = () => initWorker();

// ---------- Microphone Capture (16 kHz Mono with Auto-Silence Stop) ----------
let audioCtx = null;
let micStream = null;
let workletNode = null;
let recSamples = [];
let recLen = 0;
let spoke = false;
let speechFrames = 0;
let lastSpeechTime = 0;
let recStartTime = 0;
let noiseFloor = 0.015;
let calibCount = 0;

const WORKLET_CODE = `
class KharjCap extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.r = o.processorOptions.ratio;
    this.b = new Float32Array(1600);
    this.n = 0;
    this.p = 0;
    this.e = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const r = this.r;
    if (r === 1) {
      for (let k = 0; k < ch.length; k++) this.put(ch[k]);
    } else {
      while (this.p < ch.length) {
        const j = Math.floor(this.p), f = this.p - j;
        const a = ch[j], b = j + 1 < ch.length ? ch[j + 1] : a;
        this.put(a + (b - a) * f);
        this.p += r;
      }
      this.p -= ch.length;
    }
    return true;
  }
  put(v) {
    this.b[this.n++] = v;
    this.e += v * v;
    if (this.n === 1600) {
      this.port.postMessage({ x: this.b.slice(), rms: Math.sqrt(this.e / 1600) });
      this.n = 0;
      this.e = 0;
    }
  }
}
registerProcessor('kharj-cap', KharjCap);
`;

async function startRecording(target) {
  if (!state.asrReady || state.asrBusy) return;
  state.recordingTarget = target;
  recSamples = [];
  recLen = 0;
  spoke = false;
  speechFrames = 0;
  calibCount = 0;
  noiseFloor = 0.015;
  recStartTime = performance.now();
  lastSpeechTime = recStartTime;

  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    try { audioCtx = new AudioContext({ sampleRate: SR }); } catch { audioCtx = new AudioContext(); }
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    let src;
    try {
      src = audioCtx.createMediaStreamSource(micStream);
    } catch {
      await audioCtx.close();
      audioCtx = new AudioContext();
      src = audioCtx.createMediaStreamSource(micStream);
    }
    const blobUrl = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'text/javascript' }));
    await audioCtx.audioWorklet.addModule(blobUrl);
    URL.revokeObjectURL(blobUrl);

    workletNode = new AudioWorkletNode(audioCtx, 'kharj-cap', {
      processorOptions: { ratio: audioCtx.sampleRate / SR },
    });
    workletNode.port.onmessage = ({ data }) => {
      if (!state.recordingTarget) return;
      recSamples.push(data.x);
      recLen += data.x.length;
      const rms = data.rms;
      document.documentElement.style.setProperty('--lvl', Math.min(1, rms * 9).toFixed(3));

      const t = performance.now();
      if (calibCount < 3) {
        noiseFloor = calibCount === 0 ? rms : noiseFloor * 0.6 + rms * 0.4;
        noiseFloor = Math.max(0.008, Math.min(0.08, noiseFloor));
        calibCount++;
        return;
      }
      const thr = Math.max(noiseFloor * 2.4, 0.02);
      if (rms >= thr) {
        speechFrames++;
        if (speechFrames >= 2) {
          spoke = true;
          lastSpeechTime = t;
        }
      } else {
        speechFrames = 0;
        if (!spoke) noiseFloor = Math.max(0.008, Math.min(0.08, noiseFloor * 0.9 + rms * 0.1));
      }

      if ((spoke && t - lastSpeechTime >= SILENCE_STOP_MS) || t - recStartTime >= MAX_REC_SEC * 1000) {
        stopRecording();
      }
    };
    src.connect(workletNode);
    setMicButtons('توضیح صوتی فارسی (شنوا)', false, 'recording');
  } catch (err) {
    state.recordingTarget = null;
    setMicButtons('توضیح صوتی فارسی (شنوا)', false);
    showToast('دسترسی به میکروفون داده نشد: ' + err.message);
  }
}

async function stopRecording() {
  if (!state.recordingTarget || state.asrBusy) return;
  document.documentElement.style.setProperty('--lvl', '0');
  try { workletNode && workletNode.disconnect(); } catch {}
  try { micStream && micStream.getTracks().forEach((t) => t.stop()); } catch {}
  try { audioCtx && (await audioCtx.close()); } catch {}
  workletNode = null;
  micStream = null;
  audioCtx = null;

  if (recLen < SR * 0.25) {
    state.recordingTarget = null;
    setMicButtons('توضیح صوتی فارسی (شنوا)', false);
    showToast('صدا خیلی کوتاه بود');
    return;
  }

  const merged = new Float32Array(recLen);
  let off = 0;
  for (const chunk of recSamples) { merged.set(chunk, off); off += chunk.length; }

  state.asrBusy = true;
  setMicButtons('توضیح صوتی فارسی (شنوا)', true, 'processing');
  worker.postMessage({ type: 'transcribe', samples: merged }, [merged.buffer]);
}

$('#bank-mic').onclick = () => {
  if (state.recordingTarget === 'bank') stopRecording();
  else startRecording('bank');
};
$('#cash-mic').onclick = () => {
  if (state.recordingTarget === 'cash') stopRecording();
  else startRecording('cash');
};

// Boot
loadFromUrl();
initWorker();
