import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Language, capitalizeFirst, getLocale } from '../i18n/translations';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfPasswordReason = 'NEED_PASSWORD' | 'INCORRECT_PASSWORD';

export class PdfPasswordError extends Error {
  reason: PdfPasswordReason;
  constructor(reason: PdfPasswordReason, message?: string, lang: Language = 'en') {
    super(
      message ||
        (reason === 'INCORRECT_PASSWORD'
          ? lang === 'es'
            ? 'Contraseña de PDF incorrecta. Verifica e intenta de nuevo.'
            : 'Incorrect PDF password. Please double-check and try again.'
          : lang === 'es'
          ? 'Este estado en PDF está protegido con contraseña. Ingrésala para desbloquearlo.'
          : 'This PDF statement is password-protected. Please enter its password to unlock.')
    );
    this.name = 'PdfPasswordError';
    this.reason = reason;
  }
}

export interface ParsedStatementResult {
  detectedAccountName: string;
  statementPeriod: string;
  rawLines: string[];
  transactions: Array<{
    title: string;
    amount: number;
    type: 'income' | 'expense';
    category: string;
    date: string;
    notes: string;
    isLoanPayment: boolean;
  }>;
}

interface PositionedChunk {
  x: number;
  y: number;
  str: string;
}

interface PdfRowMeta {
  text: string;
  chunks: PositionedChunk[];
}

interface ColumnLayoutHints {
  debitX: number | null;
  creditX: number | null;
  balanceX: number | null;
  hasRunningBalanceTable: boolean;
  openingBalance: number | null;
  preferSecondDate: boolean;
}

export type DateOrder = 'DMY' | 'MDY';

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, ene: 1, enero: 1,
  feb: 2, february: 2, febrero: 2,
  mar: 3, march: 3, marzo: 3,
  apr: 4, april: 4, abr: 4, abril: 4,
  may: 5, mayo: 5,
  jun: 6, june: 6, junio: 6,
  jul: 7, july: 7, julio: 7,
  aug: 8, august: 8, ago: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, set: 9, septiembre: 9, setiembre: 9,
  oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11,
  dec: 12, december: 12, dic: 12, diciembre: 12
};

const MONTH_TEXT_PATTERN =
  '(?:ene(?:ro)?|feb(?:ruary|rero)?|mar(?:ch|zo)?|abr(?:il)?|may(?:o)?|jun(?:e|io)?|jul(?:y|io)?|ago(?:sto)?|sep(?:t(?:ember|iembre)?|tiembre)?|set(?:iembre)?|oct(?:ober|ubre)?|nov(?:ember|iembre)?|dic(?:iembre)?|jan(?:uary)?|apr(?:il)?|aug(?:ust)?|dec(?:ember)?)';

const NON_DATE_RATIO_RE = /^(?:24\/7|7\/24)$/;
const INSTALLMENT_PREFIX_RE = /(?:cuota|parcela|quota|installment|mes|no\.?|nro\.?|num\.?|#)\s*$/i;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1995 || year > 2050 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDay;
}

function resolveYearForMonth(month: number, fallbackYear: number, fallbackMonth: number): number {
  if (fallbackMonth <= 3 && month >= 10) return fallbackYear - 1;
  if (fallbackMonth >= 11 && month <= 2) return fallbackYear + 1;
  return fallbackYear;
}

function formatIsoYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function buildCoreDateGroupSource(): string {
  const iso = `\\d{4}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{1,2}`;
  const dmyCompact = `\\d{1,2}${MONTH_TEXT_PATTERN}(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2})?(?![a-zA-Z0-9\\/\\-\\.,:])`;
  const dmyText = `\\d{1,2}(?:\\s+del?\\s+|[\\s\\-\\/\\.])${MONTH_TEXT_PATTERN}\\.?(?:(?:\\s+del?\\s+|[\\-\\/\\.])(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2}(?![\\d\\/\\-\\.,:]))|\\s+(?:19\\d{2}|20[0-3]\\d)(?![.,]\\d)|\\s+\\d{2}(?![\\d\\/\\-\\.,:]|\\s+(?:del?\\s+)?${MONTH_TEXT_PATTERN}\\b))?`;
  const mdyCompact = `${MONTH_TEXT_PATTERN}\\d{1,2}(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2})?(?![a-zA-Z0-9\\/\\-\\.,:])`;
  const mdyText = `${MONTH_TEXT_PATTERN}\\.?(?:\\s+|[\\-\\/\\.])\\d{1,2}(?:(?:\\s*,\\s*|[\\-\\/\\.])(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2}(?![\\d\\/\\-\\.,:]))|\\s+(?:19\\d{2}|20[0-3]\\d)(?![.,]\\d)|\\s+\\d{2}(?![\\d\\/\\-\\.,:]|\\s+(?:del?\\s+)?${MONTH_TEXT_PATTERN}\\b))?`;
  const numFull = `\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.](?:19\\d{2}|20[0-3]\\d|\\d{2})(?![\\d\\/\\-\\.])`;
  const numShort = `\\d{1,2}[\\/\\-\\.]\\d{1,2}(?![\\d\\/\\-\\.,])`;
  return `(?:${iso}|${dmyCompact}|${dmyText}|${mdyCompact}|${mdyText}|${numFull}|${numShort})`;
}

const CORE_DATE_GROUP = buildCoreDateGroupSource();
const HEADER_FULL_DATE_RE = new RegExp(
  `\\b((?:\\d{4}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{1,2})|(?:\\d{1,2}(?:\\s+del?\\s+|[\\s\\-\\/\\.])${MONTH_TEXT_PATTERN}\\.?(?:\\s+del?\\s+|[\\s\\-\\/\\.,]*)(?:19\\d{2}|20[0-3]\\d|\\d{2}))|(?:${MONTH_TEXT_PATTERN}\\.?[\\s\\-\\/\\.]+\\d{1,2}(?:\\s*,?\\s*|\\-\\/\\.)(?:19\\d{2}|20[0-3]\\d|\\d{2}))|(?:\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.](?:19\\d{2}|20[0-3]\\d|\\d{2})))\\b`,
  'gi'
);

