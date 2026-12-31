import React, { useState, useRef, useMemo } from 'react';
import {
  X,
  Upload,
  FileText,
  Loader2,
  CheckSquare,
  Square,
  Trash2,
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Lock,
  Eye,
  EyeOff
} from 'lucide-react';
import { Budget } from './BudgetsPage';
import {
  parseDayOfMonth,
  getActiveCreditCardCycleKey,
  getCreditCardCycleForMonth,
  getRecentCreditCardCycles,
  getTransactionCreditCardCycleKey,
  isCreditCardRefundOrCashbackTx,
  isCreditCardBillPaymentLabel,
  formatShortIsoDate,
  getTodayIsoLocal,
  shiftMonthKey
} from '../utils/financeMath';
import {
  CURRENCY_TOKEN_SOURCE,
  DateOrder,
  detectDateOrder,
  normalizeCurrencyCode,
  parseFlexibleDate,
  stripDatesFromTitle
} from '../utils/pdfStatementParser';
import { useTranslation } from '../i18n/LanguageContext';
import { getLocale } from '../i18n/translations';

export interface ExistingTransactionSummary {
  id?: string;
  title: string;
  amount: number;
  date: string;
  type?: 'income' | 'expense';
  category?: string;
  notes?: string;
  budgetId?: string;
  transferToBudgetId?: string;
  isTransfer?: boolean;
  isLoanPayment?: boolean;
}

export interface ImportedTransactionDraft {
  tempId: string;
  selected: boolean;
  isDuplicate?: boolean;
  isMatchedTransfer?: boolean;
  title: string;
  amount: number;
  type: 'income' | 'expense';
  category: string;
  date: string;
  notes?: string;
  budgetId?: string;
  isLoanPayment?: boolean;
  isTransfer?: boolean;
  transferToBudgetId?: string;
  statementCycle?: string;
  currency?: string;
}

