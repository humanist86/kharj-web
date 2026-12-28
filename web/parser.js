// Port of SmsParser.kt, IranianBanks.kt, and Categories.kt for iPhone Kharj Web App.
import { formatJalali, inferJalaliYear, jalaliMonthLength, normalizeDigits, nowTehran } from './jalali.js';

export const MIN_WITHDRAWAL_TOMAN = 10000;
export const SMS_SEPARATOR = '===KHARJ_SMS===';

export const CATEGORIES = [
  { name: 'میوه', icon: '🍎', spoken: ['میوه', 'سبزی', 'تره بار', 'تره‌بار'] },
  { name: 'خوراک', icon: '🛒', spoken: ['خوراک', 'خوراکی', 'سوپر', 'نان', 'نون', 'شیر', 'مرغ', 'گوشت'] },
  { name: 'رستوران', icon: '🍽️', spoken: ['رستوران', 'کافه', 'فست فود', 'پیتزا', 'ساندویچ', 'غذا', 'کباب'] },
  { name: 'رفت‌وآمد', icon: '🚕', spoken: ['رفت و آمد', 'رفت آمد', 'تاکسی', 'اسنپ', 'تپسی', 'بنزین', 'مترو', 'اتوبوس'] },
  { name: 'قبض', icon: '🧾', spoken: ['قبض', 'برق', 'گاز', 'آب', 'تلفن', 'اینترنت', 'شارژ'] },
  { name: 'خانه', icon: '🏠', spoken: ['خانه', 'خونه', 'وسایل خونه', 'شوینده', 'تعمیر'] },
  { name: 'درمان', icon: '💊', spoken: ['درمان', 'دارو', 'داروخانه', 'دکتر', 'پزشک', 'آزمایش', 'دندان'] },
  { name: 'پوشاک', icon: '👗', spoken: ['پوشاک', 'لباس', 'کفش', 'شال', 'مانتو', 'کیف'] },
  { name: 'تفریح', icon: '🎉', spoken: ['تفریح', 'سینما', 'سفر', 'پارک', 'هدیه', 'کادو'] },
  { name: 'متفرقه', icon: '📦', spoken: ['متفرقه'] },
];

// Optional friendly account aliases (empty by default; any Pasargad account A.B.C.D
// is automatically formatted as "پاسارگاد (A.B)" so multiple accounts stay distinct).
export const ACCOUNT_ALIASES = {};

const SECRET_WORDS = [
  'رمز', 'کد تایید', 'کد تأیید', 'کد ورود', 'پویا',
  'فعال سازی', 'فعال‌سازی', 'اعتبارسنجی', 'برنده', 'جشنواره',
];
const WITHDRAWAL_WORDS = ['برداشت', 'خرید', 'کاهش', 'پرداخت', 'حواله', 'قبض', 'کارمزد', 'انتقال از'];
const DEPOSIT_WORDS = ['واریز', 'افزایش', 'نشست', 'سود', 'برگشت وجه'];

const BANK_HINTS = [
  ['پاسارگاد', 'بانک پاسارگاد'],
  ['ملت', 'بانک ملت'],
  ['ملی', 'بانک ملی'],
  ['سامان', 'بانک سامان'],
  ['بلو', 'بلوبانک'],
  ['صادرات', 'بانک صادرات'],
  ['تجارت', 'بانک تجارت'],
  ['سپه', 'بانک سپه'],
  ['کشاورزی', 'بانک کشاورزی'],
  ['رفاه', 'بانک رفاه'],
  ['مسکن', 'بانک مسکن'],
  ['پارسیان', 'بانک پارسیان'],
  ['رسالت', 'بانک رسالت'],
  ['شهر', 'بانک شهر'],
  ['آینده', 'بانک آینده'],
  ['سینا', 'بانک سینا'],
];

export function normalizePersian(text) {
  return normalizeDigits(String(text || ''))
    .replace(/\u064A/g, '\u06CC') // Arabic ي -> Persian ی
    .replace(/\u0643/g, '\u06A9') // Arabic ك -> Persian ک
    .replace(/\u066C/g, ',')      // Arabic thousands sep
    .replace(/\u2212/g, '-')      // Unicode minus
    .replace(/[\u200E\u200F\u202A-\u202E]/g, '') // Bidi marks
    .replace(/\r\n?/g, '\n');
}