function parseFlexibleDateWithMeta(
  raw: string,
  fallbackYear: number,
  fallbackMonth: number,
  dateOrder: DateOrder = 'DMY'
): { iso: string; usedChars: number } | null {
  const s = raw.trim().replace(/[.,;:]+$/, '');
  if (!s || NON_DATE_RATIO_RE.test(s)) return null;

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const iso = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (isValidCalendarDate(y, m, d)) {
      return { iso: formatIsoYmd(y, m, d), usedChars: raw.length };
    }
    return null;
  }

  // DD MMM YYYY, DD-MMM-YYYY, DD de MMM del YYYY, DD MMM, DD/MMM, or compact DDMmm / DDMmmYY / DDMmmYYYY
  const dmyText = s.match(
    /^(\d{1,2})(\s+del?\s+|[\s\-\/\.]*)([a-záéíóúñ]{3,12})\.?(?:(\s+del?\s+|[\s\-\/\.,]*)(\d{2,4}))?$/i
  );
  if (dmyText) {
    const d = Number(dmyText[1]);
    const mKey = dmyText[3].toLowerCase().replace('.', '');
    const m = MONTH_MAP[mKey];
    if (m && d >= 1 && d <= 31) {
      const yearSep = dmyText[4] || '';
      const rawYear = dmyText[5] || '';
      if (rawYear) {
        let y = Number(rawYear);
        const isTwoDigit = rawYear.length === 2;
        if (isTwoDigit) y += 2000;
        const hasExplicitSep = /[\/\-\.,]|\bdel?\b/i.test(yearSep) || dmyText[2] === '';
        const isPlausible =
          rawYear.length === 4
            ? y >= 1995 && y <= 2040
            : hasExplicitSep
            ? y >= 2000 && y <= new Date().getFullYear() + 2
            : Math.abs(y - fallbackYear) <= 3;
        if (isPlausible && isValidCalendarDate(y, m, d)) {
          return { iso: formatIsoYmd(y, m, d), usedChars: raw.length };
        }
        // Space-separated implausible 2-digit number after month (e.g. "15 NOV 08 CAFE") -> treat only "15 NOV" as date
        if (isTwoDigit && !hasExplicitSep) {
          const fallbackY = resolveYearForMonth(m, fallbackYear, fallbackMonth);
          if (isValidCalendarDate(fallbackY, m, d)) {
            const withoutYear = raw.replace(/\s+\d{2}\s*$/, '');
            return { iso: formatIsoYmd(fallbackY, m, d), usedChars: withoutYear.length };
          }
        }
        return null;
      }
      const y = resolveYearForMonth(m, fallbackYear, fallbackMonth);
      if (isValidCalendarDate(y, m, d)) {
        return { iso: formatIsoYmd(y, m, d), usedChars: raw.length };
      }
    }
  }

  // MMM DD, YYYY or MMM DD or compact OCT08 / OCT0826 / OCT082026
  const mdyText = s.match(
    /^([a-záéíóúñ]{3,12})\.?([\s\-\/\.]*)(\d{1,2})(?:([\s\-\/\.,]+)(\d{2,4}))?$/i
  );
  if (mdyText) {
    const mKey = mdyText[1].toLowerCase().replace('.', '');
    const m = MONTH_MAP[mKey];
    const d = Number(mdyText[3]);
    if (m && d >= 1 && d <= 31) {
      const yearSep = mdyText[4] || '';
      const rawYear = mdyText[5] || '';
      if (rawYear) {
        let y = Number(rawYear);
        const isTwoDigit = rawYear.length === 2;
        if (isTwoDigit) y += 2000;
        const hasExplicitSep = /[\/\-\.,]/.test(yearSep);
        const isPlausible =
          rawYear.length === 4
            ? y >= 1995 && y <= 2040
            : hasExplicitSep
            ? y >= 2000 && y <= new Date().getFullYear() + 2
            : Math.abs(y - fallbackYear) <= 3;
        if (isPlausible && isValidCalendarDate(y, m, d)) {
          return { iso: formatIsoYmd(y, m, d), usedChars: raw.length };
        }
        if (isTwoDigit && !hasExplicitSep) {
          const fallbackY = resolveYearForMonth(m, fallbackYear, fallbackMonth);
          if (isValidCalendarDate(fallbackY, m, d)) {
            const withoutYear = raw.replace(/\s+\d{2}\s*$/, '');
            return { iso: formatIsoYmd(fallbackY, m, d), usedChars: withoutYear.length };
          }
        }
        return null;
      }
      const y = resolveYearForMonth(m, fallbackYear, fallbackMonth);
      if (isValidCalendarDate(y, m, d)) {
        return { iso: formatIsoYmd(y, m, d), usedChars: raw.length };
      }
    }
  }

  // Numeric with year: DD/MM/YYYY or MM/DD/YYYY
  const numericFull = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
  if (numericFull) {
    const p1 = Number(numericFull[1]);
    const p2 = Number(numericFull[2]);
    let y = Number(numericFull[3]);
    if (numericFull[3].length === 2) y += 2000;
    let day = dateOrder === 'MDY' ? p2 : p1;
    let month = dateOrder === 'MDY' ? p1 : p2;
    if (month > 12 && day >= 1 && day <= 12) {
      const tmp = month;
      month = day;
      day = tmp;
    }
    if (isValidCalendarDate(y, month, day)) {
      return { iso: formatIsoYmd(y, month, day), usedChars: raw.length };
    }
    return null;
  }

  // Numeric short without year: DD/MM or MM/DD
  const numericShort = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})$/);
  if (numericShort) {
    const p1 = Number(numericShort[1]);
    const p2 = Number(numericShort[2]);
    let day = dateOrder === 'MDY' ? p2 : p1;
    let month = dateOrder === 'MDY' ? p1 : p2;
    if (month > 12 && day >= 1 && day <= 12) {
      const tmp = month;
      month = day;
      day = tmp;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const y = resolveYearForMonth(month, fallbackYear, fallbackMonth);
      if (isValidCalendarDate(y, month, day)) {
        return { iso: formatIsoYmd(y, month, day), usedChars: raw.length };
      }
    }
  }

  return null;
}

export function parseFlexibleDate(
  raw: string,
  fallbackYear: number,
  fallbackMonth: number,
  dateOrder: DateOrder = 'DMY'
): string | null {
  const res = parseFlexibleDateWithMeta(raw, fallbackYear, fallbackMonth, dateOrder);
  return res ? res.iso : null;
}

export function detectDateOrder(
  samples: string[],
  contextText = '',
  referenceMonth?: number,
  preferredLang: Language = 'en'
): DateOrder {
  let dmyVotes = 0;
  let mdyVotes = 0;
  const pairSamples: Array<[number, number]> = [];
  const pairRe = /(?:^|[\s(,;|])(\d{1,2})[\/\-\.](\d{1,2})(?:[\/\-\.](?:19\d{2}|20[0-3]\d|\d{2}))?(?=$|[\s),;|:\-])/g;

  for (const line of samples) {
    pairRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(line)) !== null) {
      const p1 = Number(m[1]);
      const p2 = Number(m[2]);
      if (p1 === 24 && p2 === 7) continue;
      if (p1 === 7 && p2 === 24) continue;
      const before = line.slice(Math.max(0, m.index - 20), m.index + (m[0].length - `${m[1]}/${m[2]}`.length));
      if (INSTALLMENT_PREFIX_RE.test(before)) continue;
      if (p1 > 31 || p2 > 31 || p1 < 1 || p2 < 1) continue;

      if (p1 > 12 && p2 <= 12) dmyVotes++;
      else if (p2 > 12 && p1 <= 12) mdyVotes++;
      else if (p1 <= 12 && p2 <= 12) pairSamples.push([p1, p2]);
    }
  }

  if (dmyVotes > mdyVotes) return 'DMY';
  if (mdyVotes > dmyVotes) return 'MDY';

  // Tie-breaker: compare how consistently p1 vs p2 matches the statement's month (or previous month)
  if (referenceMonth && referenceMonth >= 1 && referenceMonth <= 12 && pairSamples.length >= 2) {
    const prevMonth = referenceMonth === 1 ? 12 : referenceMonth - 1;
    let p1MonthHits = 0;
    let p2MonthHits = 0;
    const p1Unique = new Set<number>();
    const p2Unique = new Set<number>();
    for (const [p1, p2] of pairSamples) {
      if (p1 === referenceMonth || p1 === prevMonth) p1MonthHits++;
      if (p2 === referenceMonth || p2 === prevMonth) p2MonthHits++;
      p1Unique.add(p1);
      p2Unique.add(p2);
    }
    if (p2MonthHits > p1MonthHits && p2Unique.size <= p1Unique.size + 1) return 'DMY';
    if (p1MonthHits > p2MonthHits && p1Unique.size <= p2Unique.size + 1) return 'MDY';
    if (p2Unique.size <= 2 && p1Unique.size >= 4) return 'DMY';
    if (p1Unique.size <= 2 && p2Unique.size >= 4) return 'MDY';
  }

  const lowerCtx = contextText.toLowerCase();
  const hasDmyHints =
    /\b(?:qik|popular|bhd|banreservas|scotiabank|santa cruz|apap|promerica|lafise|vimenca|bdi|caribe|ademi|bbva|santander|fecha|estado\s+de\s+cuenta|corte|saldo|d[eé]bito|cr[eé]dito|rd\$|dop)\b/i.test(
      lowerCtx
    );
  const hasMdyHints =
    /\b(?:chase|amex|american express|citi|bank of america|capital one|wells fargo|discover|barclays)\b/i.test(
      lowerCtx
    ) ||
    (!hasDmyHints &&
      /\b(?:statement\s+period|closing\s+date|opening\s+date|billing\s+cycle|new\s+balance|previous\s+balance)\b/i.test(
        lowerCtx
      ));

  if (hasMdyHints && !hasDmyHints) return 'MDY';
  if (hasDmyHints) return 'DMY';
  return preferredLang === 'es' ? 'DMY' : 'DMY';
}

