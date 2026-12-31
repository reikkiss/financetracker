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
  statementType: 'credit_card' | 'bank_account' | 'unknown';
  detectedCurrencies: string[];
  rawLines: string[];
  transactions: Array<{
    title: string;
    amount: number;
    type: 'income' | 'expense';
    category: string;
    date: string;
    notes: string;
    isLoanPayment: boolean;
    currency?: string;
  }>;
}

interface PositionedChunk {
  x: number;
  y: number;
  width: number;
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
  dopX: number | null;
  usdX: number | null;
  eurX: number | null;
  hasRunningBalanceTable: boolean;
  openingBalance: number | null;
  preferSecondDate: boolean;
}

export type DateOrder = 'DMY' | 'MDY';

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, ene: 1, enero: 1, janv: 1, janvier: 1, janeiro: 1, gen: 1, gennaio: 1,
  feb: 2, february: 2, febrero: 2, fev: 2, fevr: 2, fevrier: 2, fevereiro: 2, febb: 2, febbraio: 2,
  mar: 3, march: 3, marzo: 3, mars: 3, marco: 3, marz: 3,
  apr: 4, april: 4, abr: 4, abril: 4, avr: 4, avril: 4,
  may: 5, mayo: 5, mai: 5, maio: 5, mag: 5, maggio: 5,
  jun: 6, june: 6, junio: 6, juin: 6, junho: 6, giu: 6, giugno: 6,
  jul: 7, july: 7, julio: 7, juil: 7, juillet: 7, julho: 7, lug: 7, luglio: 7,
  aug: 8, august: 8, ago: 8, agosto: 8, aout: 8,
  sep: 9, sept: 9, september: 9, set: 9, septiembre: 9, setiembre: 9, setembro: 9, septembre: 9, sett: 9, settembre: 9,
  oct: 10, october: 10, octubre: 10, out: 10, outubro: 10, octobre: 10, ott: 10, ottobre: 10, okt: 10, oktober: 10,
  nov: 11, november: 11, noviembre: 11, novembro: 11, novembre: 11,
  dec: 12, december: 12, dic: 12, diciembre: 12, dez: 12, dezembro: 12, decembre: 12, dicembre: 12, dezember: 12
};

const MONTH_TEXT_PATTERN =
  '(?:ene(?:ro)?|jan(?:v(?:ier)?|uary|eiro)?|gen(?:naio)?|f[eé]b(?:r(?:uary|ero)?)?|f[eé]v(?:r(?:ier)?|ereiro)?|m[aä]r(?:ch|zo|s|z)?|mar[cç]o|abr(?:il)?|apr(?:il)?|avr(?:il)?|may(?:o)?|mai(?:o)?|mag(?:gio)?|jun(?:e|io|ho|in)?|giu(?:gno)?|jul(?:y|io|ho|il|illet)?|lug(?:lio)?|aug(?:ust)?|ago(?:sto)?|ao[uû]t|sep(?:t(?:ember|iembre|embre|embro)?)?|set(?:iembre|embro|tembre)?|oct(?:ober|ubre|obre)?|out(?:ubro)?|ott(?:obre)?|okt(?:ober)?|nov(?:ember|iembre|embro|embre)?|d[eé]c(?:ember|embre)?|dic(?:iembre|embre)?|dez(?:ember|embro)?)';

export const CURRENCY_TOKEN_SOURCE =
  '(?:RD\\$|US\\$|CA\\$|AU\\$|NZ\\$|HK\\$|S\\/|R\\$|DOP|USD|EUR|GBP|CAD|AUD|NZD|MXN|COP|BRL|ARS|CLP|PEN|CHF|JPY|CNY|SEK|NOK|DKK|PLN|INR|\\$|€|£|¥)';

export function normalizeCurrencyCode(raw: string): string {
  const u = (raw || '').toUpperCase().replace(/\s+/g, '');
  if (!u) return '';
  if (u.includes('RD$') || u === 'DOP') return 'DOP';
  if (u.includes('US$') || u === 'USD') return 'USD';
  if (u.includes('CA$') || u === 'CAD') return 'CAD';
  if (u.includes('AU$') || u === 'AUD') return 'AUD';
  if (u.includes('NZ$') || u === 'NZD') return 'NZD';
  if (u.includes('HK$') || u === 'HKD') return 'HKD';
  if (u.includes('R$') || u === 'BRL') return 'BRL';
  if (u.includes('S/') || u === 'PEN') return 'PEN';
  if (u.includes('€') || u === 'EUR') return 'EUR';
  if (u.includes('£') || u === 'GBP') return 'GBP';
  if (u.includes('¥') || u === 'JPY') return 'JPY';
  if (u === 'MXN' || u === 'COP' || u === 'ARS' || u === 'CLP' || u === 'CHF' || u === 'CNY' || u === 'SEK' || u === 'NOK' || u === 'DKK' || u === 'PLN' || u === 'INR') {
    return u;
  }
  return '';
}

function detectCurrencySectionHeader(line: string): string | null {
  const folded = stripAccents(line).toLowerCase().trim();
  if (folded.length > 90) return null;
  // Skip lines that look like full transactions (have dates + amounts)
  if (/\d{1,3}[.,]\d{2}\b/.test(folded) && /\d{1,2}[\/\-\.]\d{1,2}/.test(folded)) return null;

  const isSectionish =
    /(?:consumos?|movimientos?|transacciones?|detalle|resumen|cargos?|pagos?|operaciones?|currency|moneda|transactions?|activity|section|estado\s+de\s+cuenta|tarjeta|cuenta|account|card)\b/.test(
      folded
    ) ||
    /^(?:pesos(?:\s+dominicanos)?|dolares(?:\s+estadounidenses)?|euros?|libras?|rd\$|us\$|ca\$|dop|usd|eur|gbp|cad|mxn|cop|brl|ars|clp|pen)[\s:()\-]*$/.test(
      folded
    );

  if (!isSectionish) return null;

  const checks: Array<[string, boolean]> = [
    ['DOP', /\b(?:pesos(?:\s+dominicanos)?|dop)\b|rd\$/i.test(folded)],
    ['USD', /\b(?:dolares(?:\s+estadounidenses|\s+us|\s+usa)?|dollars?|usd)\b|us\$/i.test(folded)],
    ['EUR', /\b(?:euros?|eur)\b|€/i.test(folded)],
    ['GBP', /\b(?:libras?(?:\s+esterlinas)?|pounds?|gbp)\b|£/i.test(folded)],
    ['CAD', /\b(?:cad|canadian\s+dollars?)\b|ca\$/i.test(folded)],
    ['MXN', /\b(?:mxn|pesos?\s+mexicanos?)\b/i.test(folded)],
    ['COP', /\b(?:cop|pesos?\s+colombianos?)\b/i.test(folded)],
    ['BRL', /\b(?:brl|reais|reales)\b|r\$/i.test(folded)],
    ['ARS', /\b(?:ars|pesos?\s+argentinos?)\b/i.test(folded)],
    ['CLP', /\b(?:clp|pesos?\s+chilenos?)\b/i.test(folded)],
    ['PEN', /\b(?:pen|soles?)\b|\bs\//i.test(folded)]
  ];

  const matched = checks.filter(([, hit]) => hit);
  return matched.length === 1 ? matched[0][0] : null;
}

function detectStatementType(lines: string[]): 'credit_card' | 'bank_account' | 'unknown' {
  const sample = stripAccents(lines.slice(0, 80).join(' ')).toLowerCase();
  const ccScore =
    (/\btarjeta\s+de\s+credito\b|\bcredit\s+card\b|\bvisa\b|\bmastercard\b|\bamex\b|\bamerican\s+express\b/.test(sample) ? 2 : 0) +
    (/\blimite\s+de\s+credito\b|\bcredit\s+limit\b|\bpago\s+minimo\b|\bminimum\s+payment\b|\bfecha\s+de\s+corte\b|\bclosing\s+date\b|\bcredito\s+disponible\b|\bavailable\s+credit\b/.test(sample) ? 2 : 0);
  const bankScore =
    (/\bcuenta\s+de\s+ahorros?\b|\bcuenta\s+corriente\b|\bchecking\s+account\b|\bsavings\s+account\b|\bbank\s+statement\b|\bcuentas?\s+digital\b/.test(sample) ? 2 : 0) +
    (/\bdebito\b.*\bcredito\b.*\bbalance\b|\bretiros?\b.*\bdepositos?\b.*\bsaldo\b|\bwithdrawals?\b.*\bdeposits?\b/.test(sample) ? 2 : 0);

  if (ccScore > bankScore && ccScore >= 2) return 'credit_card';
  if (bankScore > ccScore && bankScore >= 2) return 'bank_account';
  return 'unknown';
}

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
  const dmyText = `\\d{1,2}(?:\\s+del?\\s+|[\\s\\-\\/\\.])${MONTH_TEXT_PATTERN}\\.?(?:(?:\\s+del?\\s+|\\s*,\\s*|[\\-\\/\\.])(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2}(?![\\d\\/\\-\\.,:]))|\\s+(?:19\\d{2}|20[0-3]\\d)(?![.,]\\d)|\\s+\\d{2}(?![\\d\\/\\-\\.,:]|\\s+(?:del?\\s+)?${MONTH_TEXT_PATTERN}\\b))?`;
  const mdyCompact = `${MONTH_TEXT_PATTERN}\\d{1,2}(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2})?(?![a-zA-Z0-9\\/\\-\\.,:])`;
  const mdyText = `${MONTH_TEXT_PATTERN}\\.?(?:\\s+|[\\-\\/\\.])\\d{1,2}(?:(?:\\s*,\\s*|[\\-\\/\\.])(?:(?:19\\d{2}|20[0-3]\\d)|\\d{2}(?![\\d\\/\\-\\.,:]))|\\s+(?:19\\d{2}|20[0-3]\\d)(?![.,]\\d)|\\s+\\d{2}(?![\\d\\/\\-\\.,:]|\\s+(?:del?\\s+)?${MONTH_TEXT_PATTERN}\\b))?`;
  const numFull = `\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.](?:19\\d{2}|20[0-3]\\d|\\d{2})(?![\\d\\/\\-\\.])`;
  const numShort = `\\d{1,2}[\\/\\-\\.]\\d{1,2}(?![\\d\\/\\-\\.,])`;
  return `(?:${iso}|${dmyCompact}|${dmyText}|${mdyCompact}|${mdyText}|${numFull}|${numShort})`;
}

