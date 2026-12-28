// Exact JavaScript port of app/src/main/java/ir/kharj/app/core/Jalali.kt
// 100% offline Gregorian <-> Jalali conversion and Tehran date/time helpers.

export const MONTH_NAMES = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

const LEAP_REMAINDERS = new Set([1, 5, 9, 13, 17, 22, 26, 30]);

export function isLeapJalali(year) {
  return LEAP_REMAINDERS.has(((year % 33) + 33) % 33);
}

export function jalaliMonthLength(year, month) {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isLeapJalali(year) ? 30 : 29;
}

export function gregorianToJalali(gy, gm, gd) {
  const cumulative = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400) +
    gd +
    cumulative[gm - 1];
  let jy = -1595 + 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return { year: jy, month: jm, day: jd };
}

export function formatJalali({ year, month, day }) {
  return `${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
}

export function inferJalaliYear(month, day, received) {
  const sms = month * 31 + day;
  const now = received.month * 31 + received.day;
  return sms > now + 1 ? received.year - 1 : received.year;
}

/** Returns current date & time in Asia/Tehran timezone (falls back to device clock if Intl TZ unavailable). */
export function nowTehran(dateObj = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(dateObj);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value);
    const gy = get('year');
    const gm = get('month');
    const gd = get('day');
    const hh = String(get('hour')).padStart(2, '0');
    const mm = String(get('minute')).padStart(2, '0');
    const jalali = gregorianToJalali(gy, gm, gd);
    return {
      jalali,
      date: formatJalali(jalali),
      month: jalali.month,
      time: `${hh}:${mm}`,
    };
  } catch {
    const jalali = gregorianToJalali(dateObj.getFullYear(), dateObj.getMonth() + 1, dateObj.getDate());
    const hh = String(dateObj.getHours()).padStart(2, '0');
    const mm = String(dateObj.getMinutes()).padStart(2, '0');
    return {
      jalali,
      date: formatJalali(jalali),
      month: jalali.month,
      time: `${hh}:${mm}`,
    };
  }
}

export function parseJalaliString(text) {
  const clean = normalizeDigits(String(text || '')).trim();
  const parts = clean.split(/[\/\-]/).map((p) => Number(p.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) return null;
  const [year, month, day] = parts;
  if (year < 1300 || year > 1500 || month < 1 || month > 12) return null;
  if (day < 1 || day > jalaliMonthLength(year, month)) return null;
  return { year, month, day };
}

export function normalizeDigits(str) {
  return String(str || '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}