function inferStatementYearAndMonth(
  fileName: string,
  lines: string[],
  lang: Language = 'en'
): { year: number; month: number; dateOrder: DateOrder; period: string; accountName: string } {
  const headerLines = lines.slice(0, 60);
  const headerText = headerLines.join('\n');
  const fullSampleText = `${fileName}\n${lines.slice(0, 120).join('\n')}`;
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth() + 1;

  // Initial pass for date order using all lines (excluding filename)
  const initialDateOrder = detectDateOrder(lines, headerText, undefined, lang);

  // Priority 1: Explicit cutoff / closing / statement period END date in header lines
  const priorityLabelPatterns = [
    /(?:fecha\s+(?:de\s+)?corte|corte\s+al|al\s+corte|fecha\s+(?:del\s+)?estado|fecha\s+de\s+emisi[oó]n|closing\s+date|statement\s+date|period\s+end(?:ing)?|ending\s+date)[^\n]{0,60}/gi,
    /(?:per[ií]odo|periodo|statement\s+period|billing\s+cycle|desde\b|from\b)[^\n]{0,80}/gi
  ];

  let foundPriorityDate = false;
  for (const labelRe of priorityLabelPatterns) {
    let lm: RegExpExecArray | null;
    while ((lm = labelRe.exec(headerText)) !== null) {
      const snippet = lm[0];
      // Extract all full dates in the snippet; for ranges ("01/11/2026 - 30/11/2026"), pick the LAST (end/closing) date.
      HEADER_FULL_DATE_RE.lastIndex = 0;
      const matches: string[] = [];
      let dm: RegExpExecArray | null;
      while ((dm = HEADER_FULL_DATE_RE.exec(snippet)) !== null) {
        matches.push(dm[1]);
      }
      if (matches.length > 0) {
        const parsed = parseFlexibleDate(matches[matches.length - 1], year, month, initialDateOrder);
        if (parsed) {
          const [py, pm] = parsed.split('-').map(Number);
          if (py >= 2010 && py <= now.getFullYear() + 1 && pm >= 1 && pm <= 12) {
            year = py;
            month = pm;
            foundPriorityDate = true;
            break;
          }
        }
      }
      // Also handle "November 2026" / "Nov 2026" / "Noviembre 2026" / "11/2026" right after a period label
      const monthYearRe = new RegExp(`\\b(${MONTH_TEXT_PATTERN})\\.?(?:\\s+del?\\s+|[\\s\\-/\\.]+)(20[1-3]\\d)\\b`, 'gi');
      const myMatches: Array<{ m: number; y: number }> = [];
      let mym: RegExpExecArray | null;
      while ((mym = monthYearRe.exec(snippet)) !== null) {
        const mm = MONTH_MAP[mym[1].toLowerCase()];
        const yy = Number(mym[2]);
        if (mm && yy >= 2010 && yy <= now.getFullYear() + 1) {
          myMatches.push({ m: mm, y: yy });
        }
      }
      if (myMatches.length > 0) {
        const chosen = myMatches[myMatches.length - 1];
        year = chosen.y;
        month = chosen.m;
        foundPriorityDate = true;
        break;
      }
    }
    if (foundPriorityDate) break;
  }

  // Priority 2: Look for non-excluded full dates in header (skip opening/birth/due dates)
  if (!foundPriorityDate) {
    const filteredHeader = headerLines
      .filter(l => !/(?:apertura|opening|nacimiento|birth|l[ií]mite\s+de\s+pago|due\s+date|vencimiento)/i.test(l))
      .join('\n');

    HEADER_FULL_DATE_RE.lastIndex = 0;
    const headerFullDates: Array<{ y: number; m: number }> = [];
    let dm: RegExpExecArray | null;
    while ((dm = HEADER_FULL_DATE_RE.exec(filteredHeader)) !== null) {
      const parsed = parseFlexibleDate(dm[1], year, month, initialDateOrder);
      if (parsed) {
        const [py, pm] = parsed.split('-').map(Number);
        if (py >= 2015 && py <= now.getFullYear() + 1 && pm >= 1 && pm <= 12) {
          headerFullDates.push({ y: py, m: pm });
        }
      }
    }

    if (headerFullDates.length > 0) {
      // Choose the latest reasonable date (closing date of the statement period)
      headerFullDates.sort((a, b) => a.y * 12 + a.m - (b.y * 12 + b.m));
      const latest = headerFullDates[headerFullDates.length - 1];
      year = latest.y;
      month = latest.m;
      foundPriorityDate = true;
    }
  }

  // Priority 3: Month + Year text pattern anywhere in header or filename (e.g. "Nov 2026", "Noviembre 2026", "2026-11", "11/2026")
  if (!foundPriorityDate) {
    const textSources = [headerText, fileName];
    for (const src of textSources) {
      const monthYearText = src.match(
        new RegExp(`\\b(${MONTH_TEXT_PATTERN})\\.?(?:\\s+del?\\s+|[\\s\\-/\\._]+)(20[1-3]\\d)\\b`, 'i')
      );
      if (monthYearText && MONTH_MAP[monthYearText[1].toLowerCase()]) {
        month = MONTH_MAP[monthYearText[1].toLowerCase()];
        year = Number(monthYearText[2]);
        foundPriorityDate = true;
        break;
      }
      const isoMonthYear = src.match(/\b(20[1-3]\d)[\/\-_](0[1-9]|1[0-2])\b/);
      if (isoMonthYear) {
        year = Number(isoMonthYear[1]);
        month = Number(isoMonthYear[2]);
        foundPriorityDate = true;
        break;
      }
      const slashMonthYear = src.match(/\b(0?[1-9]|1[0-2])[\/\-_](20[1-3]\d)\b/);
      if (slashMonthYear) {
        month = Number(slashMonthYear[1]);
        year = Number(slashMonthYear[2]);
        foundPriorityDate = true;
        break;
      }
      const yearOnly = src.match(/\b(20[1-3]\d)\b/);
      if (yearOnly) {
        year = Number(yearOnly[1]);
      }
    }
  }

  // Final date order detection informed by the resolved statement month
  const dateOrder = detectDateOrder(lines, fullSampleText, month, lang);

  let accountName = fileName.replace(/\.[^/.]+$/, '').trim();
  const knownBanks = ['QIK', 'Popular', 'Banco Popular', 'BHD', 'Banreservas', 'Scotiabank', 'Santa Cruz', 'APAP', 'Chase', 'Amex', 'Citi', 'Bank of America', 'Capital One'];
  for (const bank of knownBanks) {
    if (fullSampleText.toLowerCase().includes(bank.toLowerCase())) {
      accountName = bank;
      break;
    }
  }

  const monthName = capitalizeFirst(
    new Date(year, month - 1, 1).toLocaleString(getLocale(lang), { month: 'short' })
  );
  return {
    year,
    month,
    dateOrder,
    period: `${monthName} ${year}`,
    accountName
  };
}