function inferMajorityCycleKey(rows: { date: string }[], cutoffDay: number): string {
  if (!rows || rows.length === 0) {
    return getActiveCreditCardCycleKey(cutoffDay);
  }
  const counts = new Map<string, number>();
  rows.forEach(r => {
    const key = getTransactionCreditCardCycleKey(r.date, cutoffDay);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  let bestKey = getActiveCreditCardCycleKey(cutoffDay);
  let bestCount = -1;
  counts.forEach((cnt, key) => {
    if (cnt > bestCount) {
      bestCount = cnt;
      bestKey = key;
    }
  });
  return bestKey;
}

function getAccountTypeLabel(
  accountType: Budget['accountType'] | undefined,
  t: ReturnType<typeof useTranslation>['t']
): string {
  if (accountType === 'credit_card') return `(${t('bud_badge_credit')})`;
  if (accountType === 'loan') return `(${t('bud_badge_loan')})`;
  if (accountType === 'bank_account') return `(${t('bud_badge_bank')})`;
  if (accountType === 'debit_account') return `(${t('bud_badge_debit')})`;
  return `(${t('bud_badge_standard')})`;
}

function makeTxDedupKey(title: string, amount: number, date: string, type?: string): string {
  const normTitle = (title || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const normAmount = Math.abs(Number(amount) || 0).toFixed(2);
  const normDate = (date || '').trim().slice(0, 10);
  const normType = type === 'income' ? 'income' : 'expense';
  return `${normTitle}|${normAmount}|${normDate}|${normType}`;
}

function isTxInSameAccount(
  et: ExistingTransactionSummary,
  accountId: string,
  targetAccount?: { name?: string; category?: string }
): boolean {
  if (!accountId) return true;
  if (et.budgetId || et.transferToBudgetId) {
    return et.budgetId === accountId || et.transferToBudgetId === accountId;
  }
  if (!targetAccount) return true;
  const txCat = (et.category || '').trim().toLowerCase();
  if (!txCat) return false;
  const accName = (targetAccount.name || '').trim().toLowerCase();
  const accCat = (targetAccount.category || '').trim().toLowerCase();
  return (accName !== '' && txCat === accName) || (accCat !== '' && txCat === accCat);
}

function daysBetweenIso(d1: string, d2: string): number {
  const t1 = Date.parse((d1 || '').slice(0, 10));
  const t2 = Date.parse((d2 || '').slice(0, 10));
  if (isNaN(t1) || isNaN(t2)) return 999;
  return Math.abs(t1 - t2) / (1000 * 60 * 60 * 24);
}

const TRANSFER_OR_PAYMENT_RE =
  /\b(?:pago|abono|transf(?:erencia)?|traspaso|ach|lbtr|wire|payment|dep[oó]sito|deposit|cr[eé]dito|credit|cuota)\b/i;

function consumeMatchingTransferInDb(
  existingTransactions: ExistingTransactionSummary[],
  accountId: string,
  draft: { title: string; amount: number; date: string; type: 'income' | 'expense'; isLoanPayment?: boolean; isTransfer?: boolean },
  usedIds: Set<string>
): boolean {
  if (!accountId || draft.amount <= 0) return false;

  const looksLikeTransferOrPayment =
    Boolean(draft.isLoanPayment) ||
    Boolean(draft.isTransfer) ||
    TRANSFER_OR_PAYMENT_RE.test(draft.title || '');

  const match = existingTransactions.find((et, idx) => {
    const key = et.id || `__idx_${idx}`;
    if (usedIds.has(key)) return false;

    const closeAmt =
      Math.abs(Math.abs(Number(et.amount) || 0) - draft.amount) <= Math.max(0.05, draft.amount * 0.005);
    if (!closeAmt || daysBetweenIso(et.date, draft.date) > 3) return false;

    if (Boolean(et.isTransfer)) {
      if (et.transferToBudgetId === accountId) {
        return draft.type === 'income' || looksLikeTransferOrPayment;
      }
      if (et.budgetId === accountId) {
        return draft.type === 'expense' || looksLikeTransferOrPayment;
      }
      return false;
    }
    if (Boolean(et.isLoanPayment) && et.budgetId === accountId) {
      return (et.type ? draft.type === et.type : true) && (Boolean(draft.isLoanPayment) || looksLikeTransferOrPayment);
    }
    return false;
  });

  if (!match) return false;
  const matchIdx = existingTransactions.indexOf(match);
  usedIds.add(match.id || `__idx_${matchIdx}`);
  return true;
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function normalizeDateToIso(
  raw: string,
  fallbackYear: number,
  fallbackMonth: number,
  dateOrder: DateOrder = 'DMY'
): string {
  const s = (raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsedFlex = parseFlexibleDate(s, fallbackYear, fallbackMonth, dateOrder);
  if (parsedFlex) return parsedFlex;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return getTodayIsoLocal();
}

function detectInlineCurrency(raw: string): string {
  const re = new RegExp(CURRENCY_TOKEN_SOURCE, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw || '')) !== null) {
    const code = normalizeCurrencyCode(m[0]);
    if (code) return code;
  }
  return '';
}

function parseCsvTransactionsLocally(
  text: string,
  fallbackCategories: string[],
  defaultTitle = 'Transaction'
): { transactions: any[]; detectedCurrencies: string[] } {
  const cleanText = (text || '').replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return { transactions: [], detectedCurrencies: [] };

  const normFold = (s: string) =>
    (s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  // Detect delimiter using the first 15 non-empty lines (skipping metadata preamble lines)
  const sampleLines = lines.slice(0, 15);
  const scoreDelim = (d: string) => {
    const counts = sampleLines.map(l => parseCsvLine(l, d).length).filter(c => c >= 3);
    if (counts.length === 0) return 0;
    return counts.reduce((sum, c) => sum + c, 0);
  };
  const tabScore = scoreDelim('\t');
  const semiScore = scoreDelim(';');
  const commaScore = scoreDelim(',');
  const delimiter =
    tabScore > semiScore && tabScore > commaScore
      ? '\t'
      : semiScore > commaScore
      ? ';'
      : ',';

  // Scan the first 15 lines for the real header row (handles bank export preambles like BHD/Popular/Chase/Revolut)
  const dateKeys = ['date', 'fecha', 'posted', 'posting', 'booking', 'operacion', 'data'];
  const descKeys = ['desc', 'merchant', 'comercio', 'title', 'titulo', 'name', 'nombre', 'memo', 'concept', 'concepto', 'detail', 'detalle', 'movimiento', 'narration', 'payee', 'beneficiario', 'referencia'];
  const amtKeys = ['amount', 'monto', 'valor', 'total', 'importe', 'sum', 'value'];
  const debitKeys = ['debit', 'debito', 'cargo', 'withdrawal', 'outflow', 'retiro', 'salida', 'paid out', 'money out', 'egreso'];
  const creditKeys = ['credit', 'credito', 'abono', 'deposit', 'deposito', 'inflow', 'entrada', 'paid in', 'money in', 'ingreso'];

  const matchesColKey = (cell: string, keys: string[], kind?: 'date' | 'desc' | 'amt') => {
    const t = cell.trim();
    if (!t) return false;
    if (kind === 'amt' && /\b(?:date|fecha)\b/.test(t)) return false;
    if (kind === 'date' && /\b(?:desc|merchant|comercio|concept|detail|detalle|type|tipo|amount|monto|id|ref)\b/.test(t)) return false;
    return keys.some(k => (k === 'value' ? t === 'value' || t === 'value (usd)' || /^value\b/.test(t) && !/\bdate\b/.test(t) : t.includes(k)));
  };

  const hasAny = (cells: string[], keys: string[], kind?: 'date' | 'desc' | 'amt') =>
    cells.some(c => matchesColKey(c, keys, kind));

  let headerLineIdx = 0;
  let bestHeaderScore = -1;
  for (let i = 0; i < Math.min(15, lines.length - 1); i++) {
    const cols = parseCsvLine(lines[i], delimiter).map(h => normFold(h));
    if (cols.length < 2) continue;
    let score = 0;
    if (hasAny(cols, dateKeys, 'date')) score += 3;
    if (hasAny(cols, descKeys, 'desc')) score += 3;
    if (hasAny(cols, amtKeys, 'amt') || hasAny(cols, debitKeys) || hasAny(cols, creditKeys)) score += 3;
    if (cols.some(c => c.includes('balance') || c.includes('saldo'))) score += 1;
    if (cols.some(c => c.includes('currency') || c.includes('moneda') || c.includes('divisa'))) score += 1;
    // Penalize rows that look like transaction data (contain a date value or currency amount)
    const looksLikeData = cols.some(c => /^\d{4}-\d{2}-\d{2}$/.test(c) || /^\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}$/.test(c) || /\d+[.,]\d{2}/.test(c));
    if (looksLikeData) score -= 4;
    if (score > bestHeaderScore) {
      bestHeaderScore = score;
      headerLineIdx = i;
    }
  }

  const headers = parseCsvLine(lines[headerLineIdx], delimiter).map(h => normFold(h));
  const findCol = (patterns: string[], kind?: 'date' | 'desc' | 'amt') =>
    headers.findIndex(h => matchesColKey(h, patterns, kind));
  const dateIdx = findCol(dateKeys, 'date');
  const titleIdx = findCol(descKeys, 'desc');
  const amountIdx = findCol(amtKeys, 'amt');
  const debitIdx = findCol(debitKeys);
  const creditIdx = findCol(creditKeys);
  const balanceIdx = findCol(['balance', 'saldo']);
  const catIdx = findCol(['cat', 'categoria', 'category']);
  const typeIdx = findCol(['type', 'tipo', 'naturaleza', 'cr/dr', 'dr/cr']);
  const currencyIdx = findCol(['currency', 'moneda', 'divisa', 'ccy', 'curr']);

  const parsedRows = lines
    .slice(headerLineIdx + 1)
    .map(line => parseCsvLine(line, delimiter))
    .filter(cols => cols.length >= 2);
  const now = new Date();
  const fallbackYear = now.getFullYear();
  const fallbackMonth = now.getMonth() + 1;
  const dateSamples = parsedRows.map(cols => (dateIdx >= 0 ? cols[dateIdx] : cols[0]) || '').filter(Boolean);
  const preambleText = lines.slice(0, headerLineIdx + 1).join(' ');
  const csvDateOrder = detectDateOrder(dateSamples, preambleText, undefined);

  const isDateLikeCell = (val: string) =>
    Boolean(parseFlexibleDate((val || '').trim(), fallbackYear, fallbackMonth, csvDateOrder));

  const parseAmountCell = (val: string): { value: number; isNegative: boolean; isCredit: boolean; isDebit: boolean; hasPlus: boolean; currencyHint: string } => {
    const raw = (val || '')
      .replace(/[\u2212\u2013\u2014]/g, '-')
      .replace(/[\u00A0\u202F]/g, ' ')
      .trim();
    if (!raw) {
      return { value: 0, isNegative: false, isCredit: false, isDebit: false, hasPlus: false, currencyHint: '' };
    }
    const currencyHint = detectInlineCurrency(raw);
    const hasParensNeg = /^\(.*\)$/.test(raw) || /\([\d.,\s]+\)/.test(raw);
    const hasTrailingMinus = new RegExp(`\\d\\s*-(?:\\s*(?:${CURRENCY_TOKEN_SOURCE}|CR|DB|DR))?\\s*$`, 'i').test(raw);
    const hasLeadingMinus = /^\s*-|-\s*\d/.test(raw);
    const isNegative = hasParensNeg || hasTrailingMinus || hasLeadingMinus;
    const isCredit = /\bcr\b/i.test(raw);
    const isDebit = /\b(?:dr|db)\b/i.test(raw);
    const hasPlus = /^\s*\+|\+\s*\d/.test(raw);

    let cleaned = raw.replace(/(\d)\s+(?=\d{3}(?:[.,\s]|$))/g, '$1').replace(/[^0-9.,]/g, '');
    if (!cleaned) {
      return { value: 0, isNegative, isCredit, isDebit, hasPlus, currencyHint };
    }
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot && lastComma >= cleaned.length - 3) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (lastDot > lastComma && lastDot >= cleaned.length - 3) {
      cleaned = cleaned.replace(/,/g, '');
    } else if (lastComma >= 0 && lastDot < 0) {
      // Single comma: decimal if 1-2 digits after, otherwise thousands separator
      cleaned = cleaned.length - lastComma - 1 <= 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
    const n = parseFloat(cleaned);
    return {
      value: isNaN(n) ? 0 : Math.abs(n),
      isNegative,
      isCredit,
      isDebit,
      hasPlus,
      currencyHint
    };
  };

  const detectedCurrencySet = new Set<string>();
  const results: any[] = [];
  for (let i = 0; i < parsedRows.length; i++) {
    const cols = parsedRows[i];

    let amount = 0;
    let type: 'income' | 'expense' = 'expense';
    let rowCurrency = currencyIdx >= 0 ? normalizeCurrencyCode(cols[currencyIdx] || '') : '';

    if (debitIdx >= 0 || creditIdx >= 0) {
      const deb = debitIdx >= 0 ? parseAmountCell(cols[debitIdx]) : { value: 0, isNegative: false, isCredit: false, isDebit: false, hasPlus: false, currencyHint: '' };
      const cred = creditIdx >= 0 ? parseAmountCell(cols[creditIdx]) : { value: 0, isNegative: false, isCredit: false, isDebit: false, hasPlus: false, currencyHint: '' };
      if (cred.value > 0 && deb.value === 0) {
        amount = cred.value;
        type = 'income';
        if (!rowCurrency && cred.currencyHint) rowCurrency = cred.currencyHint;
      } else {
        amount = deb.value || cred.value;
        type = 'expense';
        if (!rowCurrency) rowCurrency = deb.currencyHint || cred.currencyHint;
      }
    } else if (amountIdx >= 0) {
      const rawCell = cols[amountIdx] || '';
      const parsedAmt = parseAmountCell(rawCell);
      amount = parsedAmt.value;
      if (!rowCurrency && parsedAmt.currencyHint) rowCurrency = parsedAmt.currencyHint;
      if (typeIdx >= 0) {
        const tStr = normFold(cols[typeIdx] || '').trim();
        type =
          tStr === 'cr' ||
          tStr === 'c' ||
          tStr === 'in' ||
          tStr === 'inflow' ||
          tStr.includes('inc') ||
          tStr.includes('cred') ||
          tStr.includes('dep') ||
          tStr.includes('ingr') ||
          tStr.includes('abon') ||
          tStr.includes('entrad')
            ? 'income'
            : 'expense';
      } else if (parsedAmt.isDebit || parsedAmt.isNegative) {
        type = 'expense';
      } else if (parsedAmt.hasPlus || parsedAmt.isCredit) {
        type = 'income';
      } else if (amount > 0) {
        const rowTitleFold = normFold((titleIdx >= 0 ? cols[titleIdx] : cols[1]) || '');
        if (
          /\b(?:deposito|nomina|salary|payroll|transf(?:erencia)?\s+rec|credit[oa]|nota\s+de\s+credit|n\.?\s*c\.?|reembolso|refund|devolucion|cashback|intereses?\s+ganad)\b/i.test(
            rowTitleFold
          )
        ) {
          type = 'income';
        }
      }
    }

    if (amount <= 0) continue;
    if (rowCurrency) detectedCurrencySet.add(rowCurrency);

    const rawDateCell = dateIdx >= 0 ? cols[dateIdx] : cols[0];
    if (!rawDateCell || !isDateLikeCell(rawDateCell)) {
      // Skip footer/total rows that don't carry a valid date when a date column is mapped
      if (dateIdx >= 0 && bestHeaderScore >= 3) continue;
    }
    const date = normalizeDateToIso(rawDateCell, fallbackYear, fallbackMonth, csvDateOrder);
    let rawTitleCell = titleIdx >= 0 ? cols[titleIdx] : '';
    if (!rawTitleCell) {
      // Skip date, numeric, balance, and currency columns when falling back
      const excluded = new Set([dateIdx, amountIdx, debitIdx, creditIdx, balanceIdx, catIdx, typeIdx, currencyIdx].filter(idx => idx >= 0));
      const fallbackIdx = cols.findIndex((cell, idx) => {
        if (excluded.has(idx)) return false;
        const trimmed = (cell || '').trim();
        if (!trimmed) return false;
        if (isDateLikeCell(trimmed)) return false;
        if (/^[+\-\(\u2212\u2013]?\$?[\d.,\s]+\)?-?$/.test(trimmed)) return false;
        return true;
      });
      rawTitleCell = fallbackIdx >= 0 ? cols[fallbackIdx] : '';
    }
    const cleanedTitle = stripDatesFromTitle(rawTitleCell, {
      rowDate: date,
      fallbackYear,
      fallbackMonth,
      dateOrder: csvDateOrder
    });
    const title = (cleanedTitle || rawTitleCell.trim() || defaultTitle).slice(0, 180);
    const rawCat = catIdx >= 0 ? cols[catIdx] : '';
    const matchedCat =
      fallbackCategories.find(c => c.toLowerCase() === rawCat.trim().toLowerCase()) ||
      rawCat.trim() ||
      'Other';
    const foldedTitle = normFold(title);
    const isPayment =
      type === 'expense' &&
      /\b(?:su\s+pago|pago\s+(?:recibido|a\s+(?:tu\s+)?tarjeta|tarjeta|tc|prestamo|minimo|en\s+linea|movil|ib|web|online|de\s+tarjeta|de\s+cuota|de\s+prestamo)|recibo\s+de\s+pago|abono\s+(?:a\s+)?(?:tarjeta|prestamo|cuota|capital)|payment\s+(?:received|thank\s+you)|thank\s+you\s*-\s*payment|pay\s+thank\s+you|online\s+payment|autopay|bill\s*pay|card\s+payment|loan\s+payment)\b/i.test(
        foldedTitle
      );

    results.push({
      title,
      amount,
      type,
      category: matchedCat.slice(0, 45),
      date,
      notes: '',
      isLoanPayment: isPayment,
      ...(rowCurrency ? { currency: rowCurrency } : {})
    });
  }
  return {
    transactions: results,
    detectedCurrencies: Array.from(detectedCurrencySet)
  };
}

interface StatementUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  budgets: Budget[];
  existingTransactions?: ExistingTransactionSummary[];
  availableCategories: string[];
  currencyCode: string;
  currencySymbol: string;
  fxRateUsdToDop?: number;
  onImportTransactions: (rows: ImportedTransactionDraft[]) => Promise<void>;
  onOpenCreateBudget?: () => void;
}

export default function StatementUploadModal({
  isOpen,
  onClose,
  budgets,
  existingTransactions = [],
  availableCategories,
  currencyCode,
  currencySymbol,
  fxRateUsdToDop = 60.5,
  onImportTransactions,
  onOpenCreateBudget
}: StatementUploadModalProps) {
  const { t, tCat, language } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [defaultBudgetId, setDefaultBudgetId] = useState<string>('');
  const latestBudgetIdRef = useRef<string>('');
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPasswordRequired, setIsPasswordRequired] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');
  const [showPdfPassword, setShowPdfPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [detectedInfo, setDetectedInfo] = useState<{
    accountName: string;
    period: string;
    statementType?: 'credit_card' | 'bank_account' | 'unknown';
    detectedCurrencies?: string[];
  } | null>(null);
  const [pdfTextPreview, setPdfTextPreview] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<ImportedTransactionDraft[]>([]);
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>('');

  if (!isOpen) return null;

  const resetState = () => {
    setSelectedFile(null);
    setDefaultBudgetId('');
    latestBudgetIdRef.current = '';
    setDrafts([]);
    setSelectedCycleKey('');
    setErrorMsg(null);
    setIsPasswordRequired(false);
    setPdfPassword('');
    setShowPdfPassword(false);
    setPasswordError(null);
    setDetectedInfo(null);
    setPdfTextPreview([]);
    setIsParsing(false);
    setIsImporting(false);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFilePicked = async (file: File) => {
    setSelectedFile(file);
    setErrorMsg(null);
    setIsPasswordRequired(false);
    setPdfPassword('');
    setShowPdfPassword(false);
    setPasswordError(null);
    setDetectedInfo(null);
    setPdfTextPreview([]);
    setDrafts([]);

    await parseStatementFile(file);
  };

  const parseStatementFile = async (file: File, passwordAttempt?: string) => {
    setIsParsing(true);
    setErrorMsg(null);
    try {
      const lowerName = file.name.toLowerCase();
      const isTextBased =
        file.type === 'text/csv' ||
        file.type === 'text/plain' ||
        lowerName.endsWith('.csv') ||
        lowerName.endsWith('.txt');
      const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');

      let data: any = null;

      if (isTextBased) {
        const text = await file.text();
        if (!text.trim()) {
          throw new Error(t('stmt_err_empty_file'));
        }
        const csvParsed = parseCsvTransactionsLocally(text, availableCategories, t('common_transaction'));
        if (csvParsed.transactions.length === 0) {
          throw new Error(t('stmt_err_no_csv_tx'));
        }
        data = {
          detectedAccountName: file.name.replace(/\.[^/.]+$/, ''),
          statementPeriod: '',
          detectedCurrencies: csvParsed.detectedCurrencies,
          transactions: csvParsed.transactions
        };
      } else if (isPdf) {
        if (file.size > 15 * 1024 * 1024) {
          throw new Error(t('stmt_err_size'));
        }
        const { parsePdfStatementLocally } = await import('../utils/pdfStatementParser');
        const pdfParsed = await parsePdfStatementLocally(
          file,
          availableCategories,
          currencyCode,
          passwordAttempt,
          language
        );
        if (pdfParsed.transactions.length > 0) {
          setPdfTextPreview([]);
          data = pdfParsed;
        } else if (pdfParsed.rawLines && pdfParsed.rawLines.length > 0) {
          setPdfTextPreview(pdfParsed.rawLines.slice(0, 20));
          throw new Error(t('stmt_err_pdf_unrecognized', { count: pdfParsed.rawLines.length }));
        } else {
          setPdfTextPreview([]);
          throw new Error(t('stmt_err_no_pdf_tx'));
        }
      } else {
        throw new Error(t('stmt_err_format'));
      }

      setIsPasswordRequired(false);
      setPdfPassword('');
      setShowPdfPassword(false);
      setPasswordError(null);

      const activeBudgetId = latestBudgetIdRef.current;
      const activeBudgetObjPre = budgets.find(b => b.id === activeBudgetId);
      const existingCounts = new Map<string, number>();
      existingTransactions.forEach(et => {
        if (!isTxInSameAccount(et, activeBudgetId, activeBudgetObjPre)) return;
        const k = makeTxDedupKey(et.title, et.amount, et.date, et.type);
        existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
      });
      const usedTransferIds = new Set<string>();

      const extracted: ImportedTransactionDraft[] = (data.transactions || []).map((txRow: any, idx: number) => {
        const title = txRow.title || t('common_transaction');
        const amount = Number(txRow.amount) || 0;
        const date = txRow.date || getTodayIsoLocal();
        const rowType: 'income' | 'expense' = txRow.type === 'income' ? 'income' : 'expense';
        const key = makeTxDedupKey(title, amount, date, rowType);
        const remaining = existingCounts.get(key) || 0;
        const isExactDup = remaining > 0;
        if (isExactDup) {
          existingCounts.set(key, remaining - 1);
        }
        const isMatchedTransfer =
          !isExactDup &&
          consumeMatchingTransferInDb(
            existingTransactions,
            activeBudgetId,
            {
              title,
              amount,
              date,
              type: rowType,
              isLoanPayment: Boolean(txRow.isLoanPayment)
            },
            usedTransferIds
          );
        const isDuplicate = isExactDup || isMatchedTransfer;
        return {
          tempId: `draft_${Date.now()}_${idx}`,
          selected: !isDuplicate,
          isDuplicate,
          isMatchedTransfer,
          title,
          amount,
          type: rowType,
          category: txRow.category || 'Other',
          date,
          notes: txRow.notes || '',
          budgetId: activeBudgetId || '',
          isLoanPayment: Boolean(txRow.isLoanPayment),
          isTransfer: false,
          transferToBudgetId: '',
          ...(txRow.currency ? { currency: String(txRow.currency).toUpperCase() } : {})
        };
      });

      setDetectedInfo({
        accountName: data.detectedAccountName || '',
        period: data.statementPeriod || '',
        statementType: data.statementType,
        detectedCurrencies: Array.isArray(data.detectedCurrencies) ? data.detectedCurrencies : []
      });
      setDrafts(extracted);

      const activeBudgetObj = budgets.find(b => b.id === activeBudgetId);
      const activeCutoffDay = activeBudgetObj?.accountType === 'credit_card' ? parseDayOfMonth(activeBudgetObj.cutoffDate) : null;
      if (activeCutoffDay) {
        setSelectedCycleKey(inferMajorityCycleKey(extracted, activeCutoffDay));
      }

      if (extracted.length === 0) {
        setErrorMsg(t('stmt_err_no_tx_found'));
      }
    } catch (err: any) {
      if (err?.name === 'PdfPasswordError') {
        setIsPasswordRequired(true);
        setErrorMsg(null);
        setPasswordError(
          err.reason === 'INCORRECT_PASSWORD'
            ? t('stmt_pwd_incorrect')
            : null
        );
      } else {
        setErrorMsg(err.message || t('stmt_err_parse_generic'));
      }
    } finally {
      setIsParsing(false);
    }
  };

  const handleUnlockPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !pdfPassword || isParsing) return;
    setPasswordError(null);
    await parseStatementFile(selectedFile, pdfPassword);
  };

  const applyDefaultBudgetToAll = (budgetId: string) => {
    setDefaultBudgetId(budgetId);
    latestBudgetIdRef.current = budgetId;
    setErrorMsg(null);
    const targetObj = budgets.find(b => b.id === budgetId);
    const targetCutoffDay = targetObj?.accountType === 'credit_card' ? parseDayOfMonth(targetObj.cutoffDate) : null;
    if (targetCutoffDay) {
      setSelectedCycleKey(inferMajorityCycleKey(drafts, targetCutoffDay));
    } else {
      setSelectedCycleKey('');
    }
    setDrafts(prev => {
      const existingCounts = new Map<string, number>();
      existingTransactions.forEach(et => {
        if (!isTxInSameAccount(et, budgetId, targetObj)) return;
        const k = makeTxDedupKey(et.title, et.amount, et.date, et.type);
        existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
      });
      const usedTransferIds = new Set<string>();
      return prev.map(d => {
        const k = makeTxDedupKey(d.title, d.amount, d.date, d.type);
        const rem = existingCounts.get(k) || 0;
        const isExactDup = rem > 0;
        if (isExactDup) existingCounts.set(k, rem - 1);
        const isMatchedTransfer =
          !isExactDup &&
          consumeMatchingTransferInDb(
            existingTransactions,
            budgetId,
            {
              title: d.title,
              amount: d.amount,
              date: d.date,
              type: d.type,
              isLoanPayment: d.isLoanPayment,
              isTransfer: d.isTransfer
            },
            usedTransferIds
          );
        const nextDup = isExactDup || isMatchedTransfer;
        return {
          ...d,
          budgetId,
          isDuplicate: nextDup,
          isMatchedTransfer,
          selected: nextDup ? false : d.isDuplicate ? true : d.selected
        };
      });
    });
  };

  const updateDraft = (tempId: string, patch: Partial<ImportedTransactionDraft>) => {
    setDrafts(prev => prev.map(d => (d.tempId === tempId ? { ...d, ...patch } : d)));
  };

  const removeDraft = (tempId: string) => {
    setDrafts(prev => prev.filter(d => d.tempId !== tempId));
  };

  const duplicateCount = drafts.filter(d => d.isDuplicate).length;
  const nonDuplicateDrafts = drafts.filter(d => !d.isDuplicate);
  const selectedDrafts = drafts.filter(d => d.selected && d.amount > 0 && d.title.trim().length > 0);
  const allSelected = nonDuplicateDrafts.length > 0 && nonDuplicateDrafts.every(d => d.selected);
  const baseCurUpper = (currencyCode || '').toUpperCase();
  const safeFxRate = fxRateUsdToDop && fxRateUsdToDop > 0 ? fxRateUsdToDop : 60.5;
  const foreignDrafts = drafts.filter(
    d => d.currency && d.currency.toUpperCase() !== baseCurUpper
  );
  const foreignCurrencies = Array.from(
    new Set(foreignDrafts.map(d => (d.currency || '').toUpperCase()).filter(Boolean))
  );
  const convertibleDrafts = foreignDrafts.filter(d => {
    const dc = (d.currency || '').toUpperCase();
    return (baseCurUpper === 'DOP' && dc === 'USD') || (baseCurUpper === 'USD' && dc === 'DOP');
  });

  const handleConvertForeignCurrencies = () => {
    if (convertibleDrafts.length === 0) return;
    const targetObj = budgets.find(b => b.id === latestBudgetIdRef.current);
    const activeBudgetId = latestBudgetIdRef.current;

    setDrafts(prev => {
      const converted = prev.map(d => {
        const dc = (d.currency || '').toUpperCase();
        let nextAmount = d.amount;
        if (baseCurUpper === 'DOP' && dc === 'USD') {
          nextAmount = Math.round(d.amount * safeFxRate * 100) / 100;
        } else if (baseCurUpper === 'USD' && dc === 'DOP') {
          nextAmount = Math.round((d.amount / safeFxRate) * 100) / 100;
        } else {
          return d;
        }
        const convNote = t('stmt_currency_converted_note', {
          currency: dc,
          amount: d.amount.toFixed(2),
          rate: safeFxRate
        });
        return {
          ...d,
          amount: nextAmount,
          currency: baseCurUpper,
          notes: d.notes ? `${d.notes} | ${convNote}` : convNote
        };
      });

      const existingCounts = new Map<string, number>();
      existingTransactions.forEach(et => {
        if (!isTxInSameAccount(et, activeBudgetId, targetObj)) return;
        const k = makeTxDedupKey(et.title, et.amount, et.date, et.type);
        existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
      });
      const usedTransferIds = new Set<string>();

      return converted.map(d => {
        const k = makeTxDedupKey(d.title, d.amount, d.date, d.type);
        const rem = existingCounts.get(k) || 0;
        const isExactDup = rem > 0;
        if (isExactDup) existingCounts.set(k, rem - 1);
        const isMatchedTransfer =
          !isExactDup &&
          consumeMatchingTransferInDb(
            existingTransactions,
            activeBudgetId,
            {
              title: d.title,
              amount: d.amount,
              date: d.date,
              type: d.type,
              isLoanPayment: d.isLoanPayment,
              isTransfer: d.isTransfer
            },
            usedTransferIds
          );
        const nextDup = isExactDup || isMatchedTransfer;
        return {
          ...d,
          isDuplicate: nextDup,
          isMatchedTransfer,
          selected: nextDup ? false : d.isDuplicate ? true : d.selected
        };
      });
    });
  };

  const toggleAll = () => {
    const next = !allSelected;
    // Toggle selection only for non-duplicate (missing) transactions so already-uploaded duplicates aren't re-added
    setDrafts(prev => prev.map(d => (d.isDuplicate ? { ...d, selected: false } : { ...d, selected: next })));
  };

  const totalSelectedIncome = selectedDrafts
    .filter(d => d.type === 'income')
    .reduce((s, d) => s + Number(d.amount || 0), 0);
  const totalSelectedExpense = selectedDrafts
    .filter(d => d.type === 'expense')
    .reduce((s, d) => s + Number(d.amount || 0), 0);

  const handleConfirmImport = async () => {
    if (!defaultBudgetId) {
      setErrorMsg(t('stmt_err_select_account_first'));
      return;
    }
    if (selectedDrafts.length === 0 || isImporting) return;
    setIsImporting(true);
    setErrorMsg(null);
    try {
      const isCreditCardTarget = selectedBudgetObj?.accountType === 'credit_card';
      const cycleToAttach = isCreditCardTarget && selectedCycleKey ? selectedCycleKey : undefined;

      const normalizedRows = selectedDrafts.map(row => {
        const baseBudgetId = row.budgetId || defaultBudgetId;
        const isRefundOrCashback = isCreditCardRefundOrCashbackTx({
          title: row.title,
          category: row.category
        });
        const isCardPaymentRow = Boolean(
          isCreditCardTarget &&
            !isRefundOrCashback &&
            (row.isLoanPayment ||
              (row.isTransfer && row.transferToBudgetId === baseBudgetId) ||
              (row.type === 'income' &&
                isCreditCardBillPaymentLabel({ title: row.title, category: row.category })))
        );
        const rowCycle = cycleToAttach
          ? isCardPaymentRow
            ? shiftMonthKey(cycleToAttach, -1)
            : cycleToAttach
          : undefined;

        if (row.isTransfer && row.transferToBudgetId && baseBudgetId && row.transferToBudgetId !== baseBudgetId) {
          // If an incoming statement row (income) is linked to another account, the other account is the source (From)
          if (row.type === 'income') {
            return {
              ...row,
              type: 'expense' as const,
              budgetId: row.transferToBudgetId,
              transferToBudgetId: baseBudgetId,
              ...(cycleToAttach ? { statementCycle: shiftMonthKey(cycleToAttach, -1) } : {})
            };
          }
          return {
            ...row,
            budgetId: baseBudgetId,
            ...(rowCycle ? { statementCycle: rowCycle } : {})
          };
        }
        return {
          ...row,
          budgetId: baseBudgetId,
          ...(rowCycle ? { statementCycle: rowCycle } : {})
        };
      });
      await onImportTransactions(normalizedRows);
      resetState();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || t('stmt_err_save_failed'));
    } finally {
      setIsImporting(false);
    }
  };

  const categoryOptions = Array.from(
    new Set([...availableCategories, ...drafts.map(d => d.category).filter(Boolean)])
  ).sort((a, b) => tCat(a).localeCompare(tCat(b), getLocale(language)));

  const selectedBudgetObj = budgets.find(b => b.id === defaultBudgetId);
  const selectedCardCutoffDay = selectedBudgetObj?.accountType === 'credit_card' ? parseDayOfMonth(selectedBudgetObj.cutoffDate) : null;
  const selectedCardDueDay = selectedBudgetObj?.accountType === 'credit_card' ? parseDayOfMonth(selectedBudgetObj.dueDate) : null;
  const availableCycleOptions = selectedCardCutoffDay
    ? getRecentCreditCardCycles(
        selectedCardCutoffDay,
        selectedCardDueDay,
        selectedCycleKey || getActiveCreditCardCycleKey(selectedCardCutoffDay),
        12,
        2,
        new Date(),
        language
      )
    : [];
  const activeStatementCycleInfo =
    selectedCardCutoffDay && selectedCycleKey
      ? getCreditCardCycleForMonth(selectedCardCutoffDay, selectedCardDueDay, selectedCycleKey, new Date(), language)
      : null;

  return (
    <div className="fixed inset-0 bg-black/40 dark:bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 rounded-3xl p-6 w-full max-w-5xl max-h-[90vh] flex flex-col shadow-2xl space-y-4 text-[#1D1D1F] dark:text-[#F5F5F7]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-black/[0.06] dark:border-white/10 pb-3 shrink-0">
          <div>
            <h3 className="text-lg font-bold tracking-tight text-[#1D1D1F] dark:text-white flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#248A3D] dark:text-emerald-400" />
              {t('stmt_title')}
            </h3>
            <p className="text-[11px] text-[#86868B] mt-0.5">
              {t('stmt_subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step 1: Target Account Selector (Required) + Upload Zone */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 shrink-0">
          <div className={`bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border rounded-2xl p-3.5 flex flex-col justify-center space-y-2 ${
            defaultBudgetId ? 'border-emerald-500/40' : 'border-amber-500/50'
          }`}>
            <label className="text-[11px] font-semibold flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-[#1D1D1F] dark:text-white">
                <CreditCard className="w-3.5 h-3.5 text-[#B25000] dark:text-amber-400" />
                {t('stmt_target_label')}
              </span>
              {!defaultBudgetId ? (
                <span className="text-[10px] text-[#B25000] dark:text-amber-400 font-medium">{t('common_required')}</span>
              ) : (
                <span className="text-[10px] text-[#248A3D] dark:text-emerald-400 font-medium">{t('common_selected')}</span>
              )}
            </label>

            {budgets.length === 0 ? (
              <div className="space-y-2">
                <p className="text-[11px] text-[#B25000] dark:text-amber-300 leading-snug">
                  {t('stmt_no_budgets')}
                </p>
                {onOpenCreateBudget && (
                  <button
                    type="button"
                    onClick={() => {
                      handleClose();
                      onOpenCreateBudget();
                    }}
                    className="w-full bg-[#0071E3] hover:bg-[#0077ED] text-white py-2 rounded-full text-xs font-semibold transition"
                  >
                    {t('stmt_create_budget_cta')}
                  </button>
                )}
              </div>
            ) : (
              <>
                <select
                  value={defaultBudgetId}
                  onChange={e => applyDefaultBudgetToAll(e.target.value)}
                  className={`w-full bg-white dark:bg-[#1C1C1E] border rounded-xl px-2.5 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none ${
                    defaultBudgetId ? 'border-emerald-500/50 focus:border-emerald-500' : 'border-amber-500/60 focus:border-amber-500'
                  }`}
                >
                  <option value="" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('stmt_select_placeholder')}</option>
                  {budgets.map(b => (
                    <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">
                      {b.name || tCat(b.category)} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-[#86868B]">
                  {selectedBudgetObj
                    ? t('stmt_target_selected_hint', { name: selectedBudgetObj.name || tCat(selectedBudgetObj.category) })
                    : t('stmt_target_empty_hint')}
                </p>

                {selectedBudgetObj?.accountType === 'credit_card' && (
                  <div className="pt-1.5 border-t border-black/[0.06] dark:border-white/10 space-y-1.5">
                    {selectedCardCutoffDay ? (
                      <>
                        <label className="text-[10px] font-semibold text-[#86868B] uppercase tracking-wider block">
                          {t('stmt_cycle_label', { day: selectedCardCutoffDay })}
                        </label>
                        <select
                          value={selectedCycleKey}
                          onChange={e => setSelectedCycleKey(e.target.value)}
                          className="w-full bg-white dark:bg-[#1C1C1E] border border-[#0071E3]/40 rounded-xl px-2.5 py-1.5 text-[11px] font-medium text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
                        >
                          <option value="">{t('stmt_cycle_auto')}</option>
                          {availableCycleOptions.map(c => (
                            <option key={c.cycleKey} value={c.cycleKey}>
                              {c.label} ({c.periodLabel})
                            </option>
                          ))}
                        </select>
                        {activeStatementCycleInfo && (
                          <p className="text-[10px] text-[#0071E3] dark:text-[#5AC8FA] tabular-nums leading-snug">
                            {t('bud_modal_cc_preview_cutoff', { date: formatShortIsoDate(activeStatementCycleInfo.cutoffDate, language) })}
                            {activeStatementCycleInfo.dueDate
                              ? t('bud_modal_cc_preview_due', { date: formatShortIsoDate(activeStatementCycleInfo.dueDate, language) })
                              : ''}
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="text-[10px] text-[#B25000] dark:text-amber-300 leading-snug">
                        {t('stmt_cycle_no_cutoff')}
                      </p>
                    )}
                  </div>
                )}

                {(selectedBudgetObj?.accountType === 'bank_account' ||
                  selectedBudgetObj?.accountType === 'debit_account' ||
                  selectedBudgetObj?.accountType === 'credit_card') &&
                  selectedBudgetObj.balanceAnchorDate && (
                    <div className="pt-1.5 border-t border-black/[0.06] dark:border-white/10">
                      <p className="text-[10px] text-[#0071E3] dark:text-blue-300 leading-snug">
                        {selectedBudgetObj.accountType === 'credit_card'
                          ? t('stmt_anchor_card_hint', { date: selectedBudgetObj.balanceAnchorDate })
                          : t('stmt_anchor_liquid_hint', { date: selectedBudgetObj.balanceAnchorDate })}
                      </p>
                    </div>
                  )}
              </>
            )}
          </div>

          <div
            onClick={() => !isParsing && budgets.length > 0 && fileInputRef.current?.click()}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f && !isParsing && budgets.length > 0) handleFilePicked(f);
            }}
            className={`md:col-span-2 border-2 border-dashed rounded-2xl p-4 flex items-center gap-4 transition ${
              budgets.length === 0
                ? 'border-black/[0.08] dark:border-white/10 bg-[#F5F5F7] dark:bg-[#2C2C2E]/40 opacity-50 cursor-not-allowed'
                : 'border-black/[0.12] dark:border-white/15 hover:border-[#0071E3] bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 cursor-pointer'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.csv,.txt"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) handleFilePicked(f);
                e.target.value = '';
              }}
            />
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
              {isParsing ? (
                <Loader2 className="w-5 h-5 text-[#248A3D] dark:text-emerald-400 animate-spin" />
              ) : (
                <FileText className="w-5 h-5 text-[#248A3D] dark:text-emerald-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {isParsing ? (
                <>
                  <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">{t('stmt_extracting', { file: selectedFile?.name || '' })}</p>
                  <p className="text-[11px] text-[#86868B] mt-0.5">{t('stmt_extracting_sub')}</p>
                </>
              ) : selectedFile ? (
                <>
                  <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white truncate">{selectedFile.name}</p>
                  <p className="text-[11px] text-[#248A3D] dark:text-emerald-400 mt-0.5">{t('stmt_replace_hint')}</p>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-[#1D1D1F] dark:text-white">{t('stmt_drop_title')}</p>
                  <p className="text-[11px] text-[#86868B] mt-0.5">{t('stmt_drop_sub')}</p>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Password-protected PDF unlock prompt */}
        {isPasswordRequired && selectedFile && (
          <form
            onSubmit={handleUnlockPdf}
            className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-4 space-y-3 shrink-0"
          >
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center shrink-0 mt-0.5">
                <Lock className="w-4 h-4 text-[#B25000] dark:text-amber-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-[#B25000] dark:text-amber-200">
                  {t('stmt_pwd_title')}
                </p>
                <p className="text-[11px] text-[#B25000]/80 dark:text-amber-200/75 mt-0.5">
                  {t('stmt_pwd_desc')}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={showPdfPassword ? 'text' : 'password'}
                  value={pdfPassword}
                  onChange={e => {
                    setPdfPassword(e.target.value);
                    if (passwordError) setPasswordError(null);
                  }}
                  placeholder={t('stmt_pwd_ph')}
                  autoFocus
                  className="w-full bg-white dark:bg-[#1C1C1E] border border-amber-500/40 rounded-xl pl-3 pr-9 py-2 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPdfPassword(prev => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                  title={showPdfPassword ? t('stmt_pwd_hide') : t('stmt_pwd_show')}
                >
                  {showPdfPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={!pdfPassword || isParsing}
                className="px-4 py-2 rounded-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-black text-xs font-semibold transition flex items-center justify-center gap-1.5 shrink-0"
              >
                {isParsing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('stmt_pwd_unlocking')}
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" /> {t('stmt_pwd_unlock')}
                  </>
                )}
              </button>
            </div>

            {passwordError && (
              <p className="text-[11px] text-[#D70015] dark:text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#D70015] dark:text-rose-400" />
                <span>{passwordError}</span>
              </p>
            )}
          </form>
        )}

        {/* Error banner */}
        {errorMsg && (
          <div className="bg-rose-500/10 border border-rose-500/30 text-[#D70015] dark:text-rose-300 rounded-2xl px-4 py-2.5 text-xs space-y-2 shrink-0">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-[#D70015] dark:text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            {pdfTextPreview.length > 0 && (
              <details className="text-[11px] text-[#424245] dark:text-zinc-300">
                <summary className="cursor-pointer font-medium hover:underline">
                  {t('stmt_err_pdf_preview_label')}
                </summary>
                <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-xl bg-white/70 dark:bg-black/30 p-2 font-mono text-[10px] border border-black/[0.06] dark:border-white/10">
                  {pdfTextPreview.join('\n')}
                </pre>
              </details>
            )}
          </div>
        )}

        {/* Detected statement summary */}
        {drafts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.04] dark:border-white/5 rounded-2xl px-4 py-2.5 text-xs shrink-0">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-[#248A3D] dark:text-emerald-400 font-medium tabular-nums">
                <CheckCircle2 className="w-4 h-4" />
                {t('stmt_summary_extracted', { total: drafts.length, newCount: nonDuplicateDrafts.length })}
              </span>
              {duplicateCount > 0 && (
                <span className="bg-amber-500/10 border border-amber-500/30 text-[#B25000] dark:text-amber-300 px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums">
                  {t('stmt_summary_duplicates', { count: duplicateCount })}
                </span>
              )}
              {detectedInfo?.accountName && (
                <span className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 text-[#424245] dark:text-zinc-300 px-2.5 py-0.5 rounded-full text-[11px]">
                  {t('stmt_summary_account', { name: detectedInfo.accountName })}
                </span>
              )}
              {detectedInfo?.period && (
                <span className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 text-[#424245] dark:text-zinc-300 px-2.5 py-0.5 rounded-full text-[11px] tabular-nums">
                  {t('stmt_summary_period', { period: detectedInfo.period })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-4 text-[11px] tabular-nums">
              <span className="text-[#248A3D] dark:text-emerald-400 font-medium">
                {t('stmt_summary_income', { amount: `${currencySymbol}${totalSelectedIncome.toLocaleString(getLocale(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` })}
              </span>
              <span className="text-[#D70015] dark:text-rose-400 font-medium">
                {t('stmt_summary_expenses', { amount: `${currencySymbol}${totalSelectedExpense.toLocaleString(getLocale(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` })}
              </span>
            </div>
          </div>
        )}

        {/* All-Duplicate Info Banner */}
        {drafts.length > 0 && nonDuplicateDrafts.length === 0 && (
          <div className="bg-blue-500/10 border border-blue-500/30 text-[#0071E3] dark:text-blue-300 rounded-2xl px-4 py-2 text-xs flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-[#0071E3] dark:text-blue-400" />
            <span>{t('stmt_all_dup_banner')}</span>
          </div>
        )}

        {/* Missing Account Selection Reminder Banner */}
        {drafts.length > 0 && !defaultBudgetId && (
          <div className="bg-amber-500/10 border border-amber-500/30 text-[#B25000] dark:text-amber-300 rounded-2xl px-4 py-2 text-xs flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-[#B25000] dark:text-amber-400" />
            <span>{t('stmt_missing_account_banner')}</span>
          </div>
        )}

        {/* Foreign Currency Mismatch Warning Banner */}
        {foreignDrafts.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 text-[#B25000] dark:text-amber-300 rounded-2xl px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-[#B25000] dark:text-amber-400" />
              <span>
                {t('stmt_currency_mismatch_banner', {
                  currencies: foreignCurrencies.join(', '),
                  base: baseCurUpper
                })}
              </span>
            </span>
            {convertibleDrafts.length > 0 && (
              <button
                type="button"
                onClick={handleConvertForeignCurrencies}
                className="px-3 py-1 rounded-full bg-amber-500 hover:bg-amber-400 text-black text-[11px] font-semibold transition shrink-0"
              >
                {t('stmt_currency_convert_btn', {
                  count: convertibleDrafts.length,
                  base: baseCurUpper,
                  rate: safeFxRate
                })}
              </button>
            )}
          </div>
        )}

        {/* Auto-created Category Budgets Preview */}
        {(() => {
          if (selectedDrafts.length === 0) return null;
          const existingSet = new Set(
            budgets
              .flatMap(b => [(b.name || '').trim().toLowerCase(), (b.category || '').trim().toLowerCase()])
              .filter(Boolean)
          );
          const missingCats = Array.from(
            new Set(
              selectedDrafts
                .filter(d => !d.isTransfer)
                .map(d => (d.category || '').trim())
                .filter(c => c && !existingSet.has(c.toLowerCase()))
            )
          );
          if (missingCats.length === 0) return null;
          return (
            <div className="bg-emerald-500/10 border border-emerald-500/30 text-[#248A3D] dark:text-emerald-300 rounded-2xl px-4 py-2 text-[11px] flex items-center justify-between gap-2 shrink-0">
              <span>
                {t('stmt_auto_create_budgets')}{' '}
                <strong className="text-[#1D1D1F] dark:text-white">{missingCats.map(c => tCat(c)).join(', ')}</strong>
              </span>
            </div>
          );
        })()}

        {/* Review Table */}
        <div className="flex-1 overflow-y-auto border border-black/[0.06] dark:border-white/10 rounded-2xl bg-[#F5F5F7] dark:bg-[#1C1C1E] min-h-[220px]">
          {drafts.length === 0 ? (
            <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center p-8 text-xs text-[#86868B] space-y-2">
              {isParsing ? (
                <>
                  <Loader2 className="w-7 h-7 text-[#248A3D] dark:text-emerald-400 animate-spin" />
                  <p className="text-[#1D1D1F] dark:text-zinc-300 font-medium">{t('stmt_reading_table')}</p>
                </>
              ) : (
                <>
                  <FileText className="w-8 h-8 text-[#86868B]/60" />
                  <p>{t('stmt_empty_table')}</p>
                </>
              )}
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F2F2F7] dark:bg-[#2C2C2E] border-b border-black/[0.06] dark:border-white/10 text-[#86868B] sticky top-0 z-10">
                <tr>
                  <th className="p-2.5 w-9 text-center">
                    <button type="button" onClick={toggleAll} className="text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white">
                      {allSelected ? <CheckSquare className="w-4 h-4 text-[#0071E3] dark:text-emerald-400" /> : <Square className="w-4 h-4" />}
                    </button>
                  </th>
                  <th className="p-2.5 font-medium w-32">{t('stmt_col_date')}</th>
                  <th className="p-2.5 font-medium">{t('stmt_col_title')}</th>
                  <th className="p-2.5 font-medium w-36">{t('stmt_col_category')}</th>
                  <th className="p-2.5 font-medium w-36">{t('stmt_col_account')}</th>
                  <th className="p-2.5 font-medium w-36">{t('stmt_col_transfer_to')}</th>
                  <th className="p-2.5 font-medium w-28">{t('stmt_col_type')}</th>
                  <th className="p-2.5 font-medium w-36 text-right">{t('stmt_col_amount', { currency: currencySymbol })}</th>
                  <th className="p-2.5 font-medium w-20 text-center">{t('stmt_col_payment')}</th>
                  <th className="p-2.5 w-9"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/5 bg-white dark:bg-[#1C1C1E]">
                {drafts.map(row => (
                  <tr key={row.tempId} className={`hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E]/50 transition ${row.isDuplicate ? 'bg-amber-500/5 opacity-60' : row.selected ? '' : 'opacity-45'}`}>
                    <td className="p-2 text-center">
                      <button
                        type="button"
                        onClick={() => updateDraft(row.tempId, { selected: !row.selected })}
                        className="text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                      >
                        {row.selected ? <CheckSquare className="w-4 h-4 text-[#0071E3] dark:text-emerald-400" /> : <Square className="w-4 h-4" />}
                      </button>
                    </td>
                    <td className="p-2">
                      <input
                        type="date"
                        value={row.date}
                        onChange={e => updateDraft(row.tempId, { date: e.target.value })}
                        className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                      />
                    </td>
                    <td className="p-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={row.title}
                          maxLength={180}
                          onChange={e => updateDraft(row.tempId, { title: e.target.value })}
                          className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
                        />
                        {row.isDuplicate && (
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-medium border ${
                              row.isMatchedTransfer
                                ? 'bg-blue-500/15 text-[#0071E3] dark:text-blue-300 border-blue-500/30'
                                : 'bg-amber-500/15 text-[#B25000] dark:text-amber-300 border-amber-500/30'
                            }`}
                            title={
                              row.isMatchedTransfer
                                ? t('stmt_badge_transfer_db_tip')
                                : t('stmt_badge_dup_tip')
                            }
                          >
                            {row.isMatchedTransfer ? t('stmt_badge_transfer_db') : t('stmt_badge_dup')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-2">
                      <select
                        value={row.category}
                        onChange={e => updateDraft(row.tempId, { category: e.target.value })}
                        className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
                      >
                        {categoryOptions.map(c => (
                          <option key={c} value={c} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{tCat(c)}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={row.budgetId || defaultBudgetId}
                        onChange={e => {
                          const nextSourceId = e.target.value;
                          const clearTransfer = row.transferToBudgetId === nextSourceId;
                          updateDraft(row.tempId, {
                            budgetId: nextSourceId,
                            ...(clearTransfer ? { isTransfer: false, transferToBudgetId: '' } : {})
                          });
                        }}
                        className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
                      >
                        {!defaultBudgetId && <option value="" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('stmt_select_account_opt')}</option>}
                        {budgets.map(b => (
                          <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">
                            {b.name || tCat(b.category)} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={row.transferToBudgetId || ''}
                        onChange={e => {
                          const nextOtherId = e.target.value;
                          if (!nextOtherId) {
                            updateDraft(row.tempId, {
                              isTransfer: false,
                              transferToBudgetId: ''
                            });
                            return;
                          }
                          const thisAccId = row.budgetId || defaultBudgetId;
                          const destAcc = budgets.find(b => b.id === (row.type === 'income' ? thisAccId : nextOtherId));
                          const isDebtDest = destAcc?.accountType === 'credit_card' || destAcc?.accountType === 'loan';
                          updateDraft(row.tempId, {
                            isTransfer: true,
                            transferToBudgetId: nextOtherId,
                            isLoanPayment: isDebtDest
                          });
                        }}
                        title={
                          row.type === 'income'
                            ? t('stmt_transfer_from_tip')
                            : t('stmt_transfer_to_tip')
                        }
                        className={`w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border rounded-lg px-2 py-1 text-[11px] focus:outline-none ${
                          row.isTransfer && row.transferToBudgetId
                            ? 'border-[#0071E3]/60 text-[#0071E3] dark:text-blue-300'
                            : 'border-black/[0.08] dark:border-white/10 text-[#86868B] dark:text-zinc-400'
                        }`}
                      >
                        <option value="" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('stmt_none_opt')}</option>
                        {budgets
                          .filter(b => b.id !== (row.budgetId || defaultBudgetId))
                          .map(b => (
                            <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">
                              {row.type === 'income' ? '← ' : '→ '}
                              {b.name || tCat(b.category)} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={row.type}
                        onChange={e => updateDraft(row.tempId, { type: e.target.value as 'income' | 'expense' })}
                        className={`w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-[11px] font-medium focus:outline-none ${
                          row.type === 'income' ? 'text-[#248A3D] dark:text-emerald-400' : 'text-[#D70015] dark:text-rose-400'
                        }`}
                      >
                        <option value="expense" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('common_expense')}</option>
                        <option value="income" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('common_income')}</option>
                      </select>
                    </td>
                    <td className="p-2">
                      <div className="flex items-center justify-end gap-1">
                        {row.currency && row.currency.toUpperCase() !== baseCurUpper && (
                          <span
                            title={t('stmt_currency_badge_tip', { currency: row.currency.toUpperCase() })}
                            className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[#B25000] dark:text-amber-300 text-[10px] font-semibold"
                          >
                            {row.currency.toUpperCase()}
                          </span>
                        )}
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.amount}
                          onChange={e => updateDraft(row.tempId, { amount: parseFloat(e.target.value) || 0 })}
                          className="w-full min-w-[74px] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-xs text-right font-semibold text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                        />
                      </div>
                    </td>
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={Boolean(row.isLoanPayment)}
                        onChange={e => updateDraft(row.tempId, { isLoanPayment: e.target.checked })}
                        title={t('stmt_payment_checkbox_tip')}
                        className="accent-[#34C759] w-3.5 h-3.5 cursor-pointer"
                      />
                    </td>
                    <td className="p-2 text-center">
                      <button
                        type="button"
                        onClick={() => removeDraft(row.tempId)}
                        className="text-[#86868B] hover:text-[#FF3B30] p-1 rounded"
                        title={t('stmt_remove_row_tip')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-black/[0.06] dark:border-white/10 shrink-0">
          <span className="text-[11px] text-[#86868B] tabular-nums">
            {t('stmt_footer_selected', { selected: selectedDrafts.length, total: drafts.length })}
            {selectedBudgetObj ? t('stmt_footer_target', { name: selectedBudgetObj.name || tCat(selectedBudgetObj.category) }) : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:hover:bg-white/15 text-[#1D1D1F] dark:text-white text-xs font-semibold transition"
            >
              {t('common_cancel')}
            </button>
            <button
              type="button"
              disabled={!defaultBudgetId || selectedDrafts.length === 0 || isImporting || isParsing}
              onClick={handleConfirmImport}
              className="px-5 py-2 rounded-full bg-[#0071E3] hover:bg-[#0077ED] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition flex items-center gap-1.5"
            >
              {isImporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('stmt_importing')}
                </>
              ) : (
                <>{t('stmt_import_cta', { count: selectedDrafts.length })}</>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
