// Pure zero-dependency browser RTL .xlsx generator matching Android Xlsx.kt (all 5 sheets!)
import { byCategory, categoryMatrix, compareExpensesAsc, periodPrefix, series, sumPeriod } from './store.js';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function concatBytes(chunks) {
  const total = chunks.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

async function maybeDeflateRaw(rawBytes) {
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      return { data: new Uint8Array(buf), method: 8 };
    } catch {
      // Fallback to store (method 0)
    }
  }
  return { data: rawBytes, method: 0 };
}

async function buildZip(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, body } of entries) {
    const nameBytes = enc.encode(name);
    const rawBytes = typeof body === 'string' ? enc.encode(body) : body;
    const crc = crc32(rawBytes);
    const { data, method } = await maybeDeflateRaw(rawBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(local.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(8, method, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, data.length, true);
    ldv.setUint32(22, rawBytes.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(central.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, data.length, true);
    cdv.setUint32(24, rawBytes.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((s, a) => s + a.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);

  return concatBytes([...localParts, ...centralParts, eocd]);
}

function escXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

export async function generateKharjXlsxBytes(expenses, todayObj) {
  const sorted = [...expenses].sort(compareExpensesAsc);
  const dayP = periodPrefix(todayObj, 'day');
  const monthP = periodPrefix(todayObj, 'month');
  const yearP = periodPrefix(todayObj, 'year');

  const sheets = [
    {
      name: 'خرج‌ها',
      header: ['ردیف', 'تاریخ شمسی', 'ماه', 'شرح', 'گروه هزینه', 'مبلغ (تومان)', 'ساعت', 'نوع', 'حساب / بانک'],
      widths: [8, 14, 7, 38, 18, 18, 8, 10, 24],
      rows: sorted.map((e, i) => [
        i + 1,
        e.date,
        Number(e.month) || '',
        e.note || '',
        e.category,
        Number(e.amount) || 0,
        e.time || '',
        e.type || 'بانکی',
        e.account || '',
      ]),
    },
    {
      name: 'خلاصه دسته‌ها',
      header: ['ردیف', 'دسته', `امروز ${dayP}`, `ماه ${monthP}`, `سال ${yearP}`],
      widths: [8, 18, 20, 20, 20],
      rows: [
        ...categoryMatrix(sorted, todayObj).map((m, i) => [i + 1, m.label, m.day, m.month, m.year]),
        ['', 'جمع کل', sumPeriod(sorted, dayP), sumPeriod(sorted, monthP), sumPeriod(sorted, yearP)],
      ],
    },
    {
      name: 'جمع روزانه',
      header: ['ردیف', 'تاریخ', 'تعداد', 'مبلغ (تومان)'],
      widths: [8, 14, 10, 18],
      rows: series(sorted, '', 10).map((r, i) => [i + 1, r.label, r.count, r.amount]),
    },
    {
      name: 'جمع ماهانه',
      header: ['ردیف', 'ماه', 'تعداد', 'مبلغ (تومان)'],
      widths: [8, 14, 10, 18],
      rows: series(sorted, '', 7).map((r, i) => [i + 1, r.label, r.count, r.amount]),
    },
    {
      name: 'دسته در هر ماه',
      header: ['ردیف', 'ماه', 'دسته', 'تعداد', 'مبلغ (تومان)'],
      widths: [8, 12, 18, 10, 18],
      rows: series(sorted, '', 7)
        .flatMap((m) => byCategory(sorted, m.label).map((c) => [m.label, c.label, c.count, c.amount]))
        .map((row, i) => [i + 1, ...row]),
    },
  ];

  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const hdr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  const entries = [
    {
      name: '[Content_Types].xml',
      body:
        hdr +
        `<Types xmlns="${pkg}/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>` +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('') +
        `</Types>`,
    },
    {
      name: '_rels/.rels',
      body:
        hdr +
        `<Relationships xmlns="${pkg}/relationships">` +
        `<Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      body:
        hdr +
        `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>` +
        sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        `</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      body:
        hdr +
        `<Relationships xmlns="${pkg}/relationships">` +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      body:
        hdr +
        `<styleSheet xmlns="${main}">` +
        `<fonts count="2"><font><sz val="11"/><name val="Tahoma"/></font>` +
        `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font></fonts>` +
        `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
        `<fill><patternFill patternType="solid"><fgColor rgb="FF5D3A24"/></patternFill></fill></fills>` +
        `<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>` +
        `<cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/>` +
        `<xf numFmtId="3" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    },
  ];

  sheets.forEach((sheet, idx) => {
    const allRows = [sheet.header, ...sheet.rows];
    const data = allRows
      .map(
        (row, r) =>
          `<row r="${r + 1}">` +
          row
            .map((val, c) => {
              const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
              if (typeof val === 'number' && Number.isFinite(val)) {
                return `<c r="${ref}" s="2"><v>${val}</v></c>`;
              }
              return `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${escXml(val)}</t></is></c>`;
            })
            .join('') +
          `</row>`
      )
      .join('');
    const cols = sheet.widths
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join('');
    entries.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      body:
        hdr +
        `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1">` +
        `<pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>` +
        `<cols>${cols}</cols><sheetData>${data}</sheetData></worksheet>`,
    });
  });

  return buildZip(entries);
}