export function stripDatesFromTitle(
  rawTitle: string,
  options?: { rowDate?: string; fallbackYear?: number; fallbackMonth?: number; dateOrder?: DateOrder }
): string {
  let result = (rawTitle || '').trim();
  if (!result) return '';

  const rowMonthDay = (() => {
    const rd = (options?.rowDate || '').slice(0, 10);
    const m = rd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
  })();

  // Strip orphaned leading date labels (e.g. "Fecha: 05/11/2026 UBER")
  result = result.replace(/^(?:fecha(?:\s+(?:valor|entrada|posteo|transac(?:ci[oó]n)?|compra))?|date|trans\s+date|post\s+date|f\.\s*(?:valor|trans|compra)?)[\s:.\-–|•]*/i, '');

  // Pass A: Remove full dates (ISO, numeric w/ year, text-month w/ optional year, compact DDMmm / MMMDd)
  const fullOrTextDateRe = new RegExp(
    `(?:^|[\\s(\\[,;:|\\-–•])((?:\\d{4}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{1,2})|(?:\\d{1,2}${MONTH_TEXT_PATTERN}(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2})?(?![a-zA-Z0-9]))|(?:\\d{1,2}(?:\\s+del?\\s+|[\\s\\-\\/\\.])${MONTH_TEXT_PATTERN}\\.?(?:(?:\\s+del?\\s+|[\\-\\/\\.])(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2}(?![\\d\\/\\-\\.,:]))|\\s+(?:19\\d{2}|20[0-3]\\d)(?![.,]\\d)|\\s+\\d{2}(?![\\d\\/\\-\\.,:]|\\s+(?:del?\\s+)?${MONTH_TEXT_PATTERN}\\b))?)|(?:${MONTH_TEXT_PATTERN}\\d{1,2}(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2})?(?![a-zA-Z0-9]))|(?:${MONTH_TEXT_PATTERN}\\.?(?:\\s+|[\\-\\/\\.])\\d{1,2}(?:(?:\\s*,\\s*|[\\-\\/\\.])(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2}(?![\\d\\/\\-\\.,:]))|\\s+(?:19\\d{2}|20[0-3]\\d)(?![.,]\\d))?)|(?:\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.](?:19\\d{2}|20[0-3]\\d|\\d{2})(?![\\d\\/\\-\\.])))` +
      `(?=$|[\\s)\\],;:|\\-–•])`,
    'gi'
  );

  // Run multiple passes because stripping one date may expose an adjacent date at start/delimiter
  for (let pass = 0; pass < 3; pass++) {
    const next = result.replace(fullOrTextDateRe, (match, token: string, offset: number) => {
      const parsed = parseFlexibleDateWithMeta(
        token,
        options?.fallbackYear || new Date().getFullYear(),
        options?.fallbackMonth || new Date().getMonth() + 1,
        options?.dateOrder || 'DMY'
      );
      if (!parsed) return match;
      // Only keep the delimiter before token if it wasn't at the start
      const prefixChar = match.slice(0, match.length - token.length);
      if (offset === 0) return ' ';
      return prefixChar === '(' || prefixChar === '[' ? prefixChar : ' ';
    });
    if (next === result) break;
    result = next;
  }

  // Pass B: Remove short numeric dates (DD/MM, MM/DD, DD-MM, DD.MM) except 24/7, 7/24, and installment ratios ("CUOTA 03/12")
  const shortNumDateRe = /(^|[\s(\[,;:|–•\-])(\d{1,2}[\/\-\.]\d{1,2})(?=$|[\s)\],;:|–•\-])/g;
  for (let pass = 0; pass < 3; pass++) {
    const next = result.replace(shortNumDateRe, (match, prefix: string, token: string, offset: number) => {
      const norm = token.replace(/[\-\.]/g, '/');
      if (NON_DATE_RATIO_RE.test(norm)) return match;
      const before = result.slice(Math.max(0, offset - 20), offset + prefix.length);
      if (INSTALLMENT_PREFIX_RE.test(before)) return match;

      const [aStr, bStr] = norm.split('/');
      const a = Number(aStr);
      const b = Number(bStr);
      if (a < 1 || b < 1 || a > 31 || b > 31 || (a > 12 && b > 12)) return match;

      const endPos = offset + match.length;
      const atStart = offset === 0 || /^[\s(\[\-–|•:,\/]*$/.test(result.slice(0, offset + prefix.length));
      const atEnd = endPos >= result.length || /^[\s)\]\-–|•:,\/]*$/.test(result.slice(endPos));
      const inParens = prefix === '(' || prefix === '[';
      const matchesRowDate = Boolean(
        rowMonthDay &&
          ((a === rowMonthDay.d && b === rowMonthDay.m) ||
            (b === rowMonthDay.d && a === rowMonthDay.m) ||
            ((b === rowMonthDay.m || (rowMonthDay.m === 1 ? b === 12 : b === rowMonthDay.m - 1)) && a <= 31 && aStr.length === 2 && bStr.length === 2) ||
            ((a === rowMonthDay.m || (rowMonthDay.m === 1 ? a === 12 : a === rowMonthDay.m - 1)) && b <= 31 && aStr.length === 2 && bStr.length === 2))
      );
      if (atStart || atEnd || inParens || matchesRowDate) {
        return inParens ? prefix : ' ';
      }
      return match;
    });
    if (next === result) break;
    result = next;
  }

  // Strip leading/trailing separators and timestamps left behind (e.g. "- 14:32:05", "02:15 PM")
  result = result
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/^[\s\-–|•:/,]+/, '')
    .replace(/[\s\-–|•:/,]+$/, '')
    .replace(/^\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b\s*/i, '')
    .replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\s*$/i, '')
    .replace(/^(?:fecha(?:\s+(?:valor|entrada|posteo|transac(?:ci[oó]n)?|compra))?|date|trans\s+date|post\s+date)[\s:.\-–|•]*/i, '')
    .replace(/^[\s\-–|•:/,]+/, '')
    .replace(/[\s\-–|•:/,]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return result;
}

function parseFormattedAmount(raw: string): number {
  let cleaned = raw.trim().replace(/[^0-9.,-]/g, '');
  if (!cleaned) return 0;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma > lastDot && lastComma >= cleaned.length - 3) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }

  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : Math.abs(num);
}

function parseSignedAmount(raw: string): number {
  const val = parseFormattedAmount(raw);
  const trimmed = raw.trim();
  const isNeg =
    trimmed.startsWith('-') ||
    trimmed.endsWith('-') ||
    /-\s*(?:CR|DB|DR)?$/i.test(trimmed) ||
    (trimmed.includes('(') && trimmed.includes(')'));
  return isNeg ? -val : val;
}

function inferCategory(title: string, availableCategories: string[]): string {
  const lower = title.toLowerCase();
  const findCat = (candidates: string[]) => {
    for (const c of candidates) {
      const match = availableCategories.find(ac => ac.toLowerCase() === c.toLowerCase());
      if (match) return match;
    }
    return candidates[0];
  };

  if (/impuesto|dgii|itbis|comisi[oó]n|bank fee|tax/i.test(lower)) {
    return findCat(['Utilities', 'Bills', 'Fees', 'Other']);
  }
  if (/uber|didi|indrive|taxi|cabify|gas|shell|texaco|total|sunix|isla|peaje|rd vial|metro|fuel|parking|estacionamiento/i.test(lower)) {
    return findCat(['Transport', 'Transporte']);
  }
  if (/supermercado|sirena|la sirena|jumbo|bravo|nacional|ole|hiper|pricesmart|carrefour|grocery|walmart|market|colmado/i.test(lower)) {
    return findCat(['Groceries', 'Supermarket', 'Food']);
  }
  if (/netflix|spotify|apple\.com|itunes|disney|hbo|max|youtube|amazon prime|claude|openai|chatgpt|google one|icloud|adobe|microsoft|playstation|xbox|steam/i.test(lower)) {
    return findCat(['Subscriptions', 'Entertainment']);
  }
  if (/restaurante|restaurant|mcdonald|burger|pizza|domino|kfc|wendy|subway|starbucks|cafe|coffee|bistro|grill|sushi|taco|bar|bakery|heladeria/i.test(lower)) {
    return findCat(['Dining', 'Restaurants', 'Food']);
  }
  if (/claro|altice|viva|edesur|edenorte|edeeste|caasd|coraasan|electric|agua|internet|telecom|utility|utilities/i.test(lower)) {
    return findCat(['Utilities', 'Bills']);
  }
  if (/amazon|temu|shein|ebay|zara|ikea|store|tienda|mall|plaza|ferreteria|ochoa|americana/i.test(lower)) {
    return findCat(['Shopping']);
  }
  if (/cine|cinema|caribbean|concert|ticket|hotel|airbnb|booking|vuelo|airline|copa|jetblue|delta|american air/i.test(lower)) {
    return findCat(['Entertainment', 'Travel']);
  }
  if (/alquiler|rent|hipoteca|mortgage|mantenimiento|condominio/i.test(lower)) {
    return findCat(['Housing']);
  }
  if (/nomina|salary|payroll|sueldo|freelance|honorario/i.test(lower)) {
    return findCat(['Salary', 'Freelance']);
  }
  return findCat(['Other']);
}