const CORE_DATE_GROUP = buildCoreDateGroupSource();
const HEADER_FULL_DATE_RE = new RegExp(
  `\\b((?:\\d{4}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.]\\d{1,2})|(?:\\d{1,2}(?:\\s+del?\\s+|[\\s\\-\\/\\.])${MONTH_TEXT_PATTERN}\\.?(?:\\s+del?\\s+|[\\s\\-\\/\\.,]*)(?:19\\d{2}|20[0-3]\\d|\\d{2}))|(?:${MONTH_TEXT_PATTERN}\\.?[\\s\\-\\/\\.]+\\d{1,2}(?:\\s*,?\\s*|[\\-\\/\\.])(?:19\\d{2}|20[0-3]\\d|\\d{2}))|(?:\\d{1,2}[\\/\\-\\.]\\d{1,2}[\\/\\-\\.](?:19\\d{2}|20[0-3]\\d|\\d{2})))\\b`,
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
    /^(\d{1,2})(\s+del?\s+|[\s\-\/\.]*)([a-zà-ÿ]{3,12})\.?(?:(\s+del?\s+|[\s\-\/\.,]*)(\d{2,4}))?$/i
  );
  if (dmyText) {
    const d = Number(dmyText[1]);
    const mKey = stripAccents(dmyText[3]).toLowerCase().replace('.', '');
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
    /^([a-zà-ÿ]{3,12})\.?([\s\-\/\.]*)(\d{1,2})(?:([\s\-\/\.,]+)(\d{2,4}))?$/i
  );
  if (mdyText) {
    const mKey = stripAccents(mdyText[1]).toLowerCase().replace('.', '');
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
  return 'DMY';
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
        const mm = MONTH_MAP[stripAccents(mym[1]).toLowerCase()];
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
      if (monthYearText && MONTH_MAP[stripAccents(monthYearText[1]).toLowerCase()]) {
        month = MONTH_MAP[stripAccents(monthYearText[1]).toLowerCase()];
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

  const headerSample = stripAccents(`${fileName}\n${lines.slice(0, 25).join('\n')}`).toLowerCase();
  const lowerSample = stripAccents(fullSampleText).toLowerCase();
  let accountName = fileName.replace(/\.[^/.]+$/, '').trim();
  const knownBanks: Array<{ name: string; re: RegExp }> = [
    { name: 'Banco Popular', re: /\bbanco\s+popular\b|\bbpd\b|\bpopular\s+en\s+l[ií]nea\b|\bgrupo\s+popular\b/i },
    { name: 'Banco BHD', re: /\bbanco\s+bhd\b|\bbhd\s+le[oó]n\b|\bbhd\b/i },
    { name: 'QIK', re: /\bqik\b/i },
    { name: 'Banreservas', re: /\bbanreservas\b|\bbanco\s+de\s+reservas\b/i },
    { name: 'Scotiabank', re: /\bscotiabank\b/i },
    { name: 'Banco Santa Cruz', re: /\bsanta\s+cruz\b/i },
    { name: 'APAP', re: /\bapap\b|\basociaci[oó]n\s+popular\b/i },
    { name: 'Promerica', re: /\bpromerica\b/i },
    { name: 'Banco Lafise', re: /\blafise\b/i },
    { name: 'Banco Vimenca', re: /\bvimenca\b/i },
    { name: 'Banco BDI', re: /\bbdi\b/i },
    { name: 'Banco Caribe', re: /\bbanco\s+caribe\b/i },
    { name: 'Banco Ademi', re: /\bademi\b/i },
    { name: 'Bank of America', re: /\bbank\s+of\s+america\b|\bbofa\b/i },
    { name: 'American Express', re: /\bamerican\s+express\b|\bamex\b/i },
    { name: 'Capital One', re: /\bcapital\s+one\b/i },
    { name: 'Wells Fargo', re: /\bwells\s+fargo\b/i },
    { name: 'Chase', re: /\bchase\b|\bjpmorgan\b/i },
    { name: 'Citibank', re: /\bcitibank\b|\bciticard\b|\bciti\b/i },
    { name: 'Discover', re: /\bdiscover\b/i },
    { name: 'Revolut', re: /\brevolut\b/i },
    { name: 'Wise', re: /\bwise\b|\btransferwise\b/i },
    { name: 'N26', re: /\bn26\b/i },
    { name: 'Monzo', re: /\bmonzo\b/i },
    { name: 'Starling', re: /\bstarling\b/i },
    { name: 'HSBC', re: /\bhsbc\b/i },
    { name: 'Barclays', re: /\bbarclays\b/i },
    { name: 'Santander', re: /\bsantander\b/i },
    { name: 'BBVA', re: /\bbbva\b/i },
    { name: 'CaixaBank', re: /\bcaixabank\b/i },
    { name: 'ING', re: /\bing\s+bank\b|\bing\b/i },
    { name: 'Nubank', re: /\bnubank\b/i },
    { name: 'Bancolombia', re: /\bbancolombia\b/i },
    { name: 'Davivienda', re: /\bdavivienda\b/i },
    { name: 'Banorte', re: /\bbanorte\b/i },
    { name: 'Banamex', re: /\bbanamex\b/i },
    { name: 'Mercado Pago', re: /\bmercado\s+pago\b/i },
    { name: 'Itaú', re: /\bitau\b/i },
    { name: 'Bradesco', re: /\bbradesco\b/i },
    { name: 'TD Bank', re: /\btd\s+bank\b|\btd\s+canada\b/i },
    { name: 'RBC', re: /\brbc\b|\broyal\s+bank\b/i },
    { name: 'BMO', re: /\bbmo\b/i },
    { name: 'CIBC', re: /\bcibc\b/i },
    { name: 'Deutsche Bank', re: /\bdeutsche\s+bank\b/i },
    // Fallback for bare "Popular" only after all other specific bank names fail to match
    { name: 'Banco Popular', re: /\bpopular\s+bank\b|\btarjeta\s+popular\b/i }
  ];
  let matchedBank = false;
  for (const bank of knownBanks) {
    if (bank.re.test(headerSample)) {
      accountName = bank.name;
      matchedBank = true;
      break;
    }
  }
  if (!matchedBank) {
    for (const bank of knownBanks) {
      if (bank.re.test(lowerSample)) {
        accountName = bank.name;
        break;
      }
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
  let cleaned = raw
    .trim()
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/\s+(?=\d{3}(?:[\s.,]|$))/g, '')
    .replace(/[^0-9.,-]/g, '');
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
  const trimmed = raw.trim().replace(/[\u2212\u2013]/g, '-');
  const isNeg =
    trimmed.startsWith('-') ||
    trimmed.endsWith('-') ||
    /-\s*(?:CR|DB|DR)?$/i.test(trimmed) ||
    (trimmed.includes('(') && trimmed.includes(')'));
  return isNeg ? -val : val;
}

function inferCategory(title: string, availableCategories: string[]): string {
  const lower = stripAccents(title).toLowerCase();
  const findCat = (candidates: string[]) => {
    for (const c of candidates) {
      const match = availableCategories.find(ac => ac.toLowerCase() === c.toLowerCase());
      if (match) return match;
    }
    return candidates[0];
  };

  if (/imp\.?\s*ley|ley\s*288|dgii|itbis|impuesto|comision|bank fee|late fee|annual fee|overdraft|sobregiro|mora|seguro|membresia|anualidad|foreign\s+tx|tax/i.test(lower)) {
    return findCat(['Utilities', 'Bills', 'Fees', 'Other']);
  }
  if (/farmacia|carol|gasso|clinica|hospital|salud|doctor|medico|laboratorio|pharmacy|cvs|walgreens|dental|optica|health/i.test(lower)) {
    return findCat(['Health', 'Healthcare', 'Medical', 'Other']);
  }
  if (/pedidosya|uber\s*eats|doordash|rappi|glovo|deliveroo|didi\s*food|restaurante|restaurant|mcdonald|burger|pizza|domino|kfc|wendy|subway|starbucks|cafe|coffee|bistro|grill|sushi|taco|bar|bakery|heladeria/i.test(lower)) {
    return findCat(['Dining', 'Restaurants', 'Food']);
  }
  if (/uber|didi|indrive|taxi|cabify|lyft|gas\b|shell|texaco|total\s*(?:energies|gas|rd)|sunix|isla|peaje|rd\s*vial|metro|fuel|parking|estacionamiento|est\.?\s*de\s*servicio|combustible/i.test(lower)) {
    return findCat(['Transport', 'Transporte']);
  }
  if (/supermercado|sirena|la\s*sirena|jumbo|bravo|nacional|ole\b|hiper|pricesmart|costco|carrefour|mercadona|aldi|lidl|tottus|exito|grocery|walmart|market|colmado/i.test(lower)) {
    return findCat(['Groceries', 'Supermarket', 'Food']);
  }
  if (/netflix|spotify|apple\.com|itunes|disney|hbo|max\b|youtube|amazon\s*prime|claude|openai|chatgpt|google\s*(?:one|play|storage)|icloud|adobe|microsoft|playstation|xbox|steam|patreon|twitch|gym|gimnasio|smart\s*fit|body\s*shop/i.test(lower)) {
    return findCat(['Subscriptions', 'Entertainment']);
  }
  if (/claro|altice|viva|edesur|edenorte|edeeste|caasd|coraasan|electric|agua|internet|telecom|utility|utilities|luz|gas\s+natural/i.test(lower)) {
    return findCat(['Utilities', 'Bills']);
  }
  if (/amazon|temu|shein|ebay|zara|ikea|corripio|cuesta|decathlon|target|home\s*depot|store|tienda|mall|plaza|ferreteria|ochoa|americana/i.test(lower)) {
    return findCat(['Shopping']);
  }
  if (/cine|cinema|caribbean|concert|ticket|hotel|airbnb|booking|expedia|priceline|vuelo|airline|copa|jetblue|delta|american\s*air|iberia|air\s*france|latam/i.test(lower)) {
    return findCat(['Entertainment', 'Travel']);
  }
  if (/alquiler|rent|hipoteca|mortgage|mantenimiento|condominio/i.test(lower)) {
    return findCat(['Housing']);
  }
  if (/nomina|salary|payroll|sueldo|freelance|honorario|direct\s+deposit/i.test(lower)) {
    return findCat(['Salary', 'Freelance']);
  }
  return findCat(['Other']);
}

const SKIP_SUMMARY_PATTERNS = [
  /\bsaldo\s+(?:anterior|al\s+corte|final|total|actual|disponible|al\s+d[ií]a|promedio|inicial|nuevo|pendiente|en\s+(?:pesos|d[oó]lares|euros))\b/i,
  /\bbalance\s+(?:anterior|al\s+corte|final|total|actual|disponible|al\s+d[ií]a|promedio|inicial|nuevo|pendiente|en\s+(?:pesos|d[oó]lares|euros))\b/i,
  /\bsubtotal\b/i,
  /\btotal\s+a\s+pagar\b/i,
  /\bpago\s+m[ií]nimo\b/i,
  /\bpago\s+(?:de\s+)?contado\b/i,
  /\bl[ií]mite\s+de\s+cr[eé]dito\b/i,
  /\bcr[eé]dito\s+disponible\b/i,
  /\b(?:cupo|monto)\s+(?:disponible|vencido|m[ií]nimo|total|aprobado)\b/i,
  /\bvalor\s+vencido\b/i,
  /\bfecha\s+l[ií]mite\b/i,
  /\bfecha\s+de\s+corte\b/i,
  /\b(?:previous|new|ending|statement|available|current|opening|closing|running|ledger)\s+balance\b/i,
  /\bminimum\s+payment\b/i,
  /\bcredit\s+limit\b/i,
  /\bavailable\s+credit\b/i,
  /\bpayment\s+due\s+date\b/i,
  /\btasa\s+de\s+(?:inter[eé]s|cambio|financiamiento)\b/i,
  /\b(?:interest|exchange|fx)\s+rate\b/i,
  /\b(?:n[uú]mero|no\.?)\s+de\s+(?:cuenta|tarjeta|cliente|contrato)\b/i,
  /\b(?:account|card|customer|statement)\s+(?:number|no\.?|#)\b/i,
  /\btotal\s+(?:de\s+)?(?:cargos|consumos|pagos|cr[eé]ditos|d[eé]bitos|movimientos|transacciones|general|en\s+(?:pesos|d[oó]lares|euros)|purchases|payments|fees|interest|withdrawals|deposits|credits|debits)\b/i,
  /\btotal\s+del?\s+(?:mes|per[ií]odo|estado|resumen)\b/i,
  /\b(?:contin[uú]a|viene|pasa)\s+(?:en|de)\s+(?:la\s+)?(?:p[aá]gina|pr[oó]xima|siguiente)\b/i,
  /\btransporte\s+de\s+p[aá]gina\b/i,
  /^(?:fecha|fechas|date)\s+(?:de\s+)?(?:entrada|posteo|transac|descripci[oó]n|description|concepto|detalle)/i,
  /^(?:descripci[oó]n|description|concepto|detalle)\s+.*?(?:d[eé]bito|debit|cr[eé]dito|credit|monto|amount|importe)/i,
  /^(?:p[aá]gina|page|pag\.?)\s+\d+/i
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

    const chunks: Array<PositionedChunk & { height: number; rawStr: string }> = [];
    for (const item of textContent.items as any[]) {
      const rawStr = String(item?.str || '');
      const str = rawStr.trim();
      if (!str) continue;
      const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
      const scaleY = Math.hypot(Number(transform[2]) || 0, Number(transform[3]) || 0);
      chunks.push({
        x: Number(transform[4]) || 0,
        y: Number(transform[5]) || 0,
        width: Number(item?.width) || 0,
        height: Number(item?.height) || scaleY || 9,
        str,
        rawStr
      });
    }

    chunks.sort((a, b) => b.y - a.y || a.x - b.x);

    const groupedRows: Array<Array<PositionedChunk & { height: number; rawStr: string }>> = [];
    for (const chunk of chunks) {
      const lastRow = groupedRows[groupedRows.length - 1];
      const refHeight = lastRow ? Math.max(lastRow[0].height || 9, chunk.height || 9) : 9;
      const yTol = Math.max(3.5, Math.min(5.0, refHeight * 0.45));
      if (lastRow && Math.abs(lastRow[0].y - chunk.y) <= yTol) {
        lastRow.push(chunk);
      } else {
        groupedRows.push([chunk]);
      }
    }

    for (const row of groupedRows) {
      row.sort((a, b) => a.x - b.x);
      // Gap-aware joining: avoid inserting spaces inside kerned/split digits, dates, and currency symbols
      let rawText = '';
      for (let k = 0; k < row.length; k++) {
        const cur = row[k];
        if (k === 0) {
          rawText = cur.str;
          continue;
        }
        const prev = row[k - 1];
        const prevEnd = prev.x + (prev.width || 0);
        const gap = cur.x - prevEnd;
        const avgCharW =
          prev.width > 0 && prev.str.length > 0
            ? prev.width / prev.str.length
            : cur.width > 0 && cur.str.length > 0
            ? cur.width / cur.str.length
            : 4.5;
        const hasExplicitSpace = /\s$/.test(prev.rawStr) || /^\s/.test(cur.rawStr);
        const needsSpace =
          hasExplicitSpace ||
          (prev.width > 0 ? gap > Math.max(1.1, avgCharW * 0.28) : gap > 2);
        rawText += needsSpace ? ` ${cur.str}` : cur.str;
      }
      rawText = rawText.replace(/\s+/g, ' ').trim();
      const text = normalizePdfRowText(rawText);
      if (text) {
        allRows.push({
          text,
          chunks: row.map(({ x, y, width, str }) => ({ x, y, width, str }))
        });
      }
    }
  }

  return allRows;
}

function normalizePdfRowText(text: string): string {
  return text
    // Normalize Unicode minus signs to ASCII '-'
    .replace(/\u2212/g, '-')
    .replace(/(\u2013)\s*(?=(?:RD\$|US\$|CA\$|AU\$|NZ\$|HK\$|S\/|R\$|DOP|USD|EUR|GBP|CAD|AUD|MXN|COP|BRL|ARS|CLP|PEN|CHF|JPY|\$|€|£|¥)?\d)/gi, '-')
    .replace(/(RD|US|CA|AU|NZ|HK)\s+\$/gi, '$1$')
    // Rejoin space-separated thousands ONLY when followed by a decimal part (e.g. "1 234,56" -> "1234,56")
    .replace(/(^|\s)([+\-\(]?\d{1,3})\s+(\d{3})([.,]\d{2})\b/g, '$1$2$3$4')
    .replace(/(^|\s)([+\-\(]?\d{1,3})\s+(\d{3})\s+(\d{3})([.,]\d{2})\b/g, '$1$2$3$4$5')
    .replace(/(\d)\s*,\s*(\d{3})\b/g, '$1,$2')
    .replace(/(\d)\s+([.,]\d{2})(?=\s|$|[^\d])/g, '$1$2')
    .replace(/(^|\s)-\s+(\d)/g, '$1-$2')
    .replace(/(^|\s)-\s+((?:RD\$|US\$|CA\$|AU\$|NZ\$|HK\$|S\/|R\$|DOP|USD|EUR|GBP|CAD|AUD|MXN|COP|BRL|ARS|CLP|PEN|CHF|JPY|\$|€|£|¥)\s*\d)/gi, '$1-$2')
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
  let dopX: number | null = null;
  let usdX: number | null = null;
  let eurX: number | null = null;
  let hasRunningBalanceTable = false;
  let openingBalance: number | null = null;
  let preferSecondDate = false;

  for (const row of rows) {
    const upper = stripAccents(row.text).toUpperCase();

    // Detect when a table lists Posting/Entry date BEFORE actual Transaction/Purchase date
    const entryMatch = upper.match(/\b(?:ENTRADA|POST(?:ED|ING)?|REGISTRO|FECHA\s+VALOR|PROCESS(?:ED)?|VALUE\s+DATE)\b/);
    const transMatch = upper.match(/\b(?:TRANSAC(?:CION|\.)?|COMPRA|CONSUMO|TRANSACTION|PURCHASE)\b/);
    if (entryMatch && transMatch && entryMatch.index !== undefined && transMatch.index !== undefined) {
      if (entryMatch.index < transMatch.index) {
        preferSecondDate = true;
      }
    }

    if (
      openingBalance === null &&
      /(?:BALANCE|SALDO)\s+(?:ANTERIOR|INICIAL)|(?:PREVIOUS|OPENING|BEGINNING)\s+BALANCE/i.test(upper)
    ) {
      const amtMatch = row.text.match(/([+\-\(]?\d{1,3}(?:,\d{3})*\.\d{2}|[+\-\(]?\d{1,3}(?:\.\d{3})*,\d{2}|[+\-\(]?\d+[.,]\d{2})\)?/);
      if (amtMatch) {
        openingBalance = parseSignedAmount(amtMatch[0]);
      }
    }

    const looksLikeTableHeader =
      /(?:DEBITO|DEBIT|RETIROS?|WITHDRAWALS?|CARGOS?|CHARGES?|OUTFLOW|SALIDAS?)/.test(upper) &&
      /(?:CREDITO|CREDIT|DEPOSITOS?|DEPOSITS?|ABONOS?|PAYMENTS?|INFLOW|ENTRADAS?)/.test(upper) &&
      /(?:BALANCE|SALDO|DISPONIBLE)/.test(upper);

    if (
      looksLikeTableHeader ||
      (/(?:DETALLE|DESCRIPCION|DESCRIPTION|CONCEPTO|MONTO|AMOUNT|IMPORTE|FECHA|DATE)/.test(upper) &&
        /(?:BALANCE|SALDO)\b/.test(upper))
    ) {
      hasRunningBalanceTable = true;
      for (const ch of row.chunks) {
        const cUpper = stripAccents(ch.str).toUpperCase();
        const rightEdge = ch.x + (ch.width || 0) / 2;
        if (debitX === null && /^(?:DEBITO|DEBIT|RETIRO|WITHDRAWAL|CARGO|CHARGE|OUTFLOW|SALIDA)/.test(cUpper)) debitX = rightEdge;
        if (creditX === null && /^(?:CREDITO|CREDIT|DEPOSITO|DEPOSIT|ABONO|PAYMENT|INFLOW|ENTRADA)/.test(cUpper)) creditX = rightEdge;
        if (balanceX === null && /^(?:BALANCE|SALDO)/.test(cUpper)) balanceX = rightEdge;
      }
    }

    // Detect dual-currency column headers (e.g. Popular / BHD: "... MONTO RD$   MONTO US$")
    if (/(?:DESCRIPCION|DESCRIPTION|CONCEPTO|DETALLE|FECHA|DATE)/.test(upper)) {
      for (const ch of row.chunks) {
        const cUpper = ch.str.toUpperCase().replace(/\s+/g, '');
        const center = ch.x + (ch.width || 0) / 2;
        if (dopX === null && /(?:RD\$|DOP)/.test(cUpper)) dopX = center;
        if (usdX === null && /(?:US\$|USD)/.test(cUpper)) usdX = center;
        if (eurX === null && /(?:EUR|€)/.test(cUpper)) eurX = center;
      }
    }
  }

  return {
    debitX,
    creditX,
    balanceX,
    dopX,
    usdX,
    eurX,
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

  const statementType = detectStatementType(lines);
  const dateTokenRegex = new RegExp(`^(${CORE_DATE_GROUP})(?=\\s|$|[,;:|\\-–•)*_]|T\\d{2}:)`, 'i');
  const anywhereDateRegex = new RegExp(`(?:^|[\\s(\\[,;:|\\-–•])(${CORE_DATE_GROUP})(?=$|[\\s)\\],;:|\\-–•]|T\\d{2}:)`, 'gi');

  const amountTokenRegex = new RegExp(
    `[+\\-\\(]?(?:${CURRENCY_TOKEN_SOURCE}\\s*)?[+\\-\\(]?(?:\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d{1,3}(?:,\\d{3})*\\.\\d{2}|\\d+[.,]\\d{2})(?!\\d|[.,]\\d{2})\\)?(?:-(?!\\s*\\w))?(?:\\s*(?:${CURRENCY_TOKEN_SOURCE}|CR|DB|DR))?`,
    'gi'
  );

  const decimalAmountPattern = new RegExp(
    `([+\\-\\(]?\\s*${CURRENCY_TOKEN_SOURCE}\\s*)?([+\\-\\(]?(?:\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d{1,3}(?:,\\d{3})*\\.\\d{2}|\\d+[.,]\\d{2}))(?!\\d|[.,]\\d{2})\\)?(-(?!\\s*\\w)|\\s+-(?=$|\\s*(?:${CURRENCY_TOKEN_SOURCE}|CR|DB|DR)(?:\\s|$)))?(?:\\s*(${CURRENCY_TOKEN_SOURCE}))?(?:\\s*(CR|DB|DR))?`,
    'gi'
  );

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
  const standaloneDateTimeOnlyRe =
    /^(?:fecha|date|d[ií]a|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|lun\.?|mar\.?|mi[eé]\.?|jue\.?|vie\.?|s[aá]b\.?|dom\.?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon\.?|tue\.?|wed\.?|thu\.?|fri\.?|sat\.?|sun\.?|hoy|ayer|today|yesterday|de|del|el|at|a\s+las|,|\s|:|\-|–|•|\|)*$/i;
  const isStandaloneDateOrTimeLine = (text: string): boolean => {
    const df = matchDateAtStart(text);
    if (!df) return false;
    const leftover = df.afterSource
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b/gi, ' ')
      .trim();
    return standaloneDateTimeOnlyRe.test(leftover);
  };

  const mergedRows: PdfRowMeta[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cur = rows[i];
    if (
      !SKIP_SUMMARY_PATTERNS.some(p => p.test(cur.text)) &&
      matchDateAtStart(cur.text) &&
      !isStandaloneDateOrTimeLine(cur.text) &&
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
    sectionCur: string;
    isPaymentKeyword: boolean;
    wasAutoInferred: boolean;
  }> = [];
  const ccNegativeCandidateIndices: number[] = [];
  let ccPosCount = 0;
  let ccNegCount = 0;
  let runningBalance: number | null = layout.openingBalance;
  let activeSectionCurrency = '';
  const detectedCurrencySet = new Set<string>();

  const findChunkForAmount = (rowChunks: PositionedChunk[], targetFull: string): PositionedChunk | undefined => {
    const cleanTarget = targetFull.replace(/[^0-9.,]/g, '');
    if (cleanTarget.length < 3) return undefined;
    const exact = rowChunks.find(c => c.str.replace(/[^0-9.,]/g, '') === cleanTarget);
    if (exact) return exact;
    return rowChunks.find(c => {
      const cc = c.str.replace(/[^0-9.,]/g, '');
      return cc.length >= 3 && cc !== '0.00' && cc !== '0,00' && (cc.includes(cleanTarget) || cleanTarget.includes(cc));
    });
  };

  const findNearestColumnCurrency = (rowChunks: PositionedChunk[], targetFull: string): string => {
    const curCols = [
      layout.dopX !== null ? { code: 'DOP', x: layout.dopX } : null,
      layout.usdX !== null ? { code: 'USD', x: layout.usdX } : null,
      layout.eurX !== null ? { code: 'EUR', x: layout.eurX } : null
    ].filter(Boolean) as Array<{ code: string; x: number }>;
    if (curCols.length < 2) return '';
    const ch = findChunkForAmount(rowChunks, targetFull);
    if (!ch) return '';
    const center = ch.x + (ch.width || 0) / 2;
    curCols.sort((a, b) => Math.abs(a.x - center) - Math.abs(b.x - center));
    return Math.abs(curCols[0].x - center) <= 90 ? curCols[0].code : '';
  };

  for (let i = 0; i < mergedRows.length; i++) {
    const row = mergedRows[i];
    const rawLine = row.text;

    const sectionCur = detectCurrencySectionHeader(rawLine);
    if (sectionCur) {
      if (sectionCur !== activeSectionCurrency) {
        activeSectionCurrency = sectionCur;
        runningBalance = null;
      }
      continue;
    }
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

    // Find all formatted monetary amounts with 2 decimals in remainder (keeping 0.00 solely for title slicing)
    interface ParsedAmountToken {
      full: string;
      index: number;
      currencyHint: string;
      value: number;
      isCredit: boolean;
      isDebit: boolean;
      isNegative: boolean;
    }
    const allAmountMatches: ParsedAmountToken[] = [];

    decimalAmountPattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = decimalAmountPattern.exec(remainder)) !== null) {
      const full = m[0];
      const val = parseFormattedAmount(m[2]);
      if (!/[.,]\d{2}$/.test(m[2].replace(/[+\-\(\)]/g, ''))) continue;
      const leadCur = normalizeCurrencyCode(m[1] || '');
      const trailCur = normalizeCurrencyCode(m[4] || '');
      const currencyHint = leadCur || trailCur;
      const trailingMinus = Boolean(m[3]);
      const suffix = (m[5] || '').toUpperCase();
      const isNeg = trailingMinus || full.includes('-') || (full.includes('(') && full.includes(')'));
      const isCredit = suffix === 'CR' || full.trim().startsWith('+');
      const isDebit = suffix === 'DB' || suffix === 'DR';
      allAmountMatches.push({
        full,
        index: m.index,
        currencyHint,
        value: val,
        isCredit,
        isDebit,
        isNegative: isNeg
      });
    }

    const rawAmountMatches = allAmountMatches.filter(a => a.value > 0);
    if (rawAmountMatches.length === 0) continue;

    let chosen = rawAmountMatches[rawAmountMatches.length - 1];
    let inferredTypeFromBalance: 'income' | 'expense' | null = null;
    // Always slice BEFORE the very first amount token (including 0.00 placeholders!) so "0.00" never leaks into the merchant name
    let sliceTitleAtIndex = allAmountMatches[0].index;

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
      sliceTitleAtIndex = Math.min(allAmountMatches[0].index, txMatch.index);
      rowBalValue = balMatch.isNegative ? -balMatch.value : balMatch.value;

      if (runningBalance !== null) {
        if (Math.abs(runningBalance + txMatch.value - rowBalValue) <= 0.05) {
          inferredTypeFromBalance = 'income';
        } else if (Math.abs(runningBalance - txMatch.value - rowBalValue) <= 0.05) {
          inferredTypeFromBalance = 'expense';
        }
      }
      runningBalance = rowBalValue;

      // Fallback to geometric X-coordinate check (using right-aligned midpoint) if running balance math wasn't available
      if (!inferredTypeFromBalance && layout.debitX !== null && layout.creditX !== null) {
        const matchingChunk = findChunkForAmount(row.chunks, txMatch.full);
        if (matchingChunk) {
          const pos = matchingChunk.x + (matchingChunk.width || 0) / 2;
          const distCredit = Math.abs(pos - layout.creditX);
          const distDebit = Math.abs(pos - layout.debitX);
          inferredTypeFromBalance = distCredit < distDebit ? 'income' : 'expense';
        }
      }
    } else if (rawAmountMatches.length >= 2) {
      const withResolvedCur = rawAmountMatches.map(a => ({
        a,
        cur: a.currencyHint || findNearestColumnCurrency(row.chunks, a.full)
      }));
      const distinctCurrencies = new Set(withResolvedCur.map(x => x.cur).filter(Boolean));
      const prefUpper = preferredCurrency.toUpperCase();

      if (distinctCurrencies.size >= 2) {
        const matchedPref = withResolvedCur.find(x => x.cur === prefUpper);
        chosen = matchedPref ? matchedPref.a : rawAmountMatches[0];
      } else {
        const hinted = rawAmountMatches.find(a => Boolean(a.currencyHint));
        chosen = hinted || rawAmountMatches[0];
      }
    }

    const rowCurrency =
      chosen.currencyHint ||
      findNearestColumnCurrency(row.chunks, chosen.full) ||
      activeSectionCurrency ||
      '';
    if (rowCurrency) detectedCurrencySet.add(rowCurrency);

    let titlePart = sliceTitleAtIndex > 2 ? remainder.slice(0, sliceTitleAtIndex) : remainder.replace(amountTokenRegex, ' ');
    titlePart = stripLeadingRefTokens(titlePart)
      .replace(new RegExp(`(?:^|\\s)${CURRENCY_TOKEN_SOURCE}\\s*[.,]?00\\b`, 'gi'), ' ')
      .replace(new RegExp(`(?:^|\\s)${CURRENCY_TOKEN_SOURCE}(?=\\s|$)`, 'gi'), ' ')
      .replace(/\s+[0]+[.,]00\b/g, '')
      .replace(/\s+[.,]00\b/g, '');
    titlePart = stripDatesFromTitle(titlePart, {
      rowDate: parsedDate,
      fallbackYear: meta.year,
      fallbackMonth: meta.month,
      dateOrder: meta.dateOrder
    });

    if (!titlePart || titlePart.length < 2) continue;
    if (SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) continue;

    const lowerTitle = stripAccents(titlePart).toLowerCase();
    const isTaxOrFee = /\b(?:imp\.?\s*ley|ley\s*288|dgii|itbis|impuesto|comision|cargo\s+por|intereses?\s+(?:financiamiento|corrientes?|mora)|mora\b|seguro\b|membresia|anualidad|sobregiro|late\s+fee|annual\s+fee|finance\s+charge|interest\s+charge|foreign\s+tx|fee\b|tax\b)\b/i.test(lowerTitle);
    const isPaymentKeyword =
      !isTaxOrFee &&
      /\b(?:su\s+pago|pago\s+(?:recibido|a\s+(?:tu\s+)?tarjeta|tarjeta|tc|prestamo|minimo|en\s+linea|movil|ib|web|online|de\s+tarjeta|de\s+cuota|de\s+prestamo)|recibo\s+de\s+pago|abono\s+(?:a\s+)?(?:tarjeta|prestamo|cuota|capital)|payment\s+(?:received|thank\s+you)|thank\s+you\s*-\s*payment|pay\s+thank\s+you|online\s+payment|autopay|bill\s*pay|card\s+payment|loan\s+payment)\b/i.test(
        lowerTitle
      );
    const isIncomeKeyword =
      !isTaxOrFee &&
      !/\b(?:transf(?:erencia)?\s+env(?:iada)?|retiro|withdrawal|compra|purchase)\b/i.test(lowerTitle) &&
      /\b(?:cashback|devolucion|reembolso|refund|reverso|reversal|deposito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|credito(?:\s+a\s+favor)?|credit\s+adjustment|nota\s+de\s+credito|n\.?\s*c\.?|abono(?:\s+a\s+cuenta|\s+nomina|\s+intereses?)?|intereses?\s+(?:ganados?|acreditados?|a\s+favor)|nomina|salary|payroll|direct\s+deposit|ach\s+credit|lbtr\s+rec|ach\s+rec)\b/i.test(
        lowerTitle
      );

    if (statementType === 'credit_card' && !isPaymentKeyword && !isIncomeKeyword && !isTaxOrFee) {
      if (chosen.isNegative) ccNegCount++;
      else ccPosCount++;
    }

    let type: 'income' | 'expense' = 'expense';
    if (inferredTypeFromBalance) {
      type = inferredTypeFromBalance;
    } else if (isTaxOrFee || chosen.isDebit) {
      type = 'expense';
    } else if (chosen.isNegative) {
      if (statementType === 'credit_card' && isIncomeKeyword) {
        type = 'income';
      } else {
        type = 'expense';
      }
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
    if (statementType === 'credit_card' && !inferredTypeFromBalance && chosen.isNegative && !isTaxOrFee && !isPaymentKeyword && !isIncomeKeyword) {
      ccNegativeCandidateIndices.push(txIndex);
    }
    if (rowBalValue !== null) {
      runningBalanceMeta.push({
        txIndex,
        txValue: chosen.value,
        balValue: rowBalValue,
        sectionCur: rowCurrency || activeSectionCurrency || '',
        isPaymentKeyword,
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
      isLoanPayment,
      ...(rowCurrency ? { currency: rowCurrency } : {})
    });
  }

  // On positive-for-charges credit card statements (Chase, Popular, BHD, Amex),
  // unlabeled negative rows (e.g. "AMAZON.COM -25.00") are refunds/credits reducing debt.
  if (statementType === 'credit_card' && ccPosCount >= ccNegCount && ccNegativeCandidateIndices.length > 0) {
    for (const idx of ccNegativeCandidateIndices) {
      transactions[idx].type = 'income';
    }
  }

  // Descending (newest-first) running-balance pass: check if bal[k+1] +/- tx[k] == bal[k]
  // Isolated per currency section so mixed DOP/USD tables never cross-compare balances.
  if (runningBalanceMeta.length >= 2) {
    let ascHits = 0;
    let descHits = 0;
    for (let k = 1; k < runningBalanceMeta.length; k++) {
      const prev = runningBalanceMeta[k - 1];
      const curr = runningBalanceMeta[k];
      if (prev.sectionCur !== curr.sectionCur) continue;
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
        if (curr.sectionCur !== older.sectionCur) continue;
        if (Math.abs(older.balValue + curr.txValue - curr.balValue) <= 0.05) {
          transactions[curr.txIndex].type = 'income';
          transactions[curr.txIndex].isLoanPayment = false;
        } else if (Math.abs(older.balValue - curr.txValue - curr.balValue) <= 0.05) {
          transactions[curr.txIndex].type = 'expense';
          transactions[curr.txIndex].isLoanPayment = curr.isPaymentKeyword;
        }
      }
    }
  }

  // Pass 2 fallback: if strict start-of-line date matching found 0 transactions,
  // support statements with dates anywhere in the row (e.g. Desc | Date | Amount)
  // OR neobank statements (e.g. QIK, Revolut, Wise, N26) with standalone date-subheader lines grouping transactions below them.
  const p2TimeRe = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b/gi;
  const looksLikeCardStackedLayout = (() => {
    const weekdayOrDateOnlyRe =
      /^(?:fecha|date|d[ií]a|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|lun\.?|mar\.?|mi[eé]\.?|jue\.?|vie\.?|s[aá]b\.?|dom\.?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon\.?|tue\.?|wed\.?|thu\.?|fri\.?|sat\.?|sun\.?|hoy|ayer|today|yesterday|de|del|el|at|a\s+las|,|\s|:|\-|–|•|\|)*$/i;
    let pairs = 0;
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1].text;
      const cur = rows[i].text;
      anywhereDateRegex.lastIndex = 0;
      const curHasDate = anywhereDateRegex.test(cur);
      const curHasAmt = new RegExp(decimalAmountPattern.source, 'i').test(cur);
      const curStripped = cur.replace(anywhereDateRegex, ' ').replace(p2TimeRe, ' ').trim();
      const curIsTimestampedDate = curHasDate && !curHasAmt && p2TimeRe.test(cur) && weekdayOrDateOnlyRe.test(curStripped);
      p2TimeRe.lastIndex = 0;
      if (!curIsTimestampedDate) continue;
      anywhereDateRegex.lastIndex = 0;
      const prevHasDate = anywhereDateRegex.test(prev);
      const prevHasAmt = new RegExp(decimalAmountPattern.source, 'i').test(prev);
      if (prevHasAmt && !prevHasDate) pairs++;
    }
    return pairs >= 1;
  })();

  if (transactions.length === 0 && !looksLikeCardStackedLayout) {
    const weekdayOrDatePrefixRe =
      /^(?:fecha|date|d[ií]a|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|lun\.?|mar\.?|mi[eé]\.?|jue\.?|vie\.?|s[aá]b\.?|dom\.?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon\.?|tue\.?|wed\.?|thu\.?|fri\.?|sat\.?|sun\.?|hoy|ayer|today|yesterday|de|del|el|at|a\s+las|,|\s|:|\-|–|•|\|)*$/i;

    const pass2Rows: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const curText = rows[i].text;
      if (SKIP_SUMMARY_PATTERNS.some(p => p.test(curText))) continue;

      anywhereDateRegex.lastIndex = 0;
      const hasAnyDate = anywhereDateRegex.test(curText);
      const hasAnyAmt = new RegExp(decimalAmountPattern.source, 'i').test(curText);
      const textWithoutDates = curText.replace(anywhereDateRegex, ' ').replace(p2TimeRe, ' ').trim();
      const isPureDateSubheader = weekdayOrDatePrefixRe.test(textWithoutDates);

      if (hasAnyDate && !hasAnyAmt && !isPureDateSubheader) {
        let merged = curText;
        let j = i + 1;
        while (j < rows.length && j <= i + 2) {
          const nextText = rows[j].text;
          anywhereDateRegex.lastIndex = 0;
          if (
            anywhereDateRegex.test(nextText) ||
            SKIP_SUMMARY_PATTERNS.some(p => p.test(nextText)) ||
            detectCurrencySectionHeader(nextText)
          ) {
            break;
          }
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
    let pass2SectionCurrency = '';
    for (let i = 0; i < pass2Rows.length; i++) {
      const rawLine = pass2Rows[i];
      const secCur = detectCurrencySectionHeader(rawLine);
      if (secCur) {
        pass2SectionCurrency = secCur;
        continue;
      }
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

      const allAmounts: Array<{
        full: string;
        index: number;
        currencyHint: string;
        value: number;
        isNegative: boolean;
        isCredit: boolean;
        isDebit: boolean;
      }> = [];
      decimalAmountPattern.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = decimalAmountPattern.exec(lineWithoutDate)) !== null) {
        const full = am[0];
        const val = parseFormattedAmount(am[2]);
        if (!/[.,]\d{2}$/.test(am[2].replace(/[+\-\(\)]/g, ''))) continue;
        const leadCur = normalizeCurrencyCode(am[1] || '');
        const trailCur = normalizeCurrencyCode(am[4] || '');
        const trailingMinus = Boolean(am[3]);
        const suffix = (am[5] || '').toUpperCase();
        allAmounts.push({
          full,
          index: am.index,
          currencyHint: leadCur || trailCur,
          value: val,
          isNegative: trailingMinus || full.includes('-') || (full.includes('(') && full.includes(')')),
          isCredit: suffix === 'CR' || full.trim().startsWith('+'),
          isDebit: suffix === 'DB' || suffix === 'DR'
        });
      }

      const amounts = allAmounts.filter(a => a.value > 0);

      // Only treat as a standalone date subheader if there are no amounts and only weekday/date connector words remain
      if (parsedDate && amounts.length === 0 && weekdayOrDatePrefixRe.test(lineWithoutDate)) {
        activeGroupDate = parsedDate;
        continue;
      }

      const effectiveDate = parsedDate || activeGroupDate;
      if (!effectiveDate || amounts.length === 0) continue;

      let chosen = amounts[0];
      if (amounts.length >= 2) {
        const distinctCurrencies = new Set(amounts.map(a => a.currencyHint).filter(Boolean));
        const prefUpper = preferredCurrency.toUpperCase();

        if (layout.hasRunningBalanceTable) {
          chosen = amounts[amounts.length - 2];
        } else if (distinctCurrencies.size >= 2) {
          chosen = amounts.find(a => a.currencyHint === prefUpper) || amounts[0];
        } else {
          chosen = amounts.find(a => Boolean(a.currencyHint)) || amounts[0];
        }
      }

      const rowCurrency = chosen.currencyHint || pass2SectionCurrency || '';
      if (rowCurrency) detectedCurrencySet.add(rowCurrency);

      let titlePart =
        allAmounts[0].index > 3
          ? lineWithoutDate.slice(0, allAmounts[0].index)
          : lineWithoutDate.replace(amountTokenRegex, ' ');

      titlePart = stripLeadingRefTokens(titlePart)
        .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b\s*/i, '')
        .replace(new RegExp(`(?:^|\\s)${CURRENCY_TOKEN_SOURCE}\\s*[.,]?00\\b`, 'gi'), ' ')
        .replace(new RegExp(`(?:^|\\s)${CURRENCY_TOKEN_SOURCE}(?=\\s|$)`, 'gi'), ' ')
        .replace(/\s+[0]+[.,]00\b/g, '')
        .replace(/\s+[.,]00\b/g, '');
      titlePart = stripDatesFromTitle(titlePart, {
        rowDate: effectiveDate,
        fallbackYear: meta.year,
        fallbackMonth: meta.month,
        dateOrder: meta.dateOrder
      });

      if (!titlePart || titlePart.length < 2) continue;
      if (SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) continue;

      const lowerTitle = stripAccents(titlePart).toLowerCase();
      const isTaxOrFee = /\b(?:imp\.?\s*ley|ley\s*288|dgii|itbis|impuesto|comision|cargo\s+por|intereses?\s+(?:financiamiento|corrientes?|mora)|mora\b|seguro\b|membresia|anualidad|sobregiro|late\s+fee|annual\s+fee|finance\s+charge|interest\s+charge|foreign\s+tx|fee\b|tax\b)\b/i.test(lowerTitle);
      const isPaymentKeyword =
        !isTaxOrFee &&
        /\b(?:su\s+pago|pago\s+(?:recibido|a\s+(?:tu\s+)?tarjeta|tarjeta|tc|prestamo|minimo|en\s+linea|movil|ib|web|online|de\s+tarjeta|de\s+cuota|de\s+prestamo)|recibo\s+de\s+pago|abono\s+(?:a\s+)?(?:tarjeta|prestamo|cuota|capital)|payment\s+(?:received|thank\s+you)|thank\s+you\s*-\s*payment|pay\s+thank\s+you|online\s+payment|autopay|bill\s*pay|card\s+payment|loan\s+payment)\b/i.test(
          lowerTitle
        );
      const isIncomeKeyword =
        !isTaxOrFee &&
        !/\b(?:transf(?:erencia)?\s+env(?:iada)?|retiro|withdrawal|compra|purchase)\b/i.test(lowerTitle) &&
        /\b(?:cashback|devolucion|reembolso|refund|reverso|reversal|deposito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|credito(?:\s+a\s+favor)?|credit\s+adjustment|nota\s+de\s+credito|n\.?\s*c\.?|abono(?:\s+a\s+cuenta|\s+nomina|\s+intereses?)?|intereses?\s+(?:ganados?|acreditados?|a\s+favor)|nomina|salary|payroll|direct\s+deposit|ach\s+credit|lbtr\s+rec|ach\s+rec)\b/i.test(
          lowerTitle
        );

      const isNegativeCandidate =
        statementType === 'credit_card' &&
        chosen.isNegative &&
        !isTaxOrFee &&
        !isPaymentKeyword &&
        !isIncomeKeyword;

      const type: 'income' | 'expense' =
        isTaxOrFee || chosen.isDebit
          ? 'expense'
          : chosen.isNegative
          ? statementType === 'credit_card' && isIncomeKeyword
            ? 'income'
            : 'expense'
          : isIncomeKeyword || (chosen.isCredit && !isPaymentKeyword)
          ? 'income'
          : 'expense';

      transactions.push({
        title: titlePart.slice(0, 180),
        amount: chosen.value,
        type,
        category: inferCategory(titlePart, availableCategories).slice(0, 45),
        date: effectiveDate,
        notes: isNegativeCandidate ? '__cc_neg__' : '',
        isLoanPayment: isPaymentKeyword && type === 'expense',
        ...(rowCurrency ? { currency: rowCurrency } : {})
      });
    }
    if (statementType === 'credit_card') {
      const negIdxs: number[] = [];
      let p2Pos = 0;
      let p2Neg = 0;
      for (let tIdx = 0; tIdx < transactions.length; tIdx++) {
        if (transactions[tIdx].notes === '__cc_neg__') {
          transactions[tIdx].notes = '';
          negIdxs.push(tIdx);
          p2Neg++;
        } else if (!transactions[tIdx].isLoanPayment && transactions[tIdx].type === 'expense') {
          p2Pos++;
        }
      }
      if (p2Pos >= p2Neg && negIdxs.length > 0) {
        for (const tIdx of negIdxs) {
          transactions[tIdx].type = 'income';
        }
      }
    }
  }

  // Pass 3 fallback: card / stacked mobile statement layouts (common in QIK, Revolut, Wise, Apple Card, digital banks)
  // e.g.
  //   "SUPERMERCADO BRAVO   -RD$ 2,450.00"   (line N)
  //   "15 nov 2026 • 14:32"                   (line N+1)
  // or
  //   "SUPERMERCADO BRAVO"                    (line N)
  //   "15 nov 2026 • 14:32"                   (line N+1)
  //   "-RD$ 2,450.00"                         (line N+2)
  if (transactions.length === 0 && rows.length >= 2) {
    const timeTokenRe = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?\b/gi;
    const isLikelyTimestampedDateOnly = (line: string): string | null => {
      const noTime = line.replace(timeTokenRe, ' ');
      anywhereDateRegex.lastIndex = 0;
      const m = anywhereDateRegex.exec(noTime);
      if (!m) return null;
      const pd = parseFlexibleDateWithMeta(m[1], meta.year, meta.month, meta.dateOrder);
      if (!pd) return null;
      const leftover = noTime
        .replace(m[1], ' ')
        .replace(
          /\b(?:fecha|date|d[ií]a|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|lun|mar|mi[eé]|jue|vie|s[aá]b|dom|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|de|del|el|at|a\s+las)\b/gi,
          ' '
        )
        .replace(/[\s,.\-–•|/:*()]+/g, '');
      return leftover.length === 0 ? pd.iso : null;
    };

    const extractAmounts = (line: string, allowCurrencyInteger = false) => {
      const found: Array<{ full: string; index: number; currencyHint: string; value: number; isNegative: boolean; isCredit: boolean; isDebit: boolean }> = [];
      decimalAmountPattern.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = decimalAmountPattern.exec(line)) !== null) {
        const val = parseFormattedAmount(am[2]);
        if (val <= 0) continue;
        if (!/[.,]\d{2}$/.test(am[2].replace(/[+\-\(\)]/g, ''))) continue;
        const leadCur = normalizeCurrencyCode(am[1] || '');
        const trailCur = normalizeCurrencyCode(am[4] || '');
        const trailingMinus = Boolean(am[3]);
        const suffix = (am[5] || '').toUpperCase();
        found.push({
          full: am[0],
          index: am.index,
          currencyHint: leadCur || trailCur,
          value: val,
          isNegative: trailingMinus || am[0].includes('-') || (am[0].includes('(') && am[0].includes(')')),
          isCredit: suffix === 'CR' || am[0].trim().startsWith('+'),
          isDebit: suffix === 'DB' || suffix === 'DR'
        });
      }
      if (found.length === 0 && allowCurrencyInteger) {
        const intCurRe = new RegExp(
          `([+\\-\\(]?\\s*${CURRENCY_TOKEN_SOURCE}\\s*)([+\\-\\(]?\\d{1,3}(?:[.,\\s]\\d{3})*|\\d+)\\)?(?:\\s*(CR|DB|DR))?`,
          'gi'
        );
        let im: RegExpExecArray | null;
        while ((im = intCurRe.exec(line)) !== null) {
          const cur = normalizeCurrencyCode(im[1] || '');
          if (!cur) continue;
          const val = parseFormattedAmount(im[2]);
          if (val <= 0) continue;
          const suffix = (im[3] || '').toUpperCase();
          found.push({
            full: im[0],
            index: im.index,
            currencyHint: cur,
            value: val,
            isNegative: im[0].includes('-') || (im[0].includes('(') && im[0].includes(')')),
            isCredit: suffix === 'CR' || im[0].trim().startsWith('+'),
            isDebit: suffix === 'DB' || suffix === 'DR'
          });
        }
      }
      return found;
    };

    let p3SectionCur = '';
    for (let i = 0; i < rows.length; i++) {
      const line = rows[i].text;
      const secCur = detectCurrencySectionHeader(line);
      if (secCur) {
        p3SectionCur = secCur;
        continue;
      }
      if (SKIP_SUMMARY_PATTERNS.some(p => p.test(line))) continue;

      const curAmts = extractAmounts(line, false);
      const next1 = rows[i + 1]?.text || '';
      const next2 = rows[i + 2]?.text || '';
      const next1Date = next1 ? isLikelyTimestampedDateOnly(next1) : null;
      const next2Date = next2 ? isLikelyTimestampedDateOnly(next2) : null;

      // Pattern A: "Merchant   -RD$ 2,450.00" followed by "15 nov 2026 • 14:32"
      if (curAmts.length > 0 && next1Date) {
        const chosen = curAmts.find(a => Boolean(a.currencyHint)) || curAmts[0];
        let titlePart =
          curAmts[0].index > 2
            ? line.slice(0, curAmts[0].index)
            : line.replace(chosen.full, ' ');
        titlePart = stripDatesFromTitle(
          stripLeadingRefTokens(titlePart).replace(new RegExp(`(?:^|\\s)${CURRENCY_TOKEN_SOURCE}(?=\\s|$)`, 'gi'), ' '),
          { rowDate: next1Date, fallbackYear: meta.year, fallbackMonth: meta.month, dateOrder: meta.dateOrder }
        );
        if (titlePart && titlePart.length >= 2 && !SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) {
          const rowCurrency = chosen.currencyHint || p3SectionCur || '';
          if (rowCurrency) detectedCurrencySet.add(rowCurrency);
          const lowerTitle = stripAccents(titlePart).toLowerCase();
          const isTaxOrFee = /\b(?:imp\.?\s*ley|ley\s*288|dgii|itbis|impuesto|comision|cargo\s+por|intereses?\s+(?:financiamiento|corrientes?|mora)|mora\b|seguro\b|membresia|anualidad|sobregiro|late\s+fee|annual\s+fee|finance\s+charge|interest\s+charge|foreign\s+tx|fee\b|tax\b)\b/i.test(lowerTitle);
          const isPaymentKeyword =
            !isTaxOrFee &&
            /\b(?:su\s+pago|pago\s+(?:recibido|a\s+(?:tu\s+)?tarjeta|tarjeta|tc|prestamo|minimo|en\s+linea|movil|ib|web|online|de\s+tarjeta|de\s+cuota|de\s+prestamo)|recibo\s+de\s+pago|abono\s+(?:a\s+)?(?:tarjeta|prestamo|cuota|capital)|payment\s+(?:received|thank\s+you)|thank\s+you\s*-\s*payment|pay\s+thank\s+you|online\s+payment|autopay|bill\s*pay|card\s+payment|loan\s+payment)\b/i.test(lowerTitle);
          const isIncomeKeyword =
            !isTaxOrFee &&
            !/\b(?:transf(?:erencia)?\s+env(?:iada)?|retiro|withdrawal|compra|purchase)\b/i.test(lowerTitle) &&
            /\b(?:cashback|devolucion|reembolso|refund|reverso|reversal|deposito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|credito(?:\s+a\s+favor)?|credit\s+adjustment|nota\s+de\s+credito|n\.?\s*c\.?|abono(?:\s+a\s+cuenta|\s+nomina|\s+intereses?)?|intereses?\s+(?:ganados?|acreditados?|a\s+favor)|nomina|salary|payroll|direct\s+deposit|ach\s+credit|lbtr\s+rec|ach\s+rec)\b/i.test(lowerTitle);
          const type: 'income' | 'expense' =
            isTaxOrFee || chosen.isDebit || chosen.isNegative
              ? 'expense'
              : isIncomeKeyword || (chosen.isCredit && !isPaymentKeyword)
              ? 'income'
              : 'expense';
          transactions.push({
            title: titlePart.slice(0, 180),
            amount: chosen.value,
            type,
            category: inferCategory(titlePart, availableCategories).slice(0, 45),
            date: next1Date,
            notes: '',
            isLoanPayment: isPaymentKeyword && type === 'expense',
            ...(rowCurrency ? { currency: rowCurrency } : {})
          });
          i += 1;
          continue;
        }
      }

      // Pattern B: "Merchant" (line N), "15 nov 2026 • 14:32" (line N+1), "-RD$ 2,450.00" (line N+2)
      if (curAmts.length === 0 && next1Date && next2) {
        const next2Amts = extractAmounts(next2, true);
        if (next2Amts.length > 0 && next2.replace(next2Amts[0].full, '').replace(/[\s,.\-–•|CRDB]+/gi, '').length <= 3) {
          const chosen = next2Amts[0];
          const titlePart = stripDatesFromTitle(stripLeadingRefTokens(line), {
            rowDate: next1Date,
            fallbackYear: meta.year,
            fallbackMonth: meta.month,
            dateOrder: meta.dateOrder
          });
          if (titlePart && titlePart.length >= 2 && !SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) {
            const rowCurrency = chosen.currencyHint || p3SectionCur || '';
            if (rowCurrency) detectedCurrencySet.add(rowCurrency);
            const lowerTitle = stripAccents(titlePart).toLowerCase();
            const isTaxOrFee = /\b(?:imp\.?\s*ley|ley\s*288|dgii|itbis|impuesto|comision|cargo\s+por|intereses?\s+(?:financiamiento|corrientes?|mora)|mora\b|seguro\b|membresia|anualidad|sobregiro|late\s+fee|annual\s+fee|finance\s+charge|interest\s+charge|foreign\s+tx|fee\b|tax\b)\b/i.test(lowerTitle);
            const isPaymentKeyword =
              !isTaxOrFee &&
              /\b(?:su\s+pago|pago\s+(?:recibido|a\s+(?:tu\s+)?tarjeta|tarjeta|tc|prestamo|minimo|en\s+linea|movil|ib|web|online|de\s+tarjeta|de\s+cuota|de\s+prestamo)|recibo\s+de\s+pago|abono\s+(?:a\s+)?(?:tarjeta|prestamo|cuota|capital)|payment\s+(?:received|thank\s+you)|thank\s+you\s*-\s*payment|pay\s+thank\s+you|online\s+payment|autopay|bill\s*pay|card\s+payment|loan\s+payment)\b/i.test(lowerTitle);
            const isIncomeKeyword =
              !isTaxOrFee &&
              !/\b(?:transf(?:erencia)?\s+env(?:iada)?|retiro|withdrawal|compra|purchase)\b/i.test(lowerTitle) &&
              /\b(?:cashback|devolucion|reembolso|refund|reverso|reversal|deposito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|credito(?:\s+a\s+favor)?|credit\s+adjustment|nota\s+de\s+credito|n\.?\s*c\.?|abono(?:\s+a\s+cuenta|\s+nomina|\s+intereses?)?|intereses?\s+(?:ganados?|acreditados?|a\s+favor)|nomina|salary|payroll|direct\s+deposit|ach\s+credit|lbtr\s+rec|ach\s+rec)\b/i.test(lowerTitle);
            const type: 'income' | 'expense' =
              isTaxOrFee || chosen.isDebit || chosen.isNegative
                ? 'expense'
                : isIncomeKeyword || (chosen.isCredit && !isPaymentKeyword)
                ? 'income'
                : 'expense';
            transactions.push({
              title: titlePart.slice(0, 180),
              amount: chosen.value,
              type,
              category: inferCategory(titlePart, availableCategories).slice(0, 45),
              date: next1Date,
              notes: '',
              isLoanPayment: isPaymentKeyword && type === 'expense',
              ...(rowCurrency ? { currency: rowCurrency } : {})
            });
            i += 2;
            continue;
          }
        }
      }

      // Pattern C: "Merchant" (line N) followed by "RD$ 2,450.00" (line N+1) and "15 nov 2026" (line N+2)
      if (curAmts.length === 0 && !next1Date && next1 && next2Date) {
        const next1Amts = extractAmounts(next1, true);
        if (next1Amts.length > 0 && next1.replace(next1Amts[0].full, '').replace(/[\s,.\-–•|CRDB]+/gi, '').length <= 3) {
          const chosen = next1Amts[0];
          const titlePart = stripDatesFromTitle(stripLeadingRefTokens(line), {
            rowDate: next2Date,
            fallbackYear: meta.year,
            fallbackMonth: meta.month,
            dateOrder: meta.dateOrder
          });
          if (titlePart && titlePart.length >= 2 && !SKIP_SUMMARY_PATTERNS.some(p => p.test(titlePart))) {
            const rowCurrency = chosen.currencyHint || p3SectionCur || '';
            if (rowCurrency) detectedCurrencySet.add(rowCurrency);
            const lowerTitle = stripAccents(titlePart).toLowerCase();
            const isTaxOrFee = /\b(?:imp\.?\s*ley|ley\s*288|dgii|itbis|impuesto|comision|cargo\s+por|intereses?\s+(?:financiamiento|corrientes?|mora)|mora\b|seguro\b|membresia|anualidad|sobregiro|late\s+fee|annual\s+fee|finance\s+charge|interest\s+charge|foreign\s+tx|fee\b|tax\b)\b/i.test(lowerTitle);
            const isPaymentKeyword =
              !isTaxOrFee &&
              /\b(?:su\s+pago|pago\s+(?:recibido|a\s+(?:tu\s+)?tarjeta|tarjeta|tc|prestamo|minimo|en\s+linea|movil|ib|web|online|de\s+tarjeta|de\s+cuota|de\s+prestamo)|recibo\s+de\s+pago|abono\s+(?:a\s+)?(?:tarjeta|prestamo|cuota|capital)|payment\s+(?:received|thank\s+you)|thank\s+you\s*-\s*payment|pay\s+thank\s+you|online\s+payment|autopay|bill\s*pay|card\s+payment|loan\s+payment)\b/i.test(lowerTitle);
            const isIncomeKeyword =
              !isTaxOrFee &&
              !/\b(?:transf(?:erencia)?\s+env(?:iada)?|retiro|withdrawal|compra|purchase)\b/i.test(lowerTitle) &&
              /\b(?:cashback|devolucion|reembolso|refund|reverso|reversal|deposito|deposit|transf(?:erencia)?\s+rec(?:ibida)?|credito(?:\s+a\s+favor)?|credit\s+adjustment|nota\s+de\s+credito|n\.?\s*c\.?|abono(?:\s+a\s+cuenta|\s+nomina|\s+intereses?)?|intereses?\s+(?:ganados?|acreditados?|a\s+favor)|nomina|salary|payroll|direct\s+deposit|ach\s+credit|lbtr\s+rec|ach\s+rec)\b/i.test(lowerTitle);
            const type: 'income' | 'expense' =
              isTaxOrFee || chosen.isDebit || chosen.isNegative
                ? 'expense'
                : isIncomeKeyword || (chosen.isCredit && !isPaymentKeyword)
                ? 'income'
                : 'expense';
            transactions.push({
              title: titlePart.slice(0, 180),
              amount: chosen.value,
              type,
              category: inferCategory(titlePart, availableCategories).slice(0, 45),
              date: next2Date,
              notes: '',
              isLoanPayment: isPaymentKeyword && type === 'expense',
              ...(rowCurrency ? { currency: rowCurrency } : {})
            });
            i += 2;
            continue;
          }
        }
      }
    }
  }

  return {
    detectedAccountName: meta.accountName,
    statementPeriod: meta.period,
    statementType,
    detectedCurrencies: Array.from(detectedCurrencySet),
    rawLines: lines,
    transactions
  };
}
