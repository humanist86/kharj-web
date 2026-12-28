// Mobile-first interactive SVG charts for Kharj iPhone App (zero external dependencies)
import { MONTH_NAMES, formatJalali } from './jalali.js';
import { formatTomanFa, shiftDay, toPersianDigits } from './store.js';

export const CHART_COLORS = [
  '#c8933e', '#6d4329', '#0d8a8a', '#2563eb', '#dc2626',
  '#7c3aed', '#16a34a', '#db2777', '#ea580c', '#64748b',
];

/** Compact Persian number for tight mobile chart labels (e.g. 215000 -> ۲۱۵هـ, 1450000 -> ۱.۵م) */
export function compactTomanFa(val) {
  const n = Number(val) || 0;
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return toPersianDigits(m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')) + 'م';
  }
  if (n >= 1_000) {
    return toPersianDigits(Math.round(n / 1_000)) + 'هـ';
  }
  return toPersianDigits(Math.round(n));
}

/** 7-day mini sparkline bar card for the Home Screen */
export function renderSevenDayMiniChart(container, expenses, todayObj) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = shiftDay(todayObj, -i);
    const key = formatJalali(d);
    const sum = expenses
      .filter((e) => e.date === key)
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);
    days.push({
      key,
      dayNum: toPersianDigits(d.day),
      isToday: i === 0,
      amount: sum,
    });
  }
  const maxVal = Math.max(...days.map((d) => d.amount), 1);
  const weekTotal = days.reduce((s, d) => s + d.amount, 0);

  container.innerHTML = `
    <div class="mini-chart-head">
      <div>
        <strong>روند ۷ روز اخیر</strong>
        <small>مجموع هفته: ${formatTomanFa(weekTotal)} تومان</small>
      </div>
      <span class="mini-pill">۷ روزه</span>
    </div>
    <div class="mini-bars">
      ${days
        .map((d) => {
          const pct = d.amount > 0 ? Math.max(12, Math.round((d.amount / maxVal) * 100)) : 5;
          return `
            <div class="mini-bar-col${d.isToday ? ' today' : ''}">
              <span class="mini-bar-val">${d.amount > 0 ? compactTomanFa(d.amount) : ''}</span>
              <div class="mini-bar-track">
                <div class="mini-bar-fill" style="height:${pct}%"></div>
              </div>
              <span class="mini-bar-lbl">${d.isToday ? 'امروز' : d.dayNum}</span>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