const SKIP_SUMMARY_PATTERNS = [
  /\bsaldo\s+anterior\b/i,
  /\bbalance\s+anterior\b/i,
  /\bsaldo\s+al\s+corte\b/i,
  /\bbalance\s+al\s+corte\b/i,
  /\bsaldo\s+final\b/i,
  /\bbalance\s+final\b/i,
  /\bsaldo\s+total\b/i,
  /\btotal\s+a\s+pagar\b/i,
  /\bpago\s+m[ií]nimo\b/i,
  /\bpago\s+de\s+contado\b/i,
  /\bl[ií]mite\s+de\s+cr[eé]dito\b/i,
  /\bcr[eé]dito\s+disponible\b/i,
  /\bfecha\s+l[ií]mite\b/i,
  /\bfecha\s+de\s+corte\b/i,
  /\bprevious\s+balance\b/i,
  /\bnew\s+balance\b/i,
  /\bending\s+balance\b/i,
  /\bstatement\s+balance\b/i,
  /\bminimum\s+payment\b/i,
  /\bcredit\s+limit\b/i,
  /\bavailable\s+credit\b/i,
  /\bpayment\s+due\s+date\b/i,
  /\btotal\s+(?:de\s+)?(?:cargos|consumos|pagos|cr[eé]ditos|d[eé]bitos|purchases|payments|fees|interest)\b/i,
  /^(?:fecha|fechas|date)\s+(?:de\s+)?(?:entrada|transac|descripci[oó]n|description|concepto|detalle)/i,
  /^(?:p[aá]gina|page|pag)\s+\d+/i
];

async function extractPdfRowsWithPositions(
  file: File,
  password?: string,
  lang: Language = 'en'
): Promise<PdfRowMeta[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: arrayBuffer,
    ...(password ? { password } : {})
  });

  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    pdf = await loadingTask.promise;
  } catch (err: any) {
    const isPasswordErr =
      err?.name === 'PasswordException' ||
      err?.code === pdfjsLib.PasswordResponses.NEED_PASSWORD ||
      err?.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD ||
      /password/i.test(String(err?.message || ''));
    if (isPasswordErr) {
      const reason: PdfPasswordReason =
        err?.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD || Boolean(password)
          ? 'INCORRECT_PASSWORD'
          : 'NEED_PASSWORD';
      throw new PdfPasswordError(reason, undefined, lang);
    }
    throw err;
  }

  const allRows: PdfRowMeta[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const chunks: PositionedChunk[] = [];
    for (const item of textContent.items as any[]) {
      const str = String(item?.str || '').trim();
      if (!str) continue;
      const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
      chunks.push({
        x: Number(transform[4]) || 0,
        y: Number(transform[5]) || 0,
        str
      });
    }

    chunks.sort((a, b) => b.y - a.y || a.x - b.x);

    const groupedRows: PositionedChunk[][] = [];
    for (const chunk of chunks) {
      const lastRow = groupedRows[groupedRows.length - 1];
      if (lastRow && Math.abs(lastRow[0].y - chunk.y) <= 3.5) {
        lastRow.push(chunk);
      } else {
        groupedRows.push([chunk]);
      }
    }

    for (const row of groupedRows) {
      row.sort((a, b) => a.x - b.x);
      const rawText = row.map(c => c.str).join(' ').replace(/\s+/g, ' ').trim();
      const text = normalizePdfRowText(rawText);
      if (text) {
        allRows.push({ text, chunks: row });
      }
    }
  }

  return allRows;
}