export function formatPasargadAccount(rawAccount) {
  const clean = normalizeDigits(rawAccount).trim();
  if (ACCOUNT_ALIASES[clean]) return ACCOUNT_ALIASES[clean];
  const parts = clean.split(/[.\-]/).filter(Boolean);
  if (parts.length >= 2) return `پاسارگاد (${parts[0]}.${parts[1]})`;
  return `پاسارگاد (${clean})`;
}

/**
 * Parses Bank Pasargad's 4-line SMS format:
 *   282.7000.12345678.1
 *   -2,150,000
 *   10/05_14:30
 *   مانده: 97,882,434
 */
export function parsePasargadFourLine(body, refNow = nowTehran()) {
  const lines = normalizePersian(body)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length !== 4) return null;

  const [accountLine, amountLine, dateLine, balanceLine] = lines;
  if (!/^\d+(?:[.\-]\d+)+$/.test(accountLine)) return null;

  const am = amountLine.match(/^([+\-])?\s*(\d{1,3}(?:,\d{3})*|\d+)\s*([+\-])?$/);
  if (!am) return null;
  const sign = (am[1] || '') + (am[3] || '');
  if (sign !== '-' && sign !== '+') return null;
  const amountRial = Number(am[2].replace(/,/g, ''));
  if (!Number.isFinite(amountRial) || amountRial <= 0) return null;

  const dm = dateLine.match(/^(\d{1,2})\/(\d{1,2})\s*[_\- ]\s*(\d{1,2}):(\d{2})$/);
  if (!dm) return null;
  const month = Number(dm[1]);
  const day = Number(dm[2]);
  const hour = Number(dm[3]);
  const minute = Number(dm[4]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59) return null;
  const year = inferJalaliYear(month, day, refNow.jalali);
  if (day < 1 || day > jalaliMonthLength(year, month)) return null;

  const bm = balanceLine.match(/^مانده\s*:?\s*([+\-])?\s*([\d,]+)\s*([+\-])?$/);
  if (!bm) return null;
  const balanceRial = Number(bm[2].replace(/,/g, '')) || 0;

  const date = formatJalali({ year, month, day });
  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const amountToman = amountRial % 10 === 0 ? amountRial / 10 : Number((amountRial / 10).toFixed(1));
  const account = formatPasargadAccount(accountLine);

  return {
    type: sign === '-' ? 'WITHDRAWAL' : 'DEPOSIT',
    amountRial,
    amountToman,
    date,
    month,
    time,
    account,
    rawAccount: accountLine,
    balanceRial,
    key: `${accountLine}|${sign}|${amountRial}|${date}|${time}|${balanceRial}`,
  };
}

/**
 * Fallback parser for other Iranian banks (Mellat, Melli, Saman, Blu, Saderat, Tejarat, etc.).
 */