/** Interactive Pie OR Donut chart with tap-to-inspect slice details */
export function renderCategoryPieOrDonut(container, cats, total, styleMode = 'donut', activeIdx = -1, onSelect = null) {
  if (!cats.length || total <= 0) {
    container.innerHTML = `<div class="empty-state" style="padding:18px 0"><p>در این بازه خرجی ثبت نشده است.</p></div>`;
    return;
  }

  const size = 180;
  const cx = 90, cy = 90;
  let svgInner = '';

  if (styleMode === 'pie') {
    const r = 78;
    let startAngle = -Math.PI / 2;
    svgInner = cats
      .map((c, i) => {
        const frac = c.amount / total;
        const angle = frac * Math.PI * 2;
        const endAngle = startAngle + angle;
        const color = CHART_COLORS[i % CHART_COLORS.length];
        const isSel = i === activeIdx;
        const mid = (startAngle + endAngle) / 2;
        const dx = isSel ? Math.cos(mid) * 6 : 0;
        const dy = isSel ? Math.sin(mid) * 6 : 0;

        let pathHtml;
        if (frac >= 0.999) {
          pathHtml = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" data-slice="${i}" style="cursor:pointer"/>`;
        } else {
          const x1 = cx + r * Math.cos(startAngle);
          const y1 = cy + r * Math.sin(startAngle);
          const x2 = cx + r * Math.cos(endAngle);
          const y2 = cy + r * Math.sin(endAngle);
          const large = angle > Math.PI ? 1 : 0;
          pathHtml = `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}" stroke="var(--card)" stroke-width="2" transform="translate(${dx.toFixed(1)},${dy.toFixed(1)})" data-slice="${i}" style="cursor:pointer;transition:transform 0.2s"/>`;
        }
        startAngle = endAngle;
        return pathHtml;
      })
      .join('');
  } else {
    const r = 64;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    const rings = cats
      .map((c, i) => {
        const frac = c.amount / total;
        const dash = frac * circ;
        const color = CHART_COLORS[i % CHART_COLORS.length];
        const sw = i === activeIdx ? 25 : 21;
        const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" data-slice="${i}" style="cursor:pointer;transition:stroke-width 0.18s"/>`;
        offset += dash;
        return el;
      })
      .join('');

    const sel = activeIdx >= 0 && cats[activeIdx] ? cats[activeIdx] : null;
    const centerTitle = sel ? sel.label : 'جمع کل';
    const centerVal = sel ? compactTomanFa(sel.amount) : compactTomanFa(total);
    const centerPct = sel ? `${toPersianDigits(Math.round((sel.amount * 100) / total))}٪` : 'تومان';

    svgInner = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--card-soft)" stroke-width="21"/>
      ${rings}
      <text x="${cx}" y="${cy - 12}" text-anchor="middle" fill="var(--muted)" font-size="11.5" font-weight="700" font-family="Vazirmatn,sans-serif">${centerTitle}</text>
      <text x="${cx}" y="${cy + 9}" text-anchor="middle" fill="var(--text)" font-size="18" font-weight="900" font-family="Vazirmatn,sans-serif">${centerVal}</text>
      <text x="${cx}" y="${cy + 26}" text-anchor="middle" fill="var(--primary)" font-size="11" font-weight="700" font-family="Vazirmatn,sans-serif">${centerPct}</text>
    `;
  }

  const sel = activeIdx >= 0 && cats[activeIdx] ? cats[activeIdx] : null;
  const callout = sel
    ? `<div class="chart-callout"><span><b>${sel.label}</b> (${toPersianDigits(sel.count)} خرج)</span><strong>${formatTomanFa(sel.amount)} تومان · ${toPersianDigits(Math.round((sel.amount * 100) / total))}٪</strong></div>`
    : `<div class="chart-callout muted">برای دیدن جزئیات، روی هر بخش نمودار لمس کن</div>`;

  const legend = cats
    .slice(0, 6)
    .map((c, i) => {
      const pct = Math.round((c.amount * 100) / total);
      return `
        <button type="button" class="legend-chip${i === activeIdx ? ' active' : ''}" data-slice="${i}">
          <span class="legend-dot" style="background:${CHART_COLORS[i % CHART_COLORS.length]}"></span>
          <span>${c.label}</span>
          <b>${toPersianDigits(pct)}٪</b>
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="pie-stage">
      <svg class="pie-svg" viewBox="0 0 ${size} ${size}">${svgInner}</svg>
    </div>
    ${callout}
    <div class="legend-chips">${legend}</div>
  `;

  if (onSelect) {
    for (const el of container.querySelectorAll('[data-slice]')) {
      el.onclick = () => {
        const idx = Number(el.dataset.slice);
        onSelect(idx === activeIdx ? -1 : idx);
      };
    }
  }
}

/** Interactive SVG Area/Line Chart OR Bar Chart for daily/monthly trends */
export function renderTrendChart(container, ser, isYearly, chartType = 'line', activeIdx = -1, onSelect = null) {
  if (!ser.length) {
    container.innerHTML = `<div class="empty-state" style="padding:18px 0"><p>داده‌ای برای رسم نمودار در این بازه نیست.</p></div>`;
    return;
  }

  const labelOf = (item) =>
    isYearly
      ? MONTH_NAMES[Number(item.label.slice(5, 7)) - 1]?.slice(0, 3) || item.label
      : toPersianDigits(item.label.slice(8, 10));

  const fullLabelOf = (item) =>
    isYearly
      ? `${MONTH_NAMES[Number(item.label.slice(5, 7)) - 1]} ${toPersianDigits(item.label.slice(0, 4))}`
      : toPersianDigits(item.label);

  const selItem = activeIdx >= 0 && ser[activeIdx] ? ser[activeIdx] : null;
  const callout = selItem
    ? `<div class="chart-callout"><span><b>${fullLabelOf(selItem)}</b> (${toPersianDigits(selItem.count)} خرج)</span><strong>${formatTomanFa(selItem.amount)} تومان</strong></div>`
    : `<div class="chart-callout muted">روی نقاط یا میله‌ها لمس کن تا مبلغ دقیق نمایش داده شود</div>`;

  if (chartType === 'bar') {
    const maxV = Math.max(...ser.map((x) => x.amount), 1);
    const cols = ser
      .map((item, i) => {
        const h = Math.max(8, Math.round((item.amount / maxV) * 104));
        return `
          <div class="bar-col${i === activeIdx ? ' active' : ''}" data-pt="${i}" style="cursor:pointer">
            <span class="bar-val">${compactTomanFa(item.amount)}</span>
            <div class="bar-stick" style="height:${h}px"></div>
            <span class="bar-lbl">${labelOf(item)}</span>
          </div>
        `;
      })
      .join('');
    container.innerHTML = `${callout}<div class="bar-chart">${cols}</div>`;
  } else {
    // Smooth SVG Area / Line chart
    const W = 340, H = 165;
    const padL = 14, padR = 14, padT = 22, padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxV = Math.max(...ser.map((x) => x.amount), 1);
    const avgV = ser.reduce((s, x) => s + x.amount, 0) / ser.length;
    const avgY = padT + plotH - (avgV / maxV) * plotH;

    const pts = ser.map((item, i) => {
      const x = ser.length === 1 ? padL + plotW / 2 : padL + (i / (ser.length - 1)) * plotW;
      const y = padT + plotH - (item.amount / maxV) * plotH;
      return { x, y, item, i };
    });

    // Smooth cubic path
    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      const cx1 = (p0.x + p1.x) / 2;
      lineD += ` C ${cx1.toFixed(1)} ${p0.y.toFixed(1)}, ${cx1.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    const baseLineY = padT + plotH;
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baseLineY} L ${pts[0].x.toFixed(1)} ${baseLineY} Z`;

    // Show at most ~7 x-axis labels to avoid crowding on mobile
    const step = Math.max(1, Math.ceil(pts.length / 7));
    const labels = pts
      .filter((_, i) => i === 0 || i === pts.length - 1 || i % step === 0)
      .map((p) => `<text x="${p.x.toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="Vazirmatn,sans-serif">${labelOf(p.item)}</text>`)
      .join('');

    const dots = pts
      .map((p) => {
        const isSel = p.i === activeIdx;
        return `
          <g data-pt="${p.i}" style="cursor:pointer">
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="13" fill="transparent"/>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isSel ? 6 : 4}" fill="${isSel ? 'var(--accent)' : 'var(--primary)'}" stroke="var(--card)" stroke-width="2"/>
            ${isSel ? `<text x="${p.x.toFixed(1)}" y="${Math.max(12, p.y - 10).toFixed(1)}" text-anchor="middle" fill="var(--text)" font-size="10.5" font-weight="800" font-family="Vazirmatn,sans-serif">${compactTomanFa(p.item.amount)}</text>` : ''}
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      ${callout}
      <svg class="line-svg" viewBox="0 0 ${W} ${H}">
        <defs>
          <linearGradient id="kharjAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <line x1="${padL}" y1="${baseLineY}" x2="${W - padR}" y2="${baseLineY}" stroke="var(--border)" stroke-width="1"/>
        <line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${W - padR}" y2="${avgY.toFixed(1)}" stroke="var(--accent)" stroke-width="1.2" stroke-dasharray="4 4" opacity="0.8"/>
        <text x="${W - padR}" y="${Math.max(12, avgY - 4).toFixed(1)}" text-anchor="end" fill="var(--accent)" font-size="9.5" font-weight="700" font-family="Vazirmatn,sans-serif">میانگین: ${compactTomanFa(avgV)}</text>
        <path d="${areaD}" fill="url(#kharjAreaGrad)"/>
        <path d="${lineD}" fill="none" stroke="var(--primary)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        ${labels}
        ${dots}
      </svg>
    `;
  }

  if (onSelect) {
    for (const el of container.querySelectorAll('[data-pt]')) {
      el.onclick = () => {
        const idx = Number(el.dataset.pt);
        onSelect(idx === activeIdx ? -1 : idx);
      };
    }
  }
}

/** Stacked horizontal comparison: Bank vs Cash + Account share bars */
export function renderAccountBreakdownChart(container, expensesInPeriod, accounts) {
  const total = expensesInPeriod.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  if (total <= 0) {
    container.innerHTML = `<div class="empty-state" style="padding:14px 0"><p>در این بازه تراکنشی ثبت نشده است.</p></div>`;
    return;
  }
  const bankSum = expensesInPeriod.filter((e) => e.type !== 'نقدی').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const cashSum = total - bankSum;
  const bankPct = Math.round((bankSum * 100) / total);
  const cashPct = 100 - bankPct;

  const accBars = accounts
    .map((a, i) => {
      const pct = Math.round((a.amount * 100) / total);
      const color = a.label === 'نقدی' ? '#0d8a8a' : CHART_COLORS[i % CHART_COLORS.length];
      return `
        <div class="cat-bar-row">
          <div class="cat-bar-top">
            <span>${a.label === 'نقدی' ? '💵' : '💳'} <b>${a.label}</b> <small style="color:var(--muted)">(${toPersianDigits(a.count)})</small></span>
            <span><b>${formatTomanFa(a.amount)}</b> <small style="color:var(--muted)">تومان · ${toPersianDigits(pct)}٪</small></span>
          </div>
          <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${pct}%;background:${color}"></div></div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="split-bar-labels">
      <span>💳 بانکی: <b>${toPersianDigits(bankPct)}٪</b> (${compactTomanFa(bankSum)})</span>
      <span>💵 نقدی: <b>${toPersianDigits(cashPct)}٪</b> (${compactTomanFa(cashSum)})</span>
    </div>
    <div class="split-bar">
      <div class="split-seg-bank" style="width:${bankPct}%"></div>
      <div class="split-seg-cash" style="width:${cashPct}%"></div>
    </div>
    <div style="margin-top:14px">${accBars}</div>
  `;
}