function normalizePdfRowText(text: string): string {
  return text
    .replace(/(RD|US)\s+\$/gi, '$1$')
    .replace(/(\d)\s*,\s*(\d{3})\b/g, '$1,$2')
    .replace(/(\d)\s+([.,]\d{2})(?=\s|$|[^\d])/g, '$1$2')
    .replace(/(^|\s)-\s+(\d)/g, '$1-$2')
    // Rejoin dates split across PDF text chunks (e.g. "05 / 11 / 2026" -> "05/11/2026", "15 - NOV - 26" -> "15-NOV-26")
    .replace(/\b(\d{4})\s*([\/\-\.])\s*(\d{1,2})\s*\2\s*(\d{1,2})\b/g, '$1$2$3$2$4')
    .replace(/\b(\d{1,2})\s*([\/\-\.])\s*(\d{1,2})\s*\2\s*(\d{2,4})\b/g, '$1$2$3$2$4')
    .replace(
      new RegExp(`\\b(\\d{1,2})\\s*([\\/\\-\\.])\\s*(${MONTH_TEXT_PATTERN})\\.?(?:\\s*\\2\\s*(\\d{2,4}))?\\b`, 'gi'),
      (_m, d, sep, mon, y) => (y ? `${d}${sep}${mon}${sep}${y}` : `${d}${sep}${mon}`)
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export async function extractPdfTextLines(
  file: File,
  password?: string,
  lang: Language = 'en'
): Promise<string[]> {
  const rows = await extractPdfRowsWithPositions(file, password, lang);
  return rows.map(r => r.text);
}

function detectColumnLayout(rows: PdfRowMeta[]): ColumnLayoutHints {
  let debitX: number | null = null;
  let creditX: number | null = null;
  let balanceX: number | null = null;
  let hasRunningBalanceTable = false;
  let openingBalance: number | null = null;
  let preferSecondDate = false;

  for (const row of rows) {
    const upper = row.text.toUpperCase();

    // Detect when a table lists Posting/Entry date BEFORE actual Transaction/Purchase date
    const entryMatch = upper.match(/\b(?:ENTRADA|POST(?:ED|ING)?|REGISTRO|FECHA\s+VALOR|PROCESS(?:ED)?)\b/);
    const transMatch = upper.match(/\b(?:TRANSAC(?:CI[OÓ]N|\.)?|COMPRA|CONSUMO|TRANSACTION)\b/);
    if (entryMatch && transMatch && entryMatch.index !== undefined && transMatch.index !== undefined) {
      if (entryMatch.index < transMatch.index) {
        preferSecondDate = true;
      }
    }

    if (
      openingBalance === null &&
      /(?:BALANCE|SALDO)\s+(?:ANTERIOR|INICIAL)|PREVIOUS\s+BALANCE/i.test(upper)
    ) {
      const amtMatch = row.text.match(/([+\-\(]?\d{1,3}(?:,\d{3})*\.\d{2}|[+\-\(]?\d{1,3}(?:\.\d{3})*,\d{2}|[+\-\(]?\d+[.,]\d{2})\)?/);
      if (amtMatch) {
        openingBalance = parseSignedAmount(amtMatch[0]);
      }
    }

    const looksLikeTableHeader =
      /(?:D[EÉ]BITO|RETIROS|CARGOS)/.test(upper) &&
      /(?:CR[EÉ]DITO|DEP[OÓ]SITOS|ABONOS)/.test(upper) &&
      /(?:BALANCE|SALDO)/.test(upper);

    if (
      looksLikeTableHeader ||
      (/(?:DETALLE|DESCRIPCI[OÓ]N|CONCEPTO|MONTO|FECHA)/.test(upper) && /(?:BALANCE|SALDO)\b/.test(upper))
    ) {
      hasRunningBalanceTable = true;
      for (const ch of row.chunks) {
        const cUpper = ch.str.toUpperCase();
        if (debitX === null && /^(?:D[EÉ]BITO|RETIROS|CARGOS)/.test(cUpper)) debitX = ch.x;
        if (creditX === null && /^(?:CR[EÉ]DITO|DEP[OÓ]SITOS|ABONOS)/.test(cUpper)) creditX = ch.x;
        if (balanceX === null && /^(?:BALANCE|SALDO)/.test(cUpper)) balanceX = ch.x;
      }
    }
  }

  return {
    debitX,
    creditX,
    balanceX,
    hasRunningBalanceTable,
    openingBalance,
    preferSecondDate
  };
}

function stripLeadingRefTokens(text: string): string {
  // Remove leading long bank reference/authorization numbers like "85130076282640957207059" (6 to 35 chars)
  // while preserving short merchant numbers like "7 Eleven" or dates like "08OCT" or "05/10/2026".
  let result = text.trim();
  for (let pass = 0; pass < 3; pass++) {
    const next = result
      .replace(/^(?:#?\d{6,35})\s*[-–|•:]?\s+/i, '')
      .replace(/^(?:[A-Z]{1,4}\d{6,30})\s*[-–|•:]?\s+/i, '')
      .trim();
    if (next === result) break;
    result = next;
  }
  return result;
}

export async function parsePdfStatementLocally(
  file: File,
  availableCategories: string[],
  preferredCurrency: string,
  password?: string,
  lang: Language = 'en'
): Promise<ParsedStatementResult> {
  const rows = await extractPdfRowsWithPositions(file, password, lang);
  const lines = rows.map(r => r.text);
  const meta = inferStatementYearAndMonth(file.name, lines, lang);
  const layout = detectColumnLayout(rows);

  const dateTokenRegex = new RegExp(`^(${CORE_DATE_GROUP})(?=\\s|$|[,;:|\\-–•)])`, 'i');
  const anywhereDateRegex = new RegExp(`(?:^|[\\s(\\[,;:|\\-–•])(${CORE_DATE_GROUP})(?=$|[\\s)\\],;:|\\-–•])`, 'gi');

  const amountTokenRegex =
    /[+\-\(]?(?:(?:RD\$|US\$|DOP|USD|EUR|\$|€|£)\s*)?[+\-\(]?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})\)?-?(?:\s*(?:CR|DB|DR))?/gi;

  const decimalAmountPattern =
    /([+\-\(]?\s*(?:RD\$|US\$|DOP|USD|EUR|\$|€|£)\s*)?([+\-\(]?\d{1,3}(?:,\d{3})*\.\d{2}|[+\-\(]?\d{1,3}(?:\.\d{3})*,\d{2}|[+\-\(]?\d+[.,]\d{2})\)?(\s*-)?(?:\s*(CR|DB|DR))?/gi;

  const isLikelyPrefixToken = (tok: string): boolean => {
    const clean = tok.replace(/[^a-zA-Z0-9]/g, '');
    if (!clean) return true;
    if (/\d/.test(clean)) return true;
    return /^(?:REF|TX|TXN|DOC|AUT|AUTH|ID|NO|NRO|COM|FECHA|DATE|OP|OPER|TARJ|CARD|SEC|POS|ACH|LBTR)$/i.test(clean);
  };

  const matchDateAtStart = (text: string): { rawDate: string; parsedIso: string; afterSource: string } | null => {
    const tryDirect = (src: string) => {
      const m = src.match(dateTokenRegex);
      if (!m) return null;
      const parsed = parseFlexibleDateWithMeta(m[1], meta.year, meta.month, meta.dateOrder);
      if (!parsed) return null;
      return {
        rawDate: m[1].slice(0, parsed.usedChars),
        parsedIso: parsed.iso,
        afterSource: src.slice(parsed.usedChars)
      };
    };

    const cleaned = stripLeadingRefTokens(text).replace(/^[\s\-–|•:,]+/, '');
    const direct = tryDirect(cleaned);
    if (direct) return direct;

    // Allow 1-2 short reference/card tokens (never merchant names!) before date (e.g. "4521 15/11/2026 ..." or "REF 991 15 NOV ...")
    const oneTok = cleaned.match(/^([A-Z0-9\-#*]{1,18})\s+(.+)$/i);
    if (oneTok && isLikelyPrefixToken(oneTok[1])) {
      const m1 = tryDirect(oneTok[2].replace(/^[\s\-–|•:,]+/, ''));
      if (m1) return m1;
      const twoTok = oneTok[2].match(/^([A-Z0-9\-#*]{1,18})\s+(.+)$/i);
      if (twoTok && isLikelyPrefixToken(twoTok[1])) {
        const m2 = tryDirect(twoTok[2].replace(/^[\s\-–|•:,]+/, ''));
        if (m2) return m2;
      }
    }
    return null;
  };

  // Pre-merge wrapped rows where a date-starting transaction row has its amount on the following 1-3 lines
  const mergedRows: PdfRowMeta[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cur = rows[i];
    if (
      !SKIP_SUMMARY_PATTERNS.some(p => p.test(cur.text)) &&
      matchDateAtStart(cur.text) &&
      !new RegExp(decimalAmountPattern.source, 'i').test(cur.text)
    ) {
      let combinedText = cur.text;
      let combinedChunks = [...cur.chunks];
      let j = i + 1;
      while (j < rows.length && j <= i + 3) {
        const next = rows[j];
        if (matchDateAtStart(next.text) || SKIP_SUMMARY_PATTERNS.some(p => p.test(next.text))) {
          break;
        }
        combinedText = `${combinedText} ${next.text}`.replace(/\s+/g, ' ').trim();
        combinedChunks = [...combinedChunks, ...next.chunks];
        if (new RegExp(decimalAmountPattern.source, 'i').test(next.text)) {
          j++;
          break;
        }
        j++;
      }
      if (j > i + 1) {
        mergedRows.push({ text: combinedText, chunks: combinedChunks });
        i = j - 1;
        continue;
      }
    }
    mergedRows.push(cur);
  }

  const transactions: ParsedStatementResult['transactions'] = [];
  const runningBalanceMeta: Array<{
    txIndex: number;
    txValue: number;
    balValue: number;
    wasAutoInferred: boolean;
  }> = [];
  let runningBalance: number | null = layout.openingBalance;

  for (let i = 0; i < mergedRows.length; i++) {
    const row = mergedRows[i];
    const rawLine = row.text;
    if (SKIP_SUMMARY_PATTERNS.some(p => p.test(rawLine))) continue;

    const dateFound = matchDateAtStart(rawLine);
    if (!dateFound) continue;
    let parsedDate = dateFound.parsedIso;

    let remainder = stripLeadingRefTokens(dateFound.afterSource)
      .replace(/^[\s\-–|•:,/]+/, '')
      .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b\s*/i, '');

    // Strip optional second/third dates right after the first (e.g., ENTRADA + TRANSAC. on Popular/BHD statements, or posting date on CC)
    let consumedExtraDates = 0;
    while (consumedExtraDates < 2) {
      const cleanedRem = stripLeadingRefTokens(remainder).replace(/^[\s\-–|•:,/]+/, '');
      const extraMatch = cleanedRem.match(dateTokenRegex);
      if (!extraMatch) break;
      const extraParsed = parseFlexibleDateWithMeta(extraMatch[1], meta.year, meta.month, meta.dateOrder);
      if (!extraParsed) break;
      if (consumedExtraDates === 0 && layout.preferSecondDate) {
        const t1 = Date.parse(parsedDate);
        const t2 = Date.parse(extraParsed.iso);
        if (!isNaN(t1) && !isNaN(t2) && Math.abs(t1 - t2) / (1000 * 60 * 60 * 24) <= 10) {
          parsedDate = extraParsed.iso;
        }
      }
      remainder = stripLeadingRefTokens(cleanedRem.slice(extraParsed.usedChars))
        .replace(/^[\s\-–|•:,/]+/, '')
        .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b\s*/i, '');
      consumedExtraDates++;
    }

    // Find all formatted monetary amounts with 2 decimals in remainder
    const rawAmountMatches: Array<{
      full: string;
      index: number;
      currencyHint: string;
      value: number;
      isCredit: boolean;
      isNegative: boolean;
    }> = [];

    decimalAmountPattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = decimalAmountPattern.exec(remainder)) !== null) {
      const full = m[0];
      const val = parseFormattedAmount(m[2]);
      if (val <= 0) continue;
      if (!/[.,]\d{2}$/.test(m[2].replace(/[+\-\(\)]/g, ''))) continue;
      const currencyHint = (m[1] || '').toUpperCase();
      const trailingMinus = Boolean(m[3]);
      const suffix = (m[4] || '').toUpperCase();
      const isNeg = trailingMinus || full.includes('-') || (full.includes('(') && full.includes(')'));
      const isCredit = suffix === 'CR' || full.trim().startsWith('+');
      rawAmountMatches.push({
        full,
        index: m.index,
        currencyHint,
        value: val,
        isCredit,
        isNegative: isNeg
      });
    }

    if (rawAmountMatches.length === 0) continue;

    let chosen = rawAmountMatches[rawAmountMatches.length - 1];
    let inferredTypeFromBalance: 'income' | 'expense' | null = null;
    let sliceTitleAtIndex = rawAmountMatches[0].index;

    const looksLikeRunningBalanceRow =
      rawAmountMatches.length >= 2 &&
      (layout.hasRunningBalanceTable ||
        (runningBalance !== null &&
          (Math.abs(runningBalance + rawAmountMatches[rawAmountMatches.length - 2].value - rawAmountMatches[rawAmountMatches.length - 1].value) <= 0.05 ||
            Math.abs(runningBalance - rawAmountMatches[rawAmountMatches.length - 2].value - rawAmountMatches[rawAmountMatches.length - 1].value) <= 0.05)));

    let rowBalValue: number | null = null;
    if (looksLikeRunningBalanceRow) {
      const balMatch = rawAmountMatches[rawAmountMatches.length - 1];
      const txMatch = rawAmountMatches[rawAmountMatches.length - 2];
      chosen = txMatch;
      sliceTitleAtIndex = txMatch.index;
      rowBalValue = balMatch.isNegative ? -balMatch.value : balMatch.value;

      if (runningBalance !== null) {
        if (Math.abs(runningBalance + txMatch.value - rowBalValue) <= 0.05) {
          inferredTypeFromBalance = 'income';
        } else if (Math.abs(runningBalance - txMatch.value - rowBalValue) <= 0.05) {
          inferredTypeFromBalance = 'expense';
        }
      }
      runningBalance = rowBalValue;

      // Fallback to geometric X-coordinate check if running balance math wasn't available
      if (!inferredTypeFromBalance && layout.debitX !== null && layout.creditX !== null) {
        const cleanTarget = txMatch.full.replace(/[^0-9.,]/g, '');
        const matchingChunk = row.chunks.find(c => {
          const cleanChunk = c.str.replace(/[^0-9.,]/g, '');
          return cleanChunk.length >= 3 && (cleanChunk.includes(cleanTarget) || cleanTarget.includes(cleanChunk));
        });
        if (matchingChunk) {
          const distCredit = Math.abs(matchingChunk.x - layout.creditX);
          const distDebit = Math.abs(matchingChunk.x - layout.debitX);
          inferredTypeFromBalance = distCredit < distDebit ? 'income' : 'expense';
        }
      }
    } else if (rawAmountMatches.length >= 2) {
      const normCur = (hint: string) =>
        hint.includes('RD') || hint.includes('DOP')
          ? 'DOP'
          : hint.includes('US')
          ? 'USD'
          : hint.includes('EUR') || hint.includes('€')
          ? 'EUR'
          : '';
      const distinctCurrencies = new Set(rawAmountMatches.map(a => normCur(a.currencyHint)).filter(Boolean));
      const prefUpper = preferredCurrency.toUpperCase();

      if (distinctCurrencies.size >= 2) {
        const matchedPref = rawAmountMatches.find(a => normCur(a.currencyHint) === prefUpper);
        chosen = matchedPref || rawAmountMatches[0];
      } else {
        // When both amounts share the same currency (e.g. Transaction + Running Balance), the first is the transaction amount
        const hinted = rawAmountMatches.find(a => Boolean(a.currencyHint));
        chosen = hinted || rawAmountMatches[0];
      }
    }

    let titlePart = sliceTitleAtIndex > 2 ? remainder.slice(0, sliceTitleAtIndex) : remainder.replace(amountTokenRegex, ' ');
    titlePart = stripLeadingRefTokens(titlePart)
      .replace(/\b(?:RD\$|US\$|DOP|USD|EUR)\s*\.00\b/gi, '')
      .replace(/\b(?:RD\$|US\$|DOP|USD|EUR)\b/gi, '')
      .replace(/\s+\.00\b/g, '');
    titlePart = stripDatesFromTitle(titlePart, {
      rowDate: parsedDate,
      fallbackYear: meta.year,
      fallbackMonth: meta.month,
      dateOrder: meta.dateOrder
    });

    if (!titlePart || titlePart.length < 2) continue;
    if (SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) continue;

    const lowerTitle = titlePart.toLowerCase();
    const isTaxOrFee = /\b(?:impuesto|dgii|itbis|comisi[oó]n|cargo\s+por|fee|tax)\b/i.test(lowerTitle);
    const isPaymentKeyword =
      !isTaxOrFee &&
      /\b(?:pago(?:\s+tarjeta|\s+tc|\s+pr[eé]stamo|\s+m[ií]nimo)?|abono\s+(?:tarjeta|pr[eé]stamo|cuota)|payment|pay\s+thank\s+you)\b/i.test(lowerTitle);
    const isIncomeKeyword =
      /\b(?:cashback|devoluci[oó]n|reembolso|refund|dep[oó]sito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|cr[eé]dito(?:\s+a\s+favor)?|nota\s+de\s+cr[eé]dito|n\.?\s*c\.?|abono(?:\s+a\s+cuenta|\s+n[oó]mina|\s+interes(?:es)?)?|intereses?\s+ganados?|n[oó]mina|salary|payroll|lbtr\s+rec|ach\s+rec)\b/i.test(
        lowerTitle
      );

    let type: 'income' | 'expense' = 'expense';
    if (inferredTypeFromBalance) {
      type = inferredTypeFromBalance;
    } else if (chosen.isNegative) {
      type = 'expense';
    } else if (isIncomeKeyword || (chosen.isCredit && !isPaymentKeyword)) {
      type = 'income';
    } else if (
      layout.hasRunningBalanceTable &&
      !chosen.isNegative &&
      rawAmountMatches.some(a => a.isNegative)
    ) {
      type = 'income';
    }

    const isLoanPayment = isPaymentKeyword && type === 'expense';
    const otherAmounts = rawAmountMatches.filter(a => a !== chosen).map(a => a.full.trim());
    const notesPrefix = lang === 'es' ? 'Montos ref. estado:' : 'Statement ref amounts:';
    const notes = otherAmounts.length > 0 ? `${notesPrefix} ${otherAmounts.join(', ')}` : '';

    const txIndex = transactions.length;
    if (rowBalValue !== null) {
      runningBalanceMeta.push({
        txIndex,
        txValue: chosen.value,
        balValue: rowBalValue,
        wasAutoInferred: Boolean(inferredTypeFromBalance)
      });
    }

    transactions.push({
      title: titlePart.slice(0, 180),
      amount: chosen.value,
      type,
      category: inferCategory(titlePart, availableCategories).slice(0, 45),
      date: parsedDate,
      notes: notes.slice(0, 400),
      isLoanPayment
    });
  }

  // Descending (newest-first) running-balance pass: check if bal[k+1] +/- tx[k] == bal[k]
  if (runningBalanceMeta.length >= 2) {
    let ascHits = 0;
    let descHits = 0;
    for (let k = 1; k < runningBalanceMeta.length; k++) {
      const prev = runningBalanceMeta[k - 1];
      const curr = runningBalanceMeta[k];
      if (
        Math.abs(prev.balValue + curr.txValue - curr.balValue) <= 0.05 ||
        Math.abs(prev.balValue - curr.txValue - curr.balValue) <= 0.05
      ) {
        ascHits++;
      }
      if (
        Math.abs(curr.balValue + prev.txValue - prev.balValue) <= 0.05 ||
        Math.abs(curr.balValue - prev.txValue - prev.balValue) <= 0.05
      ) {
        descHits++;
      }
    }
    if (descHits > ascHits) {
      for (let k = 0; k < runningBalanceMeta.length - 1; k++) {
        const curr = runningBalanceMeta[k];
        const older = runningBalanceMeta[k + 1];
        if (Math.abs(older.balValue + curr.txValue - curr.balValue) <= 0.05) {
          transactions[curr.txIndex].type = 'income';
        } else if (Math.abs(older.balValue - curr.txValue - curr.balValue) <= 0.05) {
          transactions[curr.txIndex].type = 'expense';
        }
      }
    }
  }

  // Pass 2 fallback: if strict start-of-line date matching found 0 transactions,
  // support statements with dates anywhere in the row (e.g. Desc | Date | Amount)
  // OR neobank statements with standalone date-subheader lines grouping transactions below them.
  if (transactions.length === 0) {
    // Merge wrapped lines where a line has a date anywhere (with text) and the next line(s) carry the amount
    const pass2Rows: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const curText = rows[i].text;
      if (SKIP_SUMMARY_PATTERNS.some(p => p.test(curText))) continue;

      anywhereDateRegex.lastIndex = 0;
      const hasAnyDate = anywhereDateRegex.test(curText);
      const hasAnyAmt = new RegExp(decimalAmountPattern.source, 'i').test(curText);
      const textWithoutDates = curText.replace(anywhereDateRegex, ' ').trim();
      const isPureDateSubheader = /^(?:fecha|date|d[ií]a)?[:\s\-–•|]*$/i.test(textWithoutDates);

      if (hasAnyDate && !hasAnyAmt && !isPureDateSubheader) {
        let merged = curText;
        let j = i + 1;
        while (j < rows.length && j <= i + 2) {
          const nextText = rows[j].text;
          anywhereDateRegex.lastIndex = 0;
          if (anywhereDateRegex.test(nextText) || SKIP_SUMMARY_PATTERNS.some(p => p.test(nextText))) break;
          merged = `${merged} ${nextText}`.replace(/\s+/g, ' ').trim();
          if (new RegExp(decimalAmountPattern.source, 'i').test(nextText)) {
            j++;
            break;
          }
          j++;
        }
        if (j > i + 1) {
          pass2Rows.push(merged);
          i = j - 1;
          continue;
        }
      }
      pass2Rows.push(curText);
    }

    let activeGroupDate: string | null = null;
    for (let i = 0; i < pass2Rows.length; i++) {
      const rawLine = pass2Rows[i];
      if (SKIP_SUMMARY_PATTERNS.some(p => p.test(rawLine))) continue;

      let parsedDate: string | null = null;
      let lineWithoutDate = rawLine;

      anywhereDateRegex.lastIndex = 0;
      const dateHits: Array<{ raw: string; parsed: string; index: number; length: number }> = [];
      let dm: RegExpExecArray | null;
      while ((dm = anywhereDateRegex.exec(rawLine)) !== null) {
        const hitStart = dm.index + (dm[0].length - dm[1].length);
        const before = rawLine.slice(Math.max(0, hitStart - 20), hitStart);
        if (NON_DATE_RATIO_RE.test(dm[1].replace(/[\-\.]/g, '/')) || INSTALLMENT_PREFIX_RE.test(before)) {
          continue;
        }
        const pd = parseFlexibleDateWithMeta(dm[1], meta.year, meta.month, meta.dateOrder);
        if (pd) {
          dateHits.push({
            raw: dm[1].slice(0, pd.usedChars),
            parsed: pd.iso,
            index: hitStart,
            length: pd.usedChars
          });
        }
      }

      if (dateHits.length > 0) {
        if (layout.preferSecondDate && dateHits.length >= 2) {
          const t1 = Date.parse(dateHits[0].parsed);
          const t2 = Date.parse(dateHits[1].parsed);
          parsedDate =
            !isNaN(t1) && !isNaN(t2) && Math.abs(t1 - t2) / (1000 * 60 * 60 * 24) <= 10
              ? dateHits[1].parsed
              : dateHits[0].parsed;
        } else {
          parsedDate = dateHits[0].parsed;
        }
        let stripped = rawLine;
        for (const hit of [...dateHits].reverse()) {
          stripped = `${stripped.slice(0, hit.index)} ${stripped.slice(hit.index + hit.length)}`;
        }
        lineWithoutDate = stripped.replace(/\s+/g, ' ').trim();
      }

      const amounts: Array<{
        full: string;
        index: number;
        currencyHint: string;
        value: number;
        isNegative: boolean;
        isCredit: boolean;
      }> = [];
      decimalAmountPattern.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = decimalAmountPattern.exec(lineWithoutDate)) !== null) {
        const full = am[0];
        const val = parseFormattedAmount(am[2]);
        if (val <= 0) continue;
        if (!/[.,]\d{2}$/.test(am[2].replace(/[+\-\(\)]/g, ''))) continue;
        const trailingMinus = Boolean(am[3]);
        const suffix = (am[4] || '').toUpperCase();
        amounts.push({
          full,
          index: am.index,
          currencyHint: (am[1] || '').toUpperCase(),
          value: val,
          isNegative: trailingMinus || full.includes('-') || (full.includes('(') && full.includes(')')),
          isCredit: suffix === 'CR' || full.trim().startsWith('+')
        });
      }

      // Only treat as a standalone date subheader if there are no amounts and virtually no non-date label text
      if (
        parsedDate &&
        amounts.length === 0 &&
        /^(?:fecha|date|d[ií]a)?[:\s\-–•|]*$/i.test(lineWithoutDate)
      ) {
        activeGroupDate = parsedDate;
        continue;
      }

      const effectiveDate = parsedDate || activeGroupDate;
      if (!effectiveDate || amounts.length === 0) continue;

      let chosen = amounts[0];
      if (amounts.length >= 2) {
        const normCur = (hint: string) =>
          hint.includes('RD') || hint.includes('DOP')
            ? 'DOP'
            : hint.includes('US')
            ? 'USD'
            : hint.includes('EUR') || hint.includes('€')
            ? 'EUR'
            : '';
        const distinctCurrencies = new Set(amounts.map(a => normCur(a.currencyHint)).filter(Boolean));
        const prefUpper = preferredCurrency.toUpperCase();

        if (layout.hasRunningBalanceTable) {
          chosen = amounts[amounts.length - 2];
        } else if (distinctCurrencies.size >= 2) {
          chosen = amounts.find(a => normCur(a.currencyHint) === prefUpper) || amounts[0];
        } else {
          chosen = amounts.find(a => Boolean(a.currencyHint)) || amounts[0];
        }
      }

      let titlePart =
        amounts[0].index > 3
          ? lineWithoutDate.slice(0, amounts[0].index)
          : lineWithoutDate.replace(amountTokenRegex, ' ');

      titlePart = stripLeadingRefTokens(titlePart)
        .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b\s*/i, '')
        .replace(/\b(?:RD\$|US\$|DOP|USD|EUR)\s*\.00\b/gi, '')
        .replace(/\b(?:RD\$|US\$|DOP|USD|EUR)\b/gi, '')
        .replace(/\s+\.00\b/g, '');
      titlePart = stripDatesFromTitle(titlePart, {
        rowDate: effectiveDate,
        fallbackYear: meta.year,
        fallbackMonth: meta.month,
        dateOrder: meta.dateOrder
      });

      if (!titlePart || titlePart.length < 2) continue;
      if (SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) continue;

      const lowerTitle = titlePart.toLowerCase();
      const isTaxOrFee = /\b(?:impuesto|dgii|itbis|comisi[oó]n|cargo\s+por|fee|tax)\b/i.test(lowerTitle);
      const isPaymentKeyword =
        !isTaxOrFee &&
        /\b(?:pago|abono|payment|pay\s+thank\s+you|pago\s+tarjeta|pago\s+tc|pago\s+recibido)\b/i.test(lowerTitle);
      const isIncomeKeyword =
        /\b(?:cashback|devoluci[oó]n|reembolso|refund|dep[oó]sito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|cr[eé]dito(?:\s+a\s+favor)?|intereses?\s+ganados?|n[oó]mina|salary|payroll)\b/i.test(
          lowerTitle
        );

      const type: 'income' | 'expense' =
        chosen.isNegative
          ? 'expense'
          : isIncomeKeyword || (chosen.isCredit && !isPaymentKeyword)
          ? 'income'
          : 'expense';

      transactions.push({
        title: titlePart.slice(0, 180),
        amount: chosen.value,
        type,
        category: inferCategory(titlePart, availableCategories).slice(0, 45),
        date: effectiveDate,
        notes: '',
        isLoanPayment: isPaymentKeyword && type === 'expense'
      });
    }
  }

  return {
    detectedAccountName: meta.accountName,
    statementPeriod: meta.period,
    rawLines: lines,
    transactions
  };
}