export function parseGeneralIranianBankSms(body, refNow = nowTehran()) {
  const text = normalizePersian(body)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
  if (!text) return null;
  if (SECRET_WORDS.some((w) => text.includes(w))) return null;

  const fourLine = parsePasargadFourLine(text, refNow);
  if (fourLine) return fourLine;

  const hasWithdraw = WITHDRAWAL_WORDS.some((w) => text.includes(w));
  const hasDeposit = DEPOSIT_WORDS.some((w) => text.includes(w));

  let rawAmount = null;
  let explicitUnit = null;
  let sign = null;

  const explicit =
    text.match(/مبلغ[^\d\n+\-]{0,14}([+\-])?\s*([\d,]{3,})\s*([+\-])?\s*(ریال|تومان)?/) ||
    text.match(/(?:برداشت|واریز|خرید|کاهش|افزایش|انتقال)\s*:?\s*([+\-])?\s*([\d,]{4,})\s*([+\-])?\s*(ریال|تومان)?/);

  if (explicit) {
    sign = (explicit[1] || '') + (explicit[3] || '') || null;
    rawAmount = Number(explicit[2].replace(/,/g, ''));
    explicitUnit = explicit[4] || null;
  } else {
    for (const line of text.split('\n')) {
      if (line.includes('مانده') || line.includes('موجودی')) continue;
      const m = line.match(/^\s*([+\-])\s*([\d,]{4,})\s*(ریال|تومان)?\s*$|^\s*([\d,]{4,})\s*([+\-])\s*(ریال|تومان)?\s*$/);
      if (!m) continue;
      if (m[2]) {
        sign = m[1];
        rawAmount = Number(m[2].replace(/,/g, ''));
        explicitUnit = m[3] || null;
      } else {
        rawAmount = Number(m[4].replace(/,/g, ''));
        sign = m[5];
        explicitUnit = m[6] || null;
      }
      break;
    }
  }

  if (!rawAmount || !Number.isFinite(rawAmount) || rawAmount <= 0) return null;

  let txType = null;
  if (sign === '-') txType = 'WITHDRAWAL';
  else if (sign === '+' && !hasWithdraw) txType = 'DEPOSIT';
  else if (hasWithdraw && !hasDeposit) txType = 'WITHDRAWAL';
  else if (hasDeposit && !hasWithdraw) txType = 'DEPOSIT';
  else if (hasWithdraw || text.includes('انتقال')) txType = 'WITHDRAWAL';
  else return null;

  const factor = explicitUnit === 'تومان' ? 10 : 1;
  const amountRial = rawAmount * factor;
  const amountToman = amountRial % 10 === 0 ? amountRial / 10 : Number((amountRial / 10).toFixed(1));

  let dateObj = refNow.jalali;
  const dm = text.match(/(?<!\d)(?:(\d{4}|\d{2})\/)?(\d{1,2})\/(\d{1,2})(?!\d)/);
  if (dm) {
    const m = Number(dm[2]);
    const d = Number(dm[3]);
    const yRaw = dm[1] ? Number(dm[1]) : null;
    const y = yRaw === null ? inferJalaliYear(m, d, refNow.jalali) : yRaw < 100 ? 1400 + yRaw : yRaw;
    if (m >= 1 && m <= 12 && y >= 1390 && y <= 1500 && d >= 1 && d <= jalaliMonthLength(y, m)) {
      dateObj = { year: y, month: m, day: d };
    }
  }

  let time = refNow.time;
  const tm = text.match(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/);
  if (tm) {
    const h = Number(tm[1]);
    const min = Number(tm[2]);
    if (h <= 23 && min <= 59) time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  const bankName = BANK_HINTS.find(([kw]) => text.includes(kw))?.[1] || 'بانک';
  const suffixMatch = text.match(/(?:حساب|سپرده|کارت)\s*:?\s*([\d.\-*]{4,})/);
  const digits = suffixMatch ? suffixMatch[1].replace(/\D/g, '').slice(-4) : '';
  const account = digits.length >= 3 ? `${bankName} (${digits})` : bankName;
  const date = formatJalali(dateObj);

  return {
    type: txType,
    amountRial,
    amountToman,
    date,
    month: dateObj.month,
    time,
    account,
    rawAccount: account,
    balanceRial: 0,
    key: `${account}|${txType}|${amountRial}|${date}|${time}`,
  };
}

/**
 * Parses a pending SMS queue text (messages separated by ===KHARJ_SMS=== or double newlines),
 * keeping only valid withdrawals >= MIN_WITHDRAWAL_TOMAN (10,000 Toman) and deduplicating.
 */
export function parsePendingQueue(rawText, refNow = nowTehran()) {
  const input = String(rawText || '').trim();
  if (!input) return [];

  const blocks = input.includes(SMS_SEPARATOR)
    ? input.split(SMS_SEPARATOR)
    : input.split(/\n{2,}/);

  const seen = new Set();
  const items = [];

  for (const rawBlock of blocks) {
    const trimmed = rawBlock.trim();
    if (!trimmed) continue;
    const tx = parseGeneralIranianBankSms(trimmed, refNow);
    if (!tx) continue;
    if (tx.type !== 'WITHDRAWAL') continue;
    if (tx.amountToman < MIN_WITHDRAWAL_TOMAN) continue;
    if (seen.has(tx.key)) continue;
    seen.add(tx.key);
    items.push({ ...tx, rawSms: trimmed });
  }
  return items;
}

/** Suggests a category if the user's Persian voice text mentions a unique category keyword. */
export function matchCategoryFromVoice(spokenText) {
  const norm = ' ' + normalizePersian(spokenText).replace(/\u200C/g, ' ').replace(/[^\u0600-\u06FF\s]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  if (norm.trim().length === 0) return null;
  const matches = CATEGORIES.filter((cat) =>
    cat.spoken.some((w) => {
      const kw = normalizePersian(w).replace(/\u200C/g, ' ').trim();
      return norm.includes(` ${kw} `);
    })
  );
  return matches.length === 1 ? matches[0].name : null;
}

export function formatToman(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}
