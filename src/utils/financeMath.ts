import { Language, capitalizeFirst, getLocale } from '../i18n/translations';

export type LoanCalcMethod = 'amortized' | 'flat';
export type LoanRatePeriod = 'annual' | 'monthly';

export interface LoanQuota {
  id: string;
  quotaNumber: number;
  dueDate: string;
  amount: number;
  principalAmount: number;
  interestAmount: number;
  remainingBalance: number;
  isPaid: boolean;
  paidDate?: string;
  paymentTxId?: string;
  paidAmount?: number;
  paidPrincipalAmount?: number;
  paidInterestAmount?: number;
}

export function calculateCreditCardMonthlyLimit(creditLimit: number, overdraftPercentage: number) {
  const baseCreditLimit = Math.max(0, Number(creditLimit) || 0);
  const overdraftPct = Math.max(0, Number(overdraftPercentage) || 0);
  const overdraftBuffer = Number((baseCreditLimit * (overdraftPct / 100)).toFixed(2));
  const monthlyLimit = Number((baseCreditLimit + overdraftBuffer).toFixed(2));
  return {
    baseCreditLimit,
    overdraftPct,
    overdraftBuffer,
    monthlyLimit
  };
}

export function getMonthlyInterestRate(rate: number, ratePeriod: LoanRatePeriod = 'annual'): number {
  const cleanRate = Math.max(0, Number(rate) || 0);
  return ratePeriod === 'monthly' ? cleanRate / 100 : cleanRate / 100 / 12;
}

export function calculateLoanMonthlyQuota(
  principal: number,
  interestRate: number,
  termMonths: number,
  options?: { ratePeriod?: LoanRatePeriod; calcMethod?: LoanCalcMethod }
): number {
  const P = Math.max(0, Number(principal) || 0);
  const n = Math.min(600, Math.max(0, Math.floor(Number(termMonths) || 0)));
  if (P <= 0 || n <= 0) return 0;

  const ratePeriod = options?.ratePeriod || 'annual';
  const calcMethod = options?.calcMethod || 'amortized';
  const monthlyRate = getMonthlyInterestRate(interestRate, ratePeriod);

  if (calcMethod === 'flat') {
    const monthlyPrincipal = P / n;
    const monthlyInterest = P * monthlyRate;
    return Number((monthlyPrincipal + monthlyInterest).toFixed(2));
  }

  if (monthlyRate === 0) {
    return Number((P / n).toFixed(2));
  }

  const factor = Math.pow(1 + monthlyRate, n);
  const payment = (P * monthlyRate * factor) / (factor - 1);
  return Number(payment.toFixed(2));
}

export function addMonthsToIsoDate(isoDate: string, monthsToAdd: number): string {
  const cleaned = (isoDate || '').trim().slice(0, 10);
  const parts = cleaned.split('-').map(Number);
  const now = new Date();
  const baseYear = parts.length === 3 && !isNaN(parts[0]) ? parts[0] : now.getFullYear();
  const baseMonth = parts.length === 3 && !isNaN(parts[1]) ? parts[1] - 1 : now.getMonth();
  const baseDay = parts.length === 3 && !isNaN(parts[2]) ? parts[2] : now.getDate();

  const targetMonthTotal = baseYear * 12 + baseMonth + monthsToAdd;
  const targetYear = Math.floor(targetMonthTotal / 12);
  const targetMonth = ((targetMonthTotal % 12) + 12) % 12;
  const daysInTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(baseDay, daysInTargetMonth);

  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

export function generateLoanQuotasSchedule(params: {
  principal: number;
  annualApr: number;
  termMonths: number;
  startDate: string;
  ratePeriod?: LoanRatePeriod;
  calcMethod?: LoanCalcMethod;
  customMonthlyQuota?: number;
  existingQuotas?: LoanQuota[];
}): { quotas: LoanQuota[]; monthlyQuota: number; totalInterest: number; totalRepayment: number } {
  const P = Math.max(0, Number(params.principal) || 0);
  const rate = Math.max(0, Number(params.annualApr) || 0);
  const n = Math.min(600, Math.max(0, Math.floor(Number(params.termMonths) || 0)));
  const start = (params.startDate || new Date().toISOString().split('T')[0]).slice(0, 20);
  const ratePeriod = params.ratePeriod || 'annual';
  const calcMethod = params.calcMethod || 'amortized';

  if (P <= 0 || n <= 0) {
    return { quotas: [], monthlyQuota: 0, totalInterest: 0, totalRepayment: 0 };
  }

  const r = getMonthlyInterestRate(rate, ratePeriod);
  const calculatedMonthly = calculateLoanMonthlyQuota(P, rate, n, { ratePeriod, calcMethod });
  const hasCustomQuota = Boolean(params.customMonthlyQuota && params.customMonthlyQuota > 0);
  const targetMonthly = hasCustomQuota
    ? Number(params.customMonthlyQuota!.toFixed(2))
    : calculatedMonthly;

  const existingByNumber = new Map<number, LoanQuota>();
  (params.existingQuotas || []).forEach(q => existingByNumber.set(q.quotaNumber, q));

  const quotas: LoanQuota[] = [];
  let balance = P;
  let totalInterest = 0;
  let totalRepayment = 0;
  const baseTs = Date.now();

  for (let i = 1; i <= n; i++) {
    const dueDate = addMonthsToIsoDate(start, i - 1);
    const interestAmount =
      calcMethod === 'flat'
        ? Number((P * r).toFixed(2))
        : Number((balance * r).toFixed(2));

    let principalAmount: number;
    let amount: number;

    if (i === n || balance + interestAmount <= targetMonthly) {
      principalAmount = Number(balance.toFixed(2));
      amount = Number((principalAmount + interestAmount).toFixed(2));
    } else if (calcMethod === 'flat' && !hasCustomQuota) {
      principalAmount = Number((P / n).toFixed(2));
      if (principalAmount > balance) principalAmount = Number(balance.toFixed(2));
      amount = Number((principalAmount + interestAmount).toFixed(2));
    } else {
      principalAmount = Math.max(0, Number((targetMonthly - interestAmount).toFixed(2)));
      if (principalAmount > balance) principalAmount = Number(balance.toFixed(2));
      amount = Number((principalAmount + interestAmount).toFixed(2));
    }

    balance = Math.max(0, Number((balance - principalAmount).toFixed(2)));
    totalInterest = Number((totalInterest + interestAmount).toFixed(2));
    totalRepayment = Number((totalRepayment + amount).toFixed(2));

    const prev = existingByNumber.get(i);
    quotas.push({
      id: prev?.id || `q_${baseTs}_${i}`,
      quotaNumber: i,
      dueDate,
      amount,
      principalAmount,
      interestAmount,
      remainingBalance: balance,
      isPaid: Boolean(prev?.isPaid),
      ...(prev?.paidDate ? { paidDate: prev.paidDate } : {}),
      ...(prev?.paymentTxId ? { paymentTxId: prev.paymentTxId } : {})
    });

    if (balance <= 0 && i < n) {
      break;
    }
  }

  return {
    quotas,
    monthlyQuota: targetMonthly,
    totalInterest,
    totalRepayment
  };
}

export function allocateLoanPayment(params: {
  amount: number;
  principal: number;
  remainingPrincipal: number;
  apr: number;
  ratePeriod?: LoanRatePeriod;
  calcMethod?: LoanCalcMethod;
  quotas?: LoanQuota[];
  paymentDate?: string;
  paymentTxId?: string;
}): {
  principalPaid: number;
  interestPaid: number;
  paidQuotaIds: string[];
  updatedQuotas?: LoanQuota[];
} {
  const amt = Math.max(0, Number(params.amount) || 0);
  const remPrin = Math.max(0, Number(params.remainingPrincipal) || 0);
  if (amt <= 0) {
    return { principalPaid: 0, interestPaid: 0, paidQuotaIds: [], updatedQuotas: params.quotas };
  }

  const ratePeriod = params.ratePeriod || 'annual';
  const calcMethod = params.calcMethod || 'amortized';
  const quotas = params.quotas ? [...params.quotas] : [];
  const unpaidQuotas = quotas.filter(q => !q.isPaid);
  const today = (params.paymentDate || new Date().toISOString().split('T')[0]).slice(0, 20);

  if (unpaidQuotas.length > 0) {
    let remainingPayment = amt;
    let totalPrinPaid = 0;
    let totalIntPaid = 0;
    const matchedIds: string[] = [];
    const updatedQuotasMap = new Map<string, LoanQuota>(quotas.map(q => [q.id, { ...q }]));

    for (const q of unpaidQuotas) {
      if (remainingPayment <= 0.009) break;
      const qPaid = Math.max(0, Number(q.paidAmount) || 0);
      const qRem = Math.max(0, Number((q.amount - qPaid).toFixed(2)));
      if (qRem <= 0) continue;

      const paymentOnThisQuota = Math.min(remainingPayment, qRem);
      const qPaidInt = Math.max(0, Number(q.paidInterestAmount) || 0);
      const qRemInt = Math.max(0, Number((q.interestAmount - qPaidInt).toFixed(2)));
      const intForQuota = Math.min(paymentOnThisQuota, qRemInt);
      const prinForQuota = Math.max(0, Number((paymentOnThisQuota - intForQuota).toFixed(2)));

      totalPrinPaid = Number((totalPrinPaid + prinForQuota).toFixed(2));
      totalIntPaid = Number((totalIntPaid + intForQuota).toFixed(2));
      matchedIds.push(q.id);

      const newPaidAmt = Number((qPaid + paymentOnThisQuota).toFixed(2));
      const newPaidInt = Number((qPaidInt + intForQuota).toFixed(2));
      const newPaidPrin = Number(((Number(q.paidPrincipalAmount) || 0) + prinForQuota).toFixed(2));
      const isNowPaid = newPaidAmt >= q.amount - 0.50;

      updatedQuotasMap.set(q.id, {
        ...q,
        isPaid: isNowPaid,
        paidAmount: isNowPaid ? q.amount : newPaidAmt,
        paidInterestAmount: newPaidInt,
        paidPrincipalAmount: newPaidPrin,
        paidDate: today,
        ...(params.paymentTxId ? { paymentTxId: params.paymentTxId } : {})
      });

      remainingPayment = Number((remainingPayment - paymentOnThisQuota).toFixed(2));
    }

    if (remainingPayment > 0.01) {
      totalPrinPaid = Number((totalPrinPaid + remainingPayment).toFixed(2));
    }
    const finalPrin = Math.min(remPrin, totalPrinPaid);

    return {
      principalPaid: Number(finalPrin.toFixed(2)),
      interestPaid: Number(totalIntPaid.toFixed(2)),
      paidQuotaIds: matchedIds,
      updatedQuotas: Array.from(updatedQuotasMap.values())
    };
  }

  // Fallback when loan has no generated quotas schedule yet: compute 1 period's interest from rate
  const monthlyRate = getMonthlyInterestRate(params.apr, ratePeriod);
  const interestBase = calcMethod === 'flat' ? Math.max(0, Number(params.principal) || remPrin) : remPrin;
  const periodInterest = Number((interestBase * monthlyRate).toFixed(2));
  const interestPaid = Math.min(amt, periodInterest);
  const principalPaid = Math.min(remPrin, Math.max(0, Number((amt - interestPaid).toFixed(2))));

  return {
    principalPaid: Number(principalPaid.toFixed(2)),
    interestPaid: Number(interestPaid.toFixed(2)),
    paidQuotaIds: [],
    updatedQuotas: quotas
  };
}

export function reverseLoanPaymentOnQuotas(
  quotas: LoanQuota[],
  paidQuotaIds?: string[],
  paymentTxId?: string
): LoanQuota[] {
  const idSet = new Set(paidQuotaIds || []);
  return quotas.map(q => {
    const matched = idSet.has(q.id) || (Boolean(paymentTxId) && q.paymentTxId === paymentTxId);
    if (!matched) return q;
    const reset: LoanQuota = {
      id: q.id,
      quotaNumber: q.quotaNumber,
      dueDate: q.dueDate,
      amount: q.amount,
      principalAmount: q.principalAmount,
      interestAmount: q.interestAmount,
      remainingBalance: q.remainingBalance,
      isPaid: false
    };
    return reset;
  });
}

// ============================================================================
// Credit Card Billing Cycle Engine
// ============================================================================

export interface CreditCardCycleInfo {
  cycleKey: string; // YYYY-MM (cutoff month)
  startDate: string; // YYYY-MM-DD
  cutoffDate: string; // YYYY-MM-DD
  dueDate: string | null; // YYYY-MM-DD
  cutoffDay: number;
  dueDay: number | null;
  label: string; // e.g. "Nov 2026"
  periodLabel: string; // e.g. "Oct 16 – Nov 15"
  daysUntilCutoff: number;
  daysUntilDue: number | null;
  status: 'open' | 'closed' | 'upcoming';
  isPastDue: boolean;
}

export function getTodayIsoLocal(referenceDate: Date = new Date()): string {
  const y = referenceDate.getFullYear();
  const m = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const d = String(referenceDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDayOfMonth(value?: string | number | null): number | null {
  if (typeof value === 'number') {
    const n = Math.floor(value);
    return n >= 1 && n <= 31 ? n : null;
  }
  const raw = String(value || '').trim();
  if (!raw) return null;

  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const day = Number(isoMatch[3]);
    return day >= 1 && day <= 31 ? day : null;
  }

  const slashMatch = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const day = p1 > 12 ? p1 : p2 > 12 ? p2 : p1;
    return day >= 1 && day <= 31 ? day : null;
  }

  const numMatch = raw.match(/\b([1-9]|[12]\d|3[01])\b/);
  if (numMatch) {
    const day = Number(numMatch[1]);
    return day >= 1 && day <= 31 ? day : null;
  }

  return null;
}

export function buildClampedIsoDate(year: number, monthIndex0: number, day: number): string {
  const anchor = new Date(year, monthIndex0, 1);
  const y = anchor.getFullYear();
  const m0 = anchor.getMonth();
  const daysInMonth = new Date(y, m0 + 1, 0).getDate();
  const clampedDay = Math.min(Math.max(1, Math.floor(day)), daysInMonth);
  return `${y}-${String(m0 + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const parts = (isoDate || '').slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) {
    return getTodayIsoLocal();
  }
  const d = new Date(parts[0], parts[1] - 1, parts[2] + days);
  return getTodayIsoLocal(d);
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const parts = (monthKey || '').slice(0, 7).split('-').map(Number);
  const now = new Date();
  const y = parts.length === 2 && !isNaN(parts[0]) ? parts[0] : now.getFullYear();
  const m0 = parts.length === 2 && !isNaN(parts[1]) ? parts[1] - 1 : now.getMonth();
  const shifted = new Date(y, m0 + deltaMonths, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}`;
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const p1 = (fromIso || '').slice(0, 10).split('-').map(Number);
  const p2 = (toIso || '').slice(0, 10).split('-').map(Number);
  if (p1.length !== 3 || p2.length !== 3 || p1.some(isNaN) || p2.some(isNaN)) return 0;
  const t1 = Date.UTC(p1[0], p1[1] - 1, p1[2]);
  const t2 = Date.UTC(p2[0], p2[1] - 1, p2[2]);
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

export function formatShortIsoDate(isoDate?: string | null, lang: Language = 'en'): string {
  if (!isoDate) return '';
  const parts = isoDate.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(getLocale(lang), { month: 'short', day: 'numeric' });
}

export function formatMonthKeyLabel(monthKey: string, lang: Language = 'en'): string {
  const parts = (monthKey || '').slice(0, 7).split('-').map(Number);
  if (parts.length !== 2 || parts.some(isNaN)) return monthKey;
  const d = new Date(parts[0], parts[1] - 1, 1);
  return capitalizeFirst(d.toLocaleDateString(getLocale(lang), { month: 'short', year: 'numeric' }));
}

export function getCreditCardCycleForMonth(
  cutoffDay: number,
  dueDay: number | null,
  cycleMonthKey: string,
  referenceDate: Date = new Date(),
  lang: Language = 'en'
): CreditCardCycleInfo {
  const cleanCutoffDay = Math.min(31, Math.max(1, Math.floor(cutoffDay)));
  const cleanDueDay = dueDay !== null ? Math.min(31, Math.max(1, Math.floor(dueDay))) : null;

  const parts = (cycleMonthKey || '').slice(0, 7).split('-').map(Number);
  const y = parts.length === 2 && !isNaN(parts[0]) ? parts[0] : referenceDate.getFullYear();
  const m0 = parts.length === 2 && !isNaN(parts[1]) ? parts[1] - 1 : referenceDate.getMonth();
  const normalizedKey = `${y}-${String(m0 + 1).padStart(2, '0')}`;

  const cutoffDate = buildClampedIsoDate(y, m0, cleanCutoffDay);
  const prevCutoffDate = buildClampedIsoDate(y, m0 - 1, cleanCutoffDay);
  const startDate = addDaysToIsoDate(prevCutoffDate, 1);

  let dueDate: string | null = null;
  if (cleanDueDay !== null) {
    // If due day is on or before cutoff day (e.g. cutoff 15, due 5), payment is due the month AFTER cutoff.
    // If due day is strictly after cutoff day (e.g. cutoff 5, due 25), payment is due the SAME month as cutoff.
    dueDate =
      cleanDueDay <= cleanCutoffDay
        ? buildClampedIsoDate(y, m0 + 1, cleanDueDay)
        : buildClampedIsoDate(y, m0, cleanDueDay);
  }

  const todayIso = getTodayIsoLocal(referenceDate);
  const daysUntilCutoff = diffDaysIso(todayIso, cutoffDate);
  const daysUntilDue = dueDate ? diffDaysIso(todayIso, dueDate) : null;

  let status: CreditCardCycleInfo['status'] = 'open';
  if (todayIso < startDate) {
    status = 'upcoming';
  } else if (todayIso > cutoffDate) {
    status = 'closed';
  }

  return {
    cycleKey: normalizedKey,
    startDate,
    cutoffDate,
    dueDate,
    cutoffDay: cleanCutoffDay,
    dueDay: cleanDueDay,
    label: formatMonthKeyLabel(normalizedKey, lang),
    periodLabel: `${formatShortIsoDate(startDate, lang)} – ${formatShortIsoDate(cutoffDate, lang)}`,
    daysUntilCutoff,
    daysUntilDue,
    status,
    isPastDue: Boolean(dueDate && todayIso > dueDate)
  };
}

export function getActiveCreditCardCycleKey(cutoffDay: number, referenceDate: Date = new Date()): string {
  const cleanCutoffDay = Math.min(31, Math.max(1, Math.floor(cutoffDay)));
  const y = referenceDate.getFullYear();
  const m0 = referenceDate.getMonth();
  const todayIso = getTodayIsoLocal(referenceDate);
  const thisMonthKey = `${y}-${String(m0 + 1).padStart(2, '0')}`;
  const cutoffThisMonth = buildClampedIsoDate(y, m0, cleanCutoffDay);

  return todayIso <= cutoffThisMonth ? thisMonthKey : shiftMonthKey(thisMonthKey, 1);
}

export function getTransactionCreditCardCycleKey(
  txDate: string,
  cutoffDay: number | null,
  explicitCycle?: string | null
): string {
  if (explicitCycle && /^\d{4}-\d{2}$/.test(explicitCycle.trim())) {
    return explicitCycle.trim();
  }
  const cleanDate = (txDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return getTodayIsoLocal().slice(0, 7);
  }
  if (!cutoffDay || cutoffDay < 1 || cutoffDay > 31) {
    return cleanDate.slice(0, 7);
  }

  const [y, m] = cleanDate.split('-').map(Number);
  const monthKey = `${y}-${String(m).padStart(2, '0')}`;
  const cutoffInTxMonth = buildClampedIsoDate(y, m - 1, cutoffDay);

  return cleanDate <= cutoffInTxMonth ? monthKey : shiftMonthKey(monthKey, 1);
}

export function getRecentCreditCardCycles(
  cutoffDay: number,
  dueDay: number | null,
  centerMonthKey?: string,
  pastCount = 8,
  futureCount = 2,
  referenceDate: Date = new Date(),
  lang: Language = 'en'
): CreditCardCycleInfo[] {
  const baseKey =
    centerMonthKey && /^\d{4}-\d{2}$/.test(centerMonthKey)
      ? centerMonthKey
      : getActiveCreditCardCycleKey(cutoffDay, referenceDate);

  const list: CreditCardCycleInfo[] = [];
  for (let offset = futureCount; offset >= -pastCount; offset--) {
    const key = shiftMonthKey(baseKey, offset);
    list.push(getCreditCardCycleForMonth(cutoffDay, dueDay, key, referenceDate, lang));
  }
  return list;
}

export interface CleanTransactionDisplay {
  displayTitle: string;
  displayNotes: string;
  isDebtPayment: boolean;
}

/**
 * Strips auto-generated redundant phrasing (e.g. "Transfer: A -> B", "Payment: Card",
 * "Internal transfer from A to B") when account badges already show From -> To.
 */
export function getCleanTransactionDisplay(
  tx: {
    title?: string;
    notes?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
  },
  fromAccount?: { accountType?: string; name?: string; category?: string } | null,
  toAccount?: { accountType?: string; name?: string; category?: string } | null,
  lang: Language = 'en'
): CleanTransactionDisplay {
  const rawTitle = (tx.title || '').trim();
  const rawNotes = (tx.notes || '').trim();
  const isDebtPayment = Boolean(
    tx.isLoanPayment || toAccount?.accountType === 'credit_card' || toAccount?.accountType === 'loan'
  );
  const debtLabel =
    toAccount?.accountType === 'loan' || fromAccount?.accountType === 'loan'
      ? lang === 'es'
        ? 'Pago de Préstamo'
        : 'Loan Payment'
      : lang === 'es'
      ? 'Pago de Tarjeta'
      : 'Card Payment';

  const redundantTransferTitle =
    /^(?:transfer\s*:|transferencia\s*:|payment\s*[:-]|pago\s*(?:de\s*)?(?:tarjeta|pr[eé]stamo)\s*[:-]|internal\s+transfer\b|transferencia\s+interna\b|self\s+transfer$|transferencia\s+propia$)/i;
  const redundantPaymentTitle = /^(?:payment\s*[:-]|pago\s*(?:de\s*)?(?:tarjeta|pr[eé]stamo)\s*[:-])/i;

  let displayTitle = rawTitle;
  if (tx.isTransfer) {
    if (!rawTitle || redundantTransferTitle.test(rawTitle)) {
      displayTitle = isDebtPayment
        ? debtLabel
        : lang === 'es'
        ? 'Transferencia Propia'
        : 'Self Transfer';
    }
  } else if (tx.isLoanPayment) {
    if (!rawTitle || redundantPaymentTitle.test(rawTitle)) {
      displayTitle = debtLabel;
    }
  }

  const normalizedNotes = rawNotes.toLowerCase();
  const isRedundantNote =
    !rawNotes ||
    /^internal\s+transfer\s+from\s+/i.test(rawNotes) ||
    /^transferencia\s+interna\s+de\s+/i.test(rawNotes) ||
    normalizedNotes === rawTitle.toLowerCase() ||
    normalizedNotes === displayTitle.toLowerCase();

  return {
    displayTitle: displayTitle || (lang === 'es' ? 'Transacción' : 'Transaction'),
    displayNotes: isRedundantNote ? '' : rawNotes,
    isDebtPayment
  };
}

/**
 * Checks whether a transaction represents a debt or credit card payment (either a transfer to a credit card/loan,
 * or an explicit loan/card payment).
 */
export function isDebtPaymentTransfer(
  tx: {
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    budgetId?: string;
    transferToBudgetId?: string;
    type?: string;
    category?: string;
  },
  budgets: Array<{ id: string; accountType?: string; name?: string; category?: string }>
): boolean {
  if (Boolean(tx.isLoanPayment)) return true;
  if (!tx.isTransfer) return false;
  if (!tx.transferToBudgetId) return false;
  const target = budgets.find(b => b.id === tx.transferToBudgetId);
  return target?.accountType === 'credit_card' || target?.accountType === 'loan';
}

/**
 * Checks whether a transfer is a pure internal move between liquid bank/debit accounts (neither side is a debt account).
 */
export function isPureInternalTransfer(
  tx: {
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    budgetId?: string;
    transferToBudgetId?: string;
    type?: string;
    category?: string;
  },
  budgets: Array<{ id: string; accountType?: string; name?: string; category?: string }>
): boolean {
  if (!tx.isTransfer) return false;
  return !isDebtPaymentTransfer(tx, budgets);
}

/**
 * Returns true if the transaction is a real financial expense / cash outflow:
 * - Direct expenses (type === 'expense' and not an internal transfer)
 * - Transfers to pay loans or credit cards (debt service outflow)
 * - Direct loan or card payments (isLoanPayment === true)
 * Excludes pure internal self-transfers between liquid bank accounts.
 */
export function isRealExpenseTransaction(
  tx: {
    type?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    budgetId?: string;
    transferToBudgetId?: string;
    category?: string;
  },
  budgets: Array<{ id: string; accountType?: string; name?: string; category?: string }>
): boolean {
  if (isDebtPaymentTransfer(tx, budgets)) return true;
  if (tx.isTransfer) return false;
  return tx.type === 'expense';
}

/**
 * Returns the effective spending category for an expense or debt payment.
 */
export function getTransactionExpenseCategory(
  tx: {
    category?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    budgetId?: string;
    transferToBudgetId?: string;
  },
  budgets: Array<{ id: string; accountType?: string; name?: string; category?: string }>
): string {
  if (isDebtPaymentTransfer(tx, budgets)) {
    const target = budgets.find(b => b.id === tx.transferToBudgetId);
    if (target) {
      if (target.accountType === 'loan') {
        return target.name || target.category || 'Loan Payment';
      }
      if (target.accountType === 'credit_card') {
        return target.name || target.category || 'Card Payment';
      }
    }
    const source = budgets.find(b => b.id === tx.budgetId);
    if (source && (source.accountType === 'loan' || source.accountType === 'credit_card')) {
      return source.name || source.category || 'Debt Payment';
    }
    return tx.category && tx.category !== 'Transfer' ? tx.category : 'Debt Payment';
  }
  return tx.category || 'Other';
}


export interface CardInstallment {
  id: string;
  title: string;
  totalAmount: number;
  termMonths: number;
  monthsPaid: number;
  monthlyQuota: number;
  startDate: string; // YYYY-MM-DD
  chargeDay?: number; // 1..31
  isActive: boolean;
  notes?: string;
}

// ============================================================================
// Layer 2: Credit Card Soft Caps, Golden Cutoff Rule & Installments/Diferidos
// ============================================================================

export type SoftCapLevel = 'none' | 'safe' | 'warning' | 'critical';

export interface SoftCapEvaluation {
  hasSoftCap: boolean;
  softCap: number;
  cycleSpent: number;
  pct: number;
  level: SoftCapLevel;
  remainingToCap: number;
  label: string;
}

export function evaluateCreditCardSoftCap(
  cycleSpent: number,
  softCap?: number,
  lang: Language = 'en'
): SoftCapEvaluation {
  const cap = Math.max(0, Number(softCap) || 0);
  const spent = Math.max(0, Number(cycleSpent) || 0);
  if (cap <= 0) {
    return {
      hasSoftCap: false,
      softCap: 0,
      cycleSpent: spent,
      pct: 0,
      level: 'none',
      remainingToCap: 0,
      label: ''
    };
  }
  const pct = Math.round((spent / cap) * 100);
  const remainingToCap = Number((cap - spent).toFixed(2));
  let level: SoftCapLevel = 'safe';
  let label = lang === 'es' ? `${pct}% de tope personal` : `${pct}% of personal cap`;
  if (pct >= 90) {
    level = 'critical';
    label =
      pct >= 100
        ? lang === 'es'
          ? `Tope excedido (${pct}%)`
          : `Cap exceeded (${pct}%)`
        : lang === 'es'
        ? `Alerta crítica (${pct}% ≥ 90%)`
        : `Critical alert (${pct}% ≥ 90%)`;
  } else if (pct >= 75) {
    level = 'warning';
    label = lang === 'es' ? `Precaución (${pct}% ≥ 75%)` : `Caution (${pct}% ≥ 75%)`;
  }
  return {
    hasSoftCap: true,
    softCap: cap,
    cycleSpent: spent,
    pct,
    level,
    remainingToCap,
    label
  };
}

export interface GoldenRuleAdvisory {
  status: 'good' | 'neutral' | 'avoid';
  daysUntilCutoff: number;
  headline: string;
  detail: string;
}

export function getCreditCardGoldenRuleStatus(
  cutoffDay: number,
  dueDay: number | null,
  referenceDate: Date = new Date(),
  lang: Language = 'en'
): GoldenRuleAdvisory {
  const activeKey = getActiveCreditCardCycleKey(cutoffDay, referenceDate);
  const info = getCreditCardCycleForMonth(cutoffDay, dueDay, activeKey, referenceDate, lang);
  const days = Math.max(0, info.daysUntilCutoff);

  if (days >= 15) {
    return {
      status: 'good',
      daysUntilCutoff: days,
      headline:
        lang === 'es'
          ? `Hoy es buen momento para usarla (corta en ${days} días)`
          : `Good time to use this card (cutoff in ${days} days)`,
      detail:
        lang === 'es'
          ? 'Obtendrás el máximo financiamiento sin intereses hasta el próximo mes.'
          : 'You get maximum interest-free grace period until next billing month.'
    };
  }
  if (days <= 5) {
    return {
      status: 'avoid',
      daysUntilCutoff: days,
      headline:
        lang === 'es'
          ? days === 0
            ? 'Evita usarla hoy (corta hoy — el pago te tocará este mismo ciclo)'
            : `Evita usarla hoy (corta en ${days} ${days === 1 ? 'día' : 'días'} — el pago te tocará este mismo mes)`
          : days === 0
          ? 'Avoid using today (cuts off today — due this cycle)'
          : `Avoid using today (cutoff in ${days} ${days === 1 ? 'day' : 'days'} — due this month)`,
      detail:
        lang === 'es'
          ? 'Espera pasar la fecha de corte para ganar ~30 días adicionales de financiamiento.'
          : 'Wait until after the cutoff date to gain ~30 extra days before payment is due.'
    };
  }
  return {
    status: 'neutral',
    daysUntilCutoff: days,
    headline: lang === 'es' ? `Corta en ${days} días` : `Cuts off in ${days} days`,
    detail:
      lang === 'es'
        ? `Fecha de corte: ${formatShortIsoDate(info.cutoffDate, lang)}${info.dueDate ? ` • Pago ${formatShortIsoDate(info.dueDate, lang)}` : ''}`
        : `Cutoff date: ${formatShortIsoDate(info.cutoffDate, lang)}${info.dueDate ? ` • Due ${formatShortIsoDate(info.dueDate, lang)}` : ''}`
  };
}

export function calculateCardInstallmentsSummary(installments?: CardInstallment[]): {
  activeCount: number;
  monthlyQuotaTotal: number;
  remainingCommittedTotal: number;
} {
  if (!installments || installments.length === 0) {
    return { activeCount: 0, monthlyQuotaTotal: 0, remainingCommittedTotal: 0 };
  }
  let activeCount = 0;
  let monthlyQuotaTotal = 0;
  let remainingCommittedTotal = 0;

  for (const inst of installments) {
    if (!inst.isActive) continue;
    const remMonths = Math.max(0, (Number(inst.termMonths) || 0) - (Number(inst.monthsPaid) || 0));
    if (remMonths <= 0) continue;
    const quota = Math.max(0, Number(inst.monthlyQuota) || 0);
    activeCount += 1;
    monthlyQuotaTotal += quota;
    remainingCommittedTotal += quota * remMonths;
  }

  return {
    activeCount,
    monthlyQuotaTotal: Number(monthlyQuotaTotal.toFixed(2)),
    remainingCommittedTotal: Number(remainingCommittedTotal.toFixed(2))
  };
}

// ============================================================================
// Smart Bank Transfer Similarity & Auto-Pairing Engine
// ============================================================================

const TRANSFER_KEYWORD_RE =
  /\b(?:transfer(?:encia)?|transf|traspaso|ach|lbtr|wire|interbanc|enviad[ao]|recibid[ao]|pago\s*(?:de\s*)?(?:tarjeta|tc|pr[eé]stamo|cuota|m[ií]nimo|contado)?|abono|payment|pay\s+thank\s+you)\b/i;

function daysBetweenIsoDates(d1?: string, d2?: string): number {
  const t1 = Date.parse((d1 || '').slice(0, 10));
  const t2 = Date.parse((d2 || '').slice(0, 10));
  if (isNaN(t1) || isNaN(t2)) return 999;
  return Math.abs(t1 - t2) / (1000 * 60 * 60 * 24);
}

function isLiquidAccountType(accountType?: string): boolean {
  return accountType === 'bank_account' || accountType === 'debit_account';
}

function isDebtAccountType(accountType?: string): boolean {
  return accountType === 'credit_card' || accountType === 'loan';
}

function titleMentionsAccount(
  title: string | undefined,
  account?: { name?: string; category?: string } | null
): boolean {
  if (!title || !account) return false;
  const hay = title.toLowerCase();
  const candidates = [account.name, account.category]
    .filter(Boolean)
    .map(s => String(s).trim().toLowerCase())
    .filter(s => s.length >= 3);
  for (const label of candidates) {
    if (hay.includes(label)) return true;
    const words = label.split(/\s+/).filter(w => w.length >= 4);
    if (words.some(w => hay.includes(w))) return true;
  }
  return false;
}

export interface SimilarCandidateResult<T = any> {
  tx: T;
  isSuggested: boolean;
  score: number;
  days: number;
  diff: number;
  reasons: string[];
}

/**
 * Ranks potential counterpart transactions for a selected primary transaction
 * (works both for unlinked entries and existing transfers that may have a duplicate mirror entry).
 */
export function findSimilarCandidatesForTransaction<
  T extends {
    id: string;
    title?: string;
    amount: number;
    type?: string;
    category?: string;
    date?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
  },
  B extends { id: string; name?: string; category?: string; accountType?: string }
>(primaryTx: T, transactions: T[], budgets: B[], lang: Language = 'en'): SimilarCandidateResult<T>[] {
  const primaryAmt = Math.abs(Number(primaryTx.amount) || 0);
  const primaryDate = primaryTx.date || '';
  const budgetById: Record<string, B> = {};
  budgets.forEach(b => {
    budgetById[b.id] = b;
  });

  const primaryAcc = primaryTx.budgetId ? budgetById[primaryTx.budgetId] : undefined;
  const primaryDestAcc = primaryTx.transferToBudgetId ? budgetById[primaryTx.transferToBudgetId] : undefined;

  return transactions
    .filter(t => {
      if (t.id === primaryTx.id) return false;

      if (primaryTx.isTransfer) {
        // When primary is already a transfer, allow pairing with an unlinked mirror entry
        // in the destination or source account (or a partial transfer), but skip unrelated transfers
        if (t.isTransfer && t.budgetId && t.transferToBudgetId) {
          const isSameOrMirrorPair =
            (t.budgetId === primaryTx.budgetId && t.transferToBudgetId === primaryTx.transferToBudgetId) ||
            (t.budgetId === primaryTx.transferToBudgetId && t.transferToBudgetId === primaryTx.budgetId);
          if (!isSameOrMirrorPair) return false;
        }
        return true;
      }

      // If primary is unlinked: skip complete transfers unless it connects to primary's account
      if (t.isTransfer && t.budgetId && t.transferToBudgetId) {
        if (
          primaryTx.budgetId &&
          t.budgetId !== primaryTx.budgetId &&
          t.transferToBudgetId !== primaryTx.budgetId
        ) {
          return false;
        }
      }

      // Usually counterparty is in a different account
      if (primaryTx.budgetId && t.budgetId && t.budgetId === primaryTx.budgetId && !t.isTransfer) {
        return false;
      }
      return true;
    })
    .map(t => {
      const amt = Math.abs(Number(t.amount) || 0);
      const diff = Math.abs(amt - primaryAmt);
      const days = daysBetweenIsoDates(t.date, primaryDate);
      const oppositeType = t.type !== primaryTx.type;
      const exactAmount = diff <= 0.01 && primaryAmt > 0;
      const closeAmount = diff <= Math.max(1, primaryAmt * 0.02);
      const closeDate = days <= 5;
      const candAcc = t.budgetId ? budgetById[t.budgetId] : undefined;

      const liquidDebtPair =
        (isLiquidAccountType(primaryAcc?.accountType) && isDebtAccountType(candAcc?.accountType)) ||
        (isLiquidAccountType(candAcc?.accountType) && isDebtAccountType(primaryAcc?.accountType));

      const mirrorOfExistingTransfer = Boolean(
        primaryTx.isTransfer &&
          ((primaryTx.transferToBudgetId && t.budgetId === primaryTx.transferToBudgetId) ||
            (primaryTx.budgetId && t.budgetId === primaryTx.budgetId && t.type === 'expense'))
      );

      const keywordSignal =
        TRANSFER_KEYWORD_RE.test(primaryTx.title || '') ||
        TRANSFER_KEYWORD_RE.test(t.title || '') ||
        Boolean(primaryTx.isLoanPayment) ||
        Boolean(t.isLoanPayment);

      const crossMention =
        titleMentionsAccount(primaryTx.title, candAcc) ||
        titleMentionsAccount(t.title, primaryAcc) ||
        titleMentionsAccount(t.title, primaryDestAcc);

      const isSuggested =
        closeAmount &&
        closeDate &&
        (oppositeType || mirrorOfExistingTransfer || liquidDebtPair || Boolean(t.isTransfer));

      const reasons: string[] = [];
      if (exactAmount) reasons.push(lang === 'es' ? 'Monto exacto' : 'Exact amount');
      else if (closeAmount) reasons.push(lang === 'es' ? '~Monto' : '~Amount');
      if (days <= 0.5) reasons.push(lang === 'es' ? 'Mismo día' : 'Same day');
      else if (days <= 5) reasons.push(lang === 'es' ? `${Math.round(days)}d de diferencia` : `${Math.round(days)}d apart`);
      if (mirrorOfExistingTransfer) reasons.push(lang === 'es' ? 'Registro espejo' : 'Mirror entry');
      if (liquidDebtPair) reasons.push(lang === 'es' ? 'Banco → Tarjeta/Préstamo' : 'Bank → Card/Loan');
      if (crossMention) reasons.push(lang === 'es' ? 'Menciona banco' : 'Mentions bank');

      const score =
        (isSuggested ? 100 : 0) +
        (exactAmount ? 50 : closeAmount ? 30 : 0) +
        (oppositeType ? 25 : 0) +
        (mirrorOfExistingTransfer ? 35 : 0) +
        (liquidDebtPair ? 20 : 0) +
        (crossMention ? 20 : 0) +
        (keywordSignal ? 10 : 0) +
        (days <= 7 ? Math.max(0, 25 - days * 3) : 0);

      return { tx: t, isSuggested, score, days, diff, reasons };
    })
    .sort((a, b) => b.score - a.score || (b.tx.date || '').localeCompare(a.tx.date || ''));
}

export interface TransferMatchCandidate<T = any> {
  id: string;
  primaryTx: T;
  partnerTx: T;
  fromBudgetId: string;
  toBudgetId: string;
  amount: number;
  date: string;
  title: string;
  confidence: 'exact' | 'high' | 'possible';
  score: number;
  reasons: string[];
}

/**
 * Scans the entire transaction ledger and finds best 1-to-1 similar transfer pairs
 * across accounts (both existing transfers with unattached mirror entries and
 * unlinked opposing transfer pairs) so they can be attached & merged cleanly.
 */
export function findSimilarTransferPairs<
  T extends {
    id: string;
    title?: string;
    amount: number;
    type?: string;
    category?: string;
    date?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
  },
  B extends { id: string; name?: string; category?: string; accountType?: string }
>(transactions: T[], budgets: B[], lang: Language = 'en'): TransferMatchCandidate<T>[] {
  if (budgets.length < 2 || transactions.length < 2) return [];

  const budgetById: Record<string, B> = {};
  budgets.forEach(b => {
    budgetById[b.id] = b;
  });

  const activeTxs = transactions.filter(
    t => Math.abs(Number(t.amount) || 0) > 0
  );

  const candidates: TransferMatchCandidate<T>[] = [];

  const inferBudgetFromTitle = (title?: string, excludeId?: string): string => {
    if (!title) return '';
    const match = budgets.find(b => b.id !== excludeId && titleMentionsAccount(title, b));
    return match?.id || '';
  };

  for (let i = 0; i < activeTxs.length; i++) {
    const a = activeTxs[i];
    const amtA = Math.abs(Number(a.amount) || 0);

    for (let j = i + 1; j < activeTxs.length; j++) {
      const b = activeTxs[j];
      const amtB = Math.abs(Number(b.amount) || 0);

      // Must be within 1% or $0.50
      const diff = Math.abs(amtA - amtB);
      const maxTol = Math.max(0.5, Math.max(amtA, amtB) * 0.01);
      if (diff > maxTol) continue;

      // Must be within 5 days
      const days = daysBetweenIsoDates(a.date, b.date);
      if (days > 5) continue;

      const aCompleteTransfer = Boolean(a.isTransfer && a.budgetId && a.transferToBudgetId);
      const bCompleteTransfer = Boolean(b.isTransfer && b.budgetId && b.transferToBudgetId);

      // Avoid merging two separate complete transfers unless they are true duplicates/mirrors within 2 days & exact amount
      if (aCompleteTransfer && bCompleteTransfer) {
        const isExactDuplicateOrMirror =
          diff <= 0.01 &&
          days <= 2 &&
          ((a.budgetId === b.budgetId && a.transferToBudgetId === b.transferToBudgetId) ||
            (a.budgetId === b.transferToBudgetId && a.transferToBudgetId === b.budgetId));
        if (!isExactDuplicateOrMirror) continue;
      }

      const accA = a.budgetId ? budgetById[a.budgetId] : undefined;
      const accB = b.budgetId ? budgetById[b.budgetId] : undefined;

      let primaryTx: T = a;
      let partnerTx: T = b;
      let fromBudgetId = '';
      let toBudgetId = '';

      if (a.isTransfer || b.isTransfer) {
        const tr = a.isTransfer ? a : b;
        const other = a.isTransfer ? b : a;
        primaryTx = tr;
        partnerTx = other;

        if (tr.budgetId && tr.transferToBudgetId && tr.budgetId !== tr.transferToBudgetId) {
          // Verify `other` relates to either endpoint of `tr`
          const relatesToEndpoint =
            !other.budgetId ||
            other.budgetId === tr.transferToBudgetId ||
            (other.budgetId === tr.budgetId && other.type === 'expense') ||
            (other.isTransfer &&
              ((other.budgetId === tr.budgetId && other.transferToBudgetId === tr.transferToBudgetId) ||
                (other.budgetId === tr.transferToBudgetId && other.transferToBudgetId === tr.budgetId)));
          if (!relatesToEndpoint) continue;
          fromBudgetId = tr.budgetId;
          toBudgetId = tr.transferToBudgetId;
        } else {
          // Partial transfer without full endpoints
          if (other.type === 'income' && other.budgetId && tr.budgetId !== other.budgetId) {
            fromBudgetId = tr.budgetId || inferBudgetFromTitle(tr.title, other.budgetId);
            toBudgetId = other.budgetId;
          } else if (other.type === 'expense' && other.budgetId && tr.budgetId !== other.budgetId) {
            fromBudgetId = other.budgetId;
            toBudgetId = tr.budgetId || inferBudgetFromTitle(other.title, other.budgetId);
          }
        }
      } else {
        // Neither is marked as transfer yet
        if (a.budgetId && b.budgetId && a.budgetId === b.budgetId) continue;

        const oppositeType = a.type !== b.type;
        const oneLiquidOneDebt =
          (isLiquidAccountType(accA?.accountType) && isDebtAccountType(accB?.accountType)) ||
          (isLiquidAccountType(accB?.accountType) && isDebtAccountType(accA?.accountType));
        const hasKeyword =
          TRANSFER_KEYWORD_RE.test(a.title || '') ||
          TRANSFER_KEYWORD_RE.test(b.title || '') ||
          TRANSFER_KEYWORD_RE.test(a.category || '') ||
          TRANSFER_KEYWORD_RE.test(b.category || '') ||
          Boolean(a.isLoanPayment) ||
          Boolean(b.isLoanPayment);
        const crossMention = titleMentionsAccount(a.title, accB) || titleMentionsAccount(b.title, accA);

        const validSignal =
          (oppositeType && Boolean(a.budgetId && b.budgetId)) ||
          (oneLiquidOneDebt && (oppositeType || hasKeyword)) ||
          (hasKeyword && Boolean(a.budgetId && b.budgetId)) ||
          crossMention;

        if (!validSignal) continue;

        if (a.type === 'expense' && b.type === 'income') {
          primaryTx = a;
          partnerTx = b;
          fromBudgetId = a.budgetId || inferBudgetFromTitle(a.title, b.budgetId);
          toBudgetId = b.budgetId || inferBudgetFromTitle(b.title, a.budgetId);
        } else if (b.type === 'expense' && a.type === 'income') {
          primaryTx = b;
          partnerTx = a;
          fromBudgetId = b.budgetId || inferBudgetFromTitle(b.title, a.budgetId);
          toBudgetId = a.budgetId || inferBudgetFromTitle(a.title, b.budgetId);
        } else if (isLiquidAccountType(accA?.accountType) && isDebtAccountType(accB?.accountType)) {
          primaryTx = a;
          partnerTx = b;
          fromBudgetId = a.budgetId || '';
          toBudgetId = b.budgetId || '';
        } else if (isLiquidAccountType(accB?.accountType) && isDebtAccountType(accA?.accountType)) {
          primaryTx = b;
          partnerTx = a;
          fromBudgetId = b.budgetId || '';
          toBudgetId = a.budgetId || '';
        } else {
          // Both same type & liquid: use keyword hints like "enviado" vs "recibido" or title mention
          const aLooksOutgoing = /\b(?:enviad[ao]|sent|out|hacia|to\b|pago|payment)\b/i.test(a.title || '');
          const bLooksOutgoing = /\b(?:enviad[ao]|sent|out|hacia|to\b|pago|payment)\b/i.test(b.title || '');
          if (bLooksOutgoing && !aLooksOutgoing) {
            primaryTx = b;
            partnerTx = a;
            fromBudgetId = b.budgetId || '';
            toBudgetId = a.budgetId || '';
          } else {
            primaryTx = a;
            partnerTx = b;
            fromBudgetId = a.budgetId || '';
            toBudgetId = b.budgetId || '';
          }
        }
      }

      if (!fromBudgetId || !toBudgetId || fromBudgetId === toBudgetId) continue;

      const fromAcc = budgetById[fromBudgetId];
      const toAcc = budgetById[toBudgetId];
      const exactAmt = diff <= 0.01;
      const oppositeTypes = primaryTx.type !== partnerTx.type;
      const isDebtPair = isDebtAccountType(toAcc?.accountType);
      const hasKeyword =
        TRANSFER_KEYWORD_RE.test(primaryTx.title || '') ||
        TRANSFER_KEYWORD_RE.test(partnerTx.title || '') ||
        Boolean(primaryTx.isLoanPayment) ||
        Boolean(partnerTx.isLoanPayment);
      const crossMention =
        titleMentionsAccount(primaryTx.title, toAcc) || titleMentionsAccount(partnerTx.title, fromAcc);

      const reasons: string[] = [];
      if (exactAmt) reasons.push(lang === 'es' ? 'Monto exacto' : 'Exact amount');
      else reasons.push(lang === 'es' ? '~Monto' : '~Amount');
      if (days <= 0.5) reasons.push(lang === 'es' ? 'Mismo día' : 'Same day');
      else reasons.push(lang === 'es' ? `${Math.round(days)}d de diferencia` : `${Math.round(days)}d apart`);
      if (primaryTx.isTransfer) reasons.push(lang === 'es' ? 'Espejo de transferencia' : 'Mirror of transfer');
      if (isDebtPair) {
        reasons.push(
          toAcc?.accountType === 'loan'
            ? lang === 'es'
              ? 'Banco → Préstamo'
              : 'Bank → Loan'
            : lang === 'es'
            ? 'Banco → Tarjeta'
            : 'Bank → Card'
        );
      } else {
        reasons.push(lang === 'es' ? 'Banco ↔ Banco' : 'Bank ↔ Bank');
      }
      if (crossMention) reasons.push(lang === 'es' ? 'Coincidencia de cuenta' : 'Account name match');

      let score = 0;
      score += exactAmt ? 50 : 25;
      score += days <= 0.5 ? 40 : days <= 2 ? 28 : 14;
      score += primaryTx.isTransfer ? 30 : 0;
      score += oppositeTypes ? 25 : 0;
      score += isDebtPair ? 15 : 0;
      score += hasKeyword ? 15 : 0;
      score += crossMention ? 20 : 0;

      const confidence: TransferMatchCandidate['confidence'] =
        exactAmt && days <= 2 && (oppositeTypes || Boolean(primaryTx.isTransfer) || isDebtPair)
          ? 'exact'
          : score >= 105
          ? 'high'
          : 'possible';

      candidates.push({
        id: `${primaryTx.id}__${partnerTx.id}`,
        primaryTx,
        partnerTx,
        fromBudgetId,
        toBudgetId,
        amount: Math.abs(Number(primaryTx.amount) || amtA),
        date: primaryTx.date || partnerTx.date || '',
        title:
          primaryTx.title ||
          partnerTx.title ||
          (isDebtPair
            ? lang === 'es'
              ? 'Pago de Deuda'
              : 'Debt Payment'
            : lang === 'es'
            ? 'Transferencia Bancaria'
            : 'Bank Transfer'),
        confidence,
        score,
        reasons
      });
    }
  }

  // Greedy 1-to-1 optimal pairing so no transaction is used twice
  candidates.sort((x, y) => y.score - x.score || (y.date || '').localeCompare(x.date || ''));
  const usedIds = new Set<string>();
  const matched: TransferMatchCandidate<T>[] = [];

  for (const cand of candidates) {
    if (usedIds.has(cand.primaryTx.id) || usedIds.has(cand.partnerTx.id)) continue;
    usedIds.add(cand.primaryTx.id);
    usedIds.add(cand.partnerTx.id);
    matched.push(cand);
  }

  return matched;
}

// ============================================================================
// Liquid Account & Credit Card Multi-Cycle Carryover Reconciliation Helpers
// ============================================================================

export interface AccountLike {
  id: string;
  name?: string;
  category?: string;
  accountType?: string;
  accountBalance?: number;
  openingBalance?: number;
  balanceAnchorDate?: string;
  actualUsedAmount?: number;
  cutoffDate?: string;
  trackingStartCycle?: string;
}

export function shouldRouteTransactionToOpeningBalance(
  tx: { date?: string; alreadyIncludedInAnchor?: boolean },
  account?: Pick<AccountLike, 'accountType' | 'balanceAnchorDate'> | null
): boolean {
  if (!account) return false;
  if (account.accountType !== 'bank_account' && account.accountType !== 'debit_account') {
    return false;
  }
  const cleanAnchor = (account.balanceAnchorDate || '').trim().slice(0, 10);
  const cleanTxDate = (tx.date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanAnchor) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanTxDate)) {
    return false;
  }
  if (cleanTxDate < cleanAnchor) return true;
  if (cleanTxDate === cleanAnchor && Boolean(tx.alreadyIncludedInAnchor)) return true;
  return false;
}

export function isTransactionPreCardAnchor(
  tx: { date?: string; alreadyIncludedInAnchor?: boolean; statementCycle?: string },
  account?: Pick<AccountLike, 'accountType' | 'balanceAnchorDate' | 'cutoffDate'> | null
): boolean {
  if (!account || account.accountType !== 'credit_card') {
    return false;
  }
  const cleanAnchor = (account.balanceAnchorDate || '').trim().slice(0, 10);
  const cleanTxDate = (tx.date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanAnchor) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanTxDate)) {
    return false;
  }
  if (cleanTxDate < cleanAnchor) return true;
  if (cleanTxDate === cleanAnchor) {
    if (Boolean(tx.alreadyIncludedInAnchor)) return true;
    const cutoffDay = parseDayOfMonth(account.cutoffDate);
    if (cutoffDay) {
      const txCycleKey = getTransactionCreditCardCycleKey(cleanTxDate, cutoffDay, tx.statementCycle);
      const txCycleInfo = getCreditCardCycleForMonth(cutoffDay, null, txCycleKey);
      if (txCycleInfo.cutoffDate <= cleanAnchor) return true;
    }
  }
  return false;
}

export interface LiquidAccountLedgerSummary<T = any> {
  openingBalance: number;
  currentBalance: number;
  anchorDate: string | null;
  allTimeInflows: number;
  allTimeOutflows: number;
  allTimeLedgerNet: number;
  expectedBalance: number;
  drift: number;
  hasDrift: boolean;
  orphanCategoryCount: number;
  matchedTxs: T[];
}

export function doesTransactionBelongToAccountDirect(
  tx: { budgetId?: string; category?: string; isTransfer?: boolean },
  account: Pick<AccountLike, 'id' | 'name' | 'category'>
): boolean {
  if (tx.isTransfer) return false;
  if (tx.budgetId) return tx.budgetId === account.id;
  const txCat = (tx.category || '').trim().toLowerCase();
  if (!txCat) return false;
  const accName = (account.name || '').trim().toLowerCase();
  const accCat = (account.category || '').trim().toLowerCase();
  return (accName !== '' && txCat === accName) || (accCat !== '' && txCat === accCat);
}

export function calculateLiquidAccountLedgerSummary<
  T extends {
    id?: string;
    date?: string;
    amount: number;
    type?: string;
    category?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
  }
>(account: AccountLike, transactions: T[]): LiquidAccountLedgerSummary<T> {
  const matchedTxs = transactions
    .filter(t => {
      if (t.isTransfer) {
        return t.budgetId === account.id || t.transferToBudgetId === account.id;
      }
      return doesTransactionBelongToAccountDirect(t, account);
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  let inflows = 0;
  let outflows = 0;
  let orphanCategoryCount = 0;

  for (const t of matchedTxs) {
    const amt = Math.abs(Number(t.amount) || 0);
    if (!t.isTransfer && !t.budgetId) {
      orphanCategoryCount += 1;
    }
    if (t.isTransfer) {
      if (t.transferToBudgetId === account.id) {
        inflows += amt;
      }
      if (t.budgetId === account.id) {
        outflows += amt;
      }
    } else if (t.type === 'income') {
      inflows += amt;
    } else {
      outflows += amt;
    }
  }

  const openingBalance = Number((Number(account.openingBalance) || 0).toFixed(2));
  const currentBalance = Number((Number(account.accountBalance) || 0).toFixed(2));
  const allTimeInflows = Number(inflows.toFixed(2));
  const allTimeOutflows = Number(outflows.toFixed(2));
  const allTimeLedgerNet = Number((inflows - outflows).toFixed(2));
  const expectedBalance = Number((openingBalance + allTimeLedgerNet).toFixed(2));
  const drift = Number((currentBalance - expectedBalance).toFixed(2));
  const hasDrift = Math.abs(drift) > 0.01;

  const anchorDate =
    account.balanceAnchorDate && /^\d{4}-\d{2}-\d{2}$/.test(account.balanceAnchorDate.trim().slice(0, 10))
      ? account.balanceAnchorDate.trim().slice(0, 10)
      : null;

  return {
    openingBalance,
    currentBalance,
    anchorDate,
    allTimeInflows,
    allTimeOutflows,
    allTimeLedgerNet,
    expectedBalance,
    drift,
    hasDrift,
    orphanCategoryCount,
    matchedTxs
  };
}

export interface CreditCardCycleSummary<T = any> {
  openingDebt: number;
  explicitOpeningDebt: number;
  usedBalance: number;
  allTimeCharges: number;
  allTimePayments: number;
  trackedCharges: number;
  trackedPayments: number;
  trackedLedgerDiff: number;
  trackingStartCycle: string | null;
  anchorDate: string | null;
  isPreTrackingCycle: boolean;
  isPreAnchorCycle: boolean;
  preAnchorExcludedCountInCycle: number;
  paymentsSettlingPreStartInTrackedWindow: number;
  suggestedTrackingStartCycle: string | null;
  allTimeChargesCount: number;
  allTimeLedgerNetDebt: number;
  flatLedgerNetDebt: number;
  trackedCreditsTotal: number;
  unbackedPriorPaymentsTotal: number;
  hasLedgerDrift: boolean;
  untrackedPriorDebt: number;
  unregisteredFirstCycleShortfall: number;
  unregisteredFirstCycleKey: string | null;
  // Real-world statement progression for cycle K:
  previousStatementBalance: number;
  priorCyclesCharges: number;
  priorCyclesPayments: number;
  priorUnpaidAtCycleStart: number;
  priorUnpaidRemaining: number;
  priorCreditCarryover: number;
  paymentsAppliedToPrior: number;
  paymentsMadeInWindowTotal: number;
  paymentsMadeInWindowCount: number;
  paymentsInWindowForCurrentTotal: number;
  cycleChargesTotal: number;
  cycleCreditsTotal: number;
  unrecordedBalanceDiff: number;
  currentCycleUnlistedAdjustment: number;
  statementBalanceAtCutoff: number;
  cyclePaymentsTotal: number;
  postCutoffPaymentsTotal: number;
  remainingStatementDue: number;
  gracePaymentsTotal: number;
  cycleOwnNetRemaining: number;
  totalCycleBalanceDue: number;
  cardChargesInCycle: T[];
  cardCreditsInCycle: T[];
  cardPaymentsInCycle: T[];
  cardPaymentsMadeInWindow: T[];
  postCutoffPaymentsForCycle: T[];
  postCutoffPaymentsTowardDue: T[];
}

export function isCreditCardRefundOrCashbackTx(tx: {
  title?: string;
  category?: string;
}): boolean {
  const rawLabel = `${tx.title || ''} ${tx.category || ''}`;
  return /\b(?:cashback|cash\s*back|reembolso|devoluci[oó]n|refund|nota\s+de\s+cr[eé]dito|revers[aeo]|reversi[oó]n|credit\s+memo|bonificaci[oó]n|anulaci[oó]n|descuento|ajuste|reward|puntos|exoneraci[oó]n|chargeback)\b/i.test(
    rawLabel
  );
}

export function isCreditCardBillPaymentLabel(tx: {
  title?: string;
  category?: string;
}): boolean {
  const cat = (tx.category || '').trim().toLowerCase();
  if (
    cat === 'debt payment' ||
    cat === 'credit card payment' ||
    cat === 'card payment' ||
    cat === 'pago tarjeta' ||
    cat === 'pago tc' ||
    cat === 'transfer' ||
    cat === 'transferencia'
  ) {
    return true;
  }
  const rawLabel = `${tx.title || ''} ${tx.category || ''}`;
  return /\b(?:pagos?|pag\.|recibo\s+de\s+pago|payments?|abonos?|transferencias?|transfers?|autopay|bill\s*pay|dep[oó]sito|ach|lbtr|pagado|pago\s+ib|su\s+pago)\b/i.test(
    rawLabel
  );
}

export function isCreditCardPaymentTx(
  tx: {
    title?: string;
    category?: string;
    type?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
  },
  card: AccountLike
): boolean {
  if (tx.isTransfer) {
    return tx.transferToBudgetId === card.id;
  }
  if (!doesTransactionBelongToAccountDirect(tx, card)) return false;
  if (isCreditCardRefundOrCashbackTx(tx)) return false;
  if (tx.isLoanPayment) return true;
  if (tx.type === 'income') {
    return isCreditCardBillPaymentLabel(tx);
  }
  return false;
}

/**
 * Resolves which billing cycle a credit card payment settles:
 * Payments made during cycle window K (e.g. Oct 26 - Nov 25) settle the cycle BEFORE it (K - 1,
 * e.g. Sep 26 - Oct 25), unless an explicit statementCycle differing from the date window is set.
 */
export function getCreditCardPaymentAppliedCycleKey(
  txDate: string,
  cutoffDay: number | null,
  explicitCycle?: string | null
): string {
  const dateWindowKey = getTransactionCreditCardCycleKey(txDate, cutoffDay);
  const cleanExplicit =
    explicitCycle && /^\d{4}-\d{2}$/.test(explicitCycle.trim()) ? explicitCycle.trim() : '';
  if (cleanExplicit && cleanExplicit < dateWindowKey) {
    return cleanExplicit;
  }
  return shiftMonthKey(dateWindowKey, -1);
}

/**
 * Returns the billing cycle key to associate with a credit card transaction for display & filtering:
 * - Bill payments are assigned to the cycle they settle (previous cycle by default).
 * - Purchases, fees, cashback, and refunds are assigned to their own billing cycle.
 */
export function getCreditCardTransactionDisplayCycleKey(
  tx: {
    date?: string;
    title?: string;
    category?: string;
    type?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    statementCycle?: string;
  },
  card: AccountLike,
  cutoffDay: number | null
): string {
  if (isCreditCardPaymentTx(tx, card)) {
    return getCreditCardPaymentAppliedCycleKey(tx.date || '', cutoffDay, tx.statementCycle);
  }
  return getTransactionCreditCardCycleKey(tx.date || '', cutoffDay, tx.statementCycle);
}

export function calculateCreditCardCycleSummary<
  T extends {
    id?: string;
    date?: string;
    title?: string;
    amount: number;
    type?: string;
    category?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    statementCycle?: string;
    alreadyIncludedInAnchor?: boolean;
  }
>(
  card: AccountLike,
  cycleInfo: CreditCardCycleInfo | null,
  transactions: T[]
): CreditCardCycleSummary<T> {
  const trackingStartCycle =
    card.trackingStartCycle && /^\d{4}-\d{2}$/.test(card.trackingStartCycle.trim())
      ? card.trackingStartCycle.trim()
      : null;
  const anchorDate =
    card.balanceAnchorDate && /^\d{4}-\d{2}-\d{2}$/.test(card.balanceAnchorDate.trim().slice(0, 10))
      ? card.balanceAnchorDate.trim().slice(0, 10)
      : null;
  const hasExplicitOpening =
    card.openingBalance !== undefined &&
    card.openingBalance !== null &&
    (Number(card.openingBalance) > 0 || anchorDate !== null || Boolean(trackingStartCycle));
  const explicitOpeningDebt = Math.max(0, Number((Number(card.openingBalance) || 0).toFixed(2)));
  const usedBalance = Math.max(0, Number((Number(card.actualUsedAmount) || 0).toFixed(2)));
  const isPreTrackingCycle = Boolean(
    trackingStartCycle && cycleInfo && cycleInfo.cycleKey < trackingStartCycle
  );
  const isPreAnchorCycle = Boolean(
    anchorDate && cycleInfo && cycleInfo.cutoffDate <= anchorDate
  );
  const isHistoricalCycle = isPreTrackingCycle || isPreAnchorCycle;

  let allTimeCharges = 0;
  let allTimePayments = 0;
  let trackedCharges = 0;
  let trackedCredits = 0;
  let trackedPayments = 0;
  let paymentsSettlingPreStartInTrackedWindow = 0;
  let allTimeChargesCount = 0;
  let preAnchorExcludedCountInCycle = 0;

  let priorCyclesCharges = 0;
  let priorCyclesCredits = 0;
  let priorPaymentsBeforeWindow = 0;
  let paymentsInWindowForPrior = 0;
  let paymentsInWindowForCurrent = 0;
  let postCutoffPaymentsForCycleSum = 0;

  const resolvedCutoffDay = cycleInfo?.cutoffDay ?? parseDayOfMonth(card.cutoffDate);
  const chargesByCycle: Record<string, number> = {};
  const trackedChargesByCycle: Record<string, number> = {};
  const paymentsAppliedByCycle: Record<string, number> = {};
  const trackedPaymentsAppliedByCycle: Record<string, number> = {};
  const paymentsAppliedBeforeKByCycle: Record<string, number> = {};

  const cardChargesInCycle: T[] = [];
  const cardCreditsInCycle: T[] = [];
  const cardPaymentsInCycle: T[] = [];
  const cardPaymentsMadeInWindow: T[] = [];
  const postCutoffPaymentsForCycle: T[] = [];

  for (const t of transactions) {
    const amt = Math.abs(Number(t.amount) || 0);
    if (amt <= 0) continue;

    let isCardCharge = false;
    let isCardPayment = false;
    let isCardCredit = false;

    if (t.isTransfer) {
      if (t.budgetId === card.id) isCardCharge = true;
      if (t.transferToBudgetId === card.id) isCardPayment = true;
    } else if (doesTransactionBelongToAccountDirect(t, card)) {
      if (isCreditCardPaymentTx(t, card)) {
        isCardPayment = true;
      } else if (t.type === 'income') {
        isCardCredit = true;
      } else {
        isCardCharge = true;
      }
    }

    if (!isCardCharge && !isCardPayment && !isCardCredit) continue;

    const isPreAnchor = isTransactionPreCardAnchor(t, card);

    if (isCardCharge) {
      allTimeCharges += amt;
      allTimeChargesCount += 1;
      if (!isPreAnchor) {
        const chargeKey = getTransactionCreditCardCycleKey(t.date || '', resolvedCutoffDay, t.statementCycle);
        chargesByCycle[chargeKey] = (chargesByCycle[chargeKey] || 0) + amt;
        if (!trackingStartCycle || chargeKey >= trackingStartCycle) {
          trackedCharges += amt;
          trackedChargesByCycle[chargeKey] = (trackedChargesByCycle[chargeKey] || 0) + amt;
        }
      }
    } else if (isCardCredit) {
      allTimeCharges -= amt;
      if (!isPreAnchor) {
        const creditKey = getTransactionCreditCardCycleKey(t.date || '', resolvedCutoffDay, t.statementCycle);
        chargesByCycle[creditKey] = (chargesByCycle[creditKey] || 0) - amt;
        if (!trackingStartCycle || creditKey >= trackingStartCycle) {
          trackedCharges -= amt;
          trackedCredits += amt;
          trackedChargesByCycle[creditKey] = (trackedChargesByCycle[creditKey] || 0) - amt;
        }
      }
    } else if (isCardPayment) {
      allTimePayments += amt;
      const dateWindowKeyAll = getTransactionCreditCardCycleKey(t.date || '', resolvedCutoffDay);
      const appliedKeyAll = getCreditCardPaymentAppliedCycleKey(t.date || '', resolvedCutoffDay, t.statementCycle);
      paymentsAppliedByCycle[appliedKeyAll] = (paymentsAppliedByCycle[appliedKeyAll] || 0) + amt;
      const inTrackedPeriod =
        !trackingStartCycle ||
        isPreAnchor ||
        dateWindowKeyAll >= trackingStartCycle ||
        appliedKeyAll >= trackingStartCycle;
      if (inTrackedPeriod) {
        trackedPayments += amt;
        trackedPaymentsAppliedByCycle[appliedKeyAll] =
          (trackedPaymentsAppliedByCycle[appliedKeyAll] || 0) + amt;
        if (trackingStartCycle && appliedKeyAll < trackingStartCycle && !isPreAnchor) {
          paymentsSettlingPreStartInTrackedWindow += amt;
        }
      }
    }

    if (!cycleInfo) continue;

    if (isCardCharge) {
      const txCycleKey = getTransactionCreditCardCycleKey(
        t.date || '',
        cycleInfo.cutoffDay,
        t.statementCycle
      );
      if (txCycleKey === cycleInfo.cycleKey) {
        if (!isHistoricalCycle && isPreAnchor) {
          preAnchorExcludedCountInCycle += 1;
        } else {
          cardChargesInCycle.push(t);
        }
      } else if (
        !isHistoricalCycle &&
        !isPreAnchor &&
        txCycleKey < cycleInfo.cycleKey &&
        (!trackingStartCycle || txCycleKey >= trackingStartCycle)
      ) {
        priorCyclesCharges += amt;
      }
    }

    if (isCardCredit) {
      const txCycleKey = getTransactionCreditCardCycleKey(
        t.date || '',
        cycleInfo.cutoffDay,
        t.statementCycle
      );
      if (txCycleKey === cycleInfo.cycleKey) {
        if (!isHistoricalCycle && isPreAnchor) {
          preAnchorExcludedCountInCycle += 1;
        } else {
          cardCreditsInCycle.push(t);
        }
      } else if (
        !isHistoricalCycle &&
        !isPreAnchor &&
        txCycleKey < cycleInfo.cycleKey &&
        (!trackingStartCycle || txCycleKey >= trackingStartCycle)
      ) {
        priorCyclesCredits += amt;
      }
    }

    if (isCardPayment) {
      const dateWindowKey = getTransactionCreditCardCycleKey(t.date || '', cycleInfo.cutoffDay);
      const appliedCycleKey = getCreditCardPaymentAppliedCycleKey(
        t.date || '',
        cycleInfo.cutoffDay,
        t.statementCycle
      );

      if (dateWindowKey === cycleInfo.cycleKey) {
        cardPaymentsMadeInWindow.push(t);
      }

      if (appliedCycleKey === cycleInfo.cycleKey) {
        cardPaymentsInCycle.push(t);
        if (dateWindowKey > cycleInfo.cycleKey) {
          postCutoffPaymentsForCycleSum += amt;
          postCutoffPaymentsForCycle.push(t);
        } else if (
          !isHistoricalCycle &&
          dateWindowKey === cycleInfo.cycleKey &&
          (!trackingStartCycle ||
            isPreAnchor ||
            dateWindowKey >= trackingStartCycle ||
            appliedCycleKey >= trackingStartCycle)
        ) {
          paymentsInWindowForCurrent += amt;
        }
      } else if (
        !isHistoricalCycle &&
        appliedCycleKey < cycleInfo.cycleKey &&
        (!trackingStartCycle ||
          isPreAnchor ||
          dateWindowKey >= trackingStartCycle ||
          appliedCycleKey >= trackingStartCycle)
      ) {
        if (dateWindowKey < cycleInfo.cycleKey) {
          priorPaymentsBeforeWindow += amt;
          paymentsAppliedBeforeKByCycle[appliedCycleKey] =
            (paymentsAppliedBeforeKByCycle[appliedCycleKey] || 0) + amt;
        } else if (dateWindowKey === cycleInfo.cycleKey) {
          paymentsInWindowForPrior += amt;
        }
      }
    }
  }

  const cleanAllTimeCharges = Number(allTimeCharges.toFixed(2));
  const cleanAllTimePayments = Number(allTimePayments.toFixed(2));
  const cleanTrackedCharges = Number(trackedCharges.toFixed(2));
  const cleanTrackedPayments = Number(trackedPayments.toFixed(2));
  const cleanPaymentsSettlingPreStart = Number(paymentsSettlingPreStartInTrackedWindow.toFixed(2));

  // Roll credit card debt cycle-by-cycle. Overpayments (and payments when an explicit opening
  // balance / anchor date is configured) carry forward as a credit into subsequent cycles.
  // Only payments settling an unregistered prior cycle with no opening balance and zero debt
  // are prevented from discounting newer charges.
  const trackedCycleKeys = Array.from(
    new Set([
      ...Object.keys(trackedChargesByCycle),
      ...Object.keys(trackedPaymentsAppliedByCycle)
    ])
  ).sort();

  const allowOverpaymentCarryover = hasExplicitOpening;
  let runningRolledDebt = explicitOpeningDebt;
  let unbackedPriorPaymentsSum = 0;
  for (const k of trackedCycleKeys) {
    const cNetCharges = trackedChargesByCycle[k] || 0;
    const cPayments = trackedPaymentsAppliedByCycle[k] || 0;
    const debtBeforePayment = Number((runningRolledDebt + cNetCharges).toFixed(2));
    if (allowOverpaymentCarryover || runningRolledDebt < -0.01 || debtBeforePayment > 0.01) {
      runningRolledDebt = Number((debtBeforePayment - cPayments).toFixed(2));
    } else {
      const positiveDebtBeforePayment = Math.max(0, debtBeforePayment);
      const overflow = Math.max(0, Number((cPayments - positiveDebtBeforePayment).toFixed(2)));
      unbackedPriorPaymentsSum += overflow;
      runningRolledDebt = Math.max(0, Number((positiveDebtBeforePayment - cPayments).toFixed(2)));
    }
  }

  const flatLedgerNetDebt = Math.max(
    0,
    Number((explicitOpeningDebt + cleanTrackedCharges - cleanTrackedPayments).toFixed(2))
  );
  const allTimeLedgerNetDebt = Math.max(0, Number(runningRolledDebt.toFixed(2)));
  const trackedCreditsTotal = Number(trackedCredits.toFixed(2));
  const unbackedPriorPaymentsTotal = Number(unbackedPriorPaymentsSum.toFixed(2));
  const trackedLedgerDiff = Number((allTimeLedgerNetDebt - explicitOpeningDebt).toFixed(2));
  const unrecordedBalanceDiff = Math.max(
    0,
    Number((usedBalance - allTimeLedgerNetDebt).toFixed(2))
  );

  const impliedPriorDebt = Math.max(
    0,
    Number((usedBalance - trackedLedgerDiff).toFixed(2))
  );
  const effectiveOpeningDebt = hasExplicitOpening ? explicitOpeningDebt : impliedPriorDebt;
  const untrackedPriorDebt = !hasExplicitOpening && unrecordedBalanceDiff > 0 ? unrecordedBalanceDiff : 0;

  const hasLedgerDrift = Math.abs(usedBalance - allTimeLedgerNetDebt) > 0.01;

  // Detect unregistered prior cycle charges & suggest the first complete cycle boundary
  let unregisteredFirstCycleShortfall = 0;
  let unregisteredFirstCycleKey: string | null = null;
  let suggestedTrackingStartCycle: string | null = null;

  if (!trackingStartCycle) {
    const allCycleKeys = Array.from(
      new Set([...Object.keys(chargesByCycle), ...Object.keys(paymentsAppliedByCycle)])
    ).sort();
    let cumCharges = 0;
    let cumPayments = 0;
    let maxRawShortfall = 0;
    let lastShortfallKey: string | null = null;
    for (const k of allCycleKeys) {
      cumCharges += chargesByCycle[k] || 0;
      cumPayments += paymentsAppliedByCycle[k] || 0;
      const diffShortfall = Number((cumPayments - cumCharges).toFixed(2));
      if (diffShortfall > maxRawShortfall + 0.01) {
        maxRawShortfall = diffShortfall;
        lastShortfallKey = k;
      }
    }
    if (lastShortfallKey) {
      suggestedTrackingStartCycle = shiftMonthKey(lastShortfallKey, 1);
    }
    if (effectiveOpeningDebt <= 0.01 && maxRawShortfall > 0) {
      unregisteredFirstCycleShortfall = maxRawShortfall;
      unregisteredFirstCycleKey = lastShortfallKey;
    }
  } else if (effectiveOpeningDebt + 0.01 < cleanPaymentsSettlingPreStart) {
    unregisteredFirstCycleShortfall = Number(
      (cleanPaymentsSettlingPreStart - effectiveOpeningDebt).toFixed(2)
    );
    unregisteredFirstCycleKey = shiftMonthKey(trackingStartCycle, -1);
  }

  const cleanPriorCharges = Number((priorCyclesCharges - priorCyclesCredits).toFixed(2));
  const cleanPriorPaymentsBeforeWindow = Number(priorPaymentsBeforeWindow.toFixed(2));
  const cleanPaymentsInWindowForPrior = Number(paymentsInWindowForPrior.toFixed(2));
  const cleanPaymentsInWindowForCurrent = Number(paymentsInWindowForCurrent.toFixed(2));
  const cleanPostCutoffPayments = Number(postCutoffPaymentsForCycleSum.toFixed(2));

  const cycleChargesTotal = Number(
    cardChargesInCycle.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0).toFixed(2)
  );
  const cycleCreditsTotal = Number(
    cardCreditsInCycle.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0).toFixed(2)
  );
  const cyclePaymentsTotal = Number(
    cardPaymentsInCycle.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0).toFixed(2)
  );
  const preTrackingWindowPayments = Number(
    cardPaymentsMadeInWindow.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0).toFixed(2)
  );

  if (isHistoricalCycle) {
    const netPreCharges = Math.max(0, Number((cycleChargesTotal - cycleCreditsTotal).toFixed(2)));
    const remainingPre = Math.max(0, Number((netPreCharges - cyclePaymentsTotal).toFixed(2)));
    return {
      openingDebt: effectiveOpeningDebt,
      explicitOpeningDebt,
      usedBalance,
      allTimeCharges: cleanAllTimeCharges,
      allTimePayments: cleanAllTimePayments,
      trackedCharges: cleanTrackedCharges,
      trackedPayments: cleanTrackedPayments,
      trackedLedgerDiff,
      trackingStartCycle,
      anchorDate,
      isPreTrackingCycle,
      isPreAnchorCycle,
      preAnchorExcludedCountInCycle,
      paymentsSettlingPreStartInTrackedWindow: cleanPaymentsSettlingPreStart,
      suggestedTrackingStartCycle,
      allTimeChargesCount,
      allTimeLedgerNetDebt,
      flatLedgerNetDebt,
      trackedCreditsTotal,
      unbackedPriorPaymentsTotal,
      hasLedgerDrift,
      untrackedPriorDebt,
      unregisteredFirstCycleShortfall,
      unregisteredFirstCycleKey,
      previousStatementBalance: 0,
      priorCyclesCharges: 0,
      priorCyclesPayments: 0,
      priorUnpaidAtCycleStart: 0,
      priorUnpaidRemaining: 0,
      priorCreditCarryover: 0,
      paymentsAppliedToPrior: 0,
      paymentsMadeInWindowTotal: preTrackingWindowPayments,
      paymentsMadeInWindowCount: cardPaymentsMadeInWindow.length,
      paymentsInWindowForCurrentTotal: 0,
      cycleChargesTotal,
      cycleCreditsTotal,
      unrecordedBalanceDiff,
      currentCycleUnlistedAdjustment: 0,
      statementBalanceAtCutoff: netPreCharges,
      cyclePaymentsTotal,
      postCutoffPaymentsTotal: cleanPostCutoffPayments,
      remainingStatementDue: remainingPre,
      gracePaymentsTotal: 0,
      cycleOwnNetRemaining: remainingPre,
      totalCycleBalanceDue: remainingPre,
      cardChargesInCycle,
      cardCreditsInCycle,
      cardPaymentsInCycle,
      cardPaymentsMadeInWindow,
      postCutoffPaymentsForCycle,
      postCutoffPaymentsTowardDue: []
    };
  }

  // 1. Closing statement balance of cycle K-1 (rolled cycle-by-cycle from explicitOpeningDebt only;
  // never treat unrecorded balance used differences like overdraft fees as unpaid prior-cycle debt).
  // Preserve negative balances as credit carryover into cycle K.
  let runningPrevBal = explicitOpeningDebt;
  if (cycleInfo) {
    const priorCycleKeys = Array.from(
      new Set([
        ...Object.keys(trackedChargesByCycle),
        ...Object.keys(paymentsAppliedBeforeKByCycle)
      ])
    )
      .filter(k => k < cycleInfo.cycleKey)
      .sort();

    for (const k of priorCycleKeys) {
      const cNetCharges = trackedChargesByCycle[k] || 0;
      const cPaymentsBeforeK = paymentsAppliedBeforeKByCycle[k] || 0;
      const debtBeforePayment = Number((runningPrevBal + cNetCharges).toFixed(2));
      if (allowOverpaymentCarryover || runningPrevBal < -0.01 || debtBeforePayment > 0.01) {
        runningPrevBal = Number((debtBeforePayment - cPaymentsBeforeK).toFixed(2));
      } else {
        runningPrevBal = Math.max(
          0,
          Number((Math.max(0, debtBeforePayment) - cPaymentsBeforeK).toFixed(2))
        );
      }
    }
  }
  const previousStatementBalance = Math.max(0, Number(runningPrevBal.toFixed(2)));
  const priorCreditFromEarlierCycles = Math.max(0, Number((-runningPrevBal).toFixed(2)));

  // 2. Apply payments made during cycle K's dates toward K-1's statement balance,
  // carrying any overpayment forward as a credit into cycle K.
  const hasActivityInCycle =
    cardChargesInCycle.length > 0 ||
    cardCreditsInCycle.length > 0 ||
    cardPaymentsMadeInWindow.length > 0 ||
    cardPaymentsInCycle.length > 0;
  const prevCycleInfo = cycleInfo
    ? getCreditCardCycleForMonth(cycleInfo.cutoffDay, cycleInfo.dueDay, shiftMonthKey(cycleInfo.cycleKey, -1))
    : null;
  const isPrevCyclePastDue = Boolean(
    cycleInfo &&
      (cycleInfo.status === 'closed' || (prevCycleInfo?.dueDate ? prevCycleInfo.isPastDue : false))
  );
  const anchorIsInsideThisCycle = Boolean(
    anchorDate &&
      cycleInfo &&
      anchorDate >= cycleInfo.startDate &&
      anchorDate < cycleInfo.cutoffDate
  );

  const rawPriorUnpaid = Math.max(
    0,
    Number((previousStatementBalance - cleanPaymentsInWindowForPrior).toFixed(2))
  );
  // Only carry prior balance as "Ciclo anterior sin pagar" when cycle K actually has uploaded activity,
  // K-1's payment due date has already passed (or K is closed), and the anchor isn't mid-cycle inside K.
  const priorUnpaidRemaining =
    hasActivityInCycle && isPrevCyclePastDue && !anchorIsInsideThisCycle ? rawPriorUnpaid : 0;
  const paymentsAppliedToPrior = Number(
    Math.min(previousStatementBalance, cleanPaymentsInWindowForPrior).toFixed(2)
  );
  const excessInWindowForPrior =
    allowOverpaymentCarryover || previousStatementBalance > 0.01
      ? Math.max(0, Number((cleanPaymentsInWindowForPrior - previousStatementBalance).toFixed(2)))
      : 0;
  const priorCreditCarryover = Number(
    (priorCreditFromEarlierCycles + excessInWindowForPrior).toFixed(2)
  );

  // Attribute an unrecorded difference (e.g. overdraft fee / sobregiro) to the latest cycle with
  // actual uploaded charges ONLY — never fabricate charges on an empty cycle where nothing was uploaded,
  // and never mislabel massive stale multi-cycle balance drift as a current-cycle overdraft.
  const positiveChargeCycleKeys = Object.keys(trackedChargesByCycle)
    .filter(k => (trackedChargesByCycle[k] || 0) > 0.01)
    .sort();
  const latestChargeCycleKey =
    positiveChargeCycleKeys.length > 0
      ? positiveChargeCycleKeys[positiveChargeCycleKeys.length - 1]
      : null;
  const isPlausibleCycleOverdraft =
    cycleChargesTotal > 0.01 &&
    unrecordedBalanceDiff > 0.01 &&
    unrecordedBalanceDiff <= Math.max(1500, cycleChargesTotal * 0.35);
  const currentCycleUnlistedAdjustment =
    cycleInfo &&
    latestChargeCycleKey !== null &&
    cycleInfo.cycleKey === latestChargeCycleKey &&
    isPlausibleCycleOverdraft
      ? unrecordedBalanceDiff
      : 0;

  // 3. Cycle K's own new purchases (minus cycle refunds/cashback and prior credit carryover)
  // + current-cycle overdraft/unlisted charges
  const rawStatementAtCutoff = Number(
    (
      priorUnpaidRemaining +
      cycleChargesTotal -
      cycleCreditsTotal +
      currentCycleUnlistedAdjustment -
      cleanPaymentsInWindowForCurrent -
      priorCreditCarryover
    ).toFixed(2)
  );
  const statementBalanceAtCutoff = Math.max(0, rawStatementAtCutoff);

  // 4. Post-cutoff settlement (payments made in K+1 settling cycle K)
  const remainingStatementDue = Math.max(
    0,
    Number((statementBalanceAtCutoff - cleanPostCutoffPayments).toFixed(2))
  );
  const cycleOwnNetRemaining = Math.max(
    0,
    Number(
      (
        cycleChargesTotal -
        cycleCreditsTotal +
        currentCycleUnlistedAdjustment -
        cyclePaymentsTotal -
        priorCreditCarryover
      ).toFixed(2)
    )
  );

  return {
    openingDebt: effectiveOpeningDebt,
    explicitOpeningDebt,
    usedBalance,
    allTimeCharges: cleanAllTimeCharges,
    allTimePayments: cleanAllTimePayments,
    trackedCharges: cleanTrackedCharges,
    trackedPayments: cleanTrackedPayments,
    trackedLedgerDiff,
    trackingStartCycle,
    anchorDate,
    isPreTrackingCycle: false,
    isPreAnchorCycle: false,
    preAnchorExcludedCountInCycle,
    paymentsSettlingPreStartInTrackedWindow: cleanPaymentsSettlingPreStart,
    suggestedTrackingStartCycle,
    allTimeChargesCount,
    allTimeLedgerNetDebt,
    flatLedgerNetDebt,
    trackedCreditsTotal,
    unbackedPriorPaymentsTotal,
    hasLedgerDrift,
    untrackedPriorDebt,
    unregisteredFirstCycleShortfall,
    unregisteredFirstCycleKey,
    previousStatementBalance,
    priorCyclesCharges: cleanPriorCharges,
    priorCyclesPayments: Number((cleanPriorPaymentsBeforeWindow + cleanPaymentsInWindowForPrior).toFixed(2)),
    priorUnpaidAtCycleStart: previousStatementBalance,
    priorUnpaidRemaining,
    priorCreditCarryover,
    paymentsAppliedToPrior,
    paymentsMadeInWindowTotal: cleanPaymentsInWindowForPrior,
    paymentsMadeInWindowCount: cardPaymentsMadeInWindow.length,
    paymentsInWindowForCurrentTotal: cleanPaymentsInWindowForCurrent,
    cycleChargesTotal,
    cycleCreditsTotal,
    unrecordedBalanceDiff,
    currentCycleUnlistedAdjustment,
    statementBalanceAtCutoff,
    cyclePaymentsTotal,
    postCutoffPaymentsTotal: cleanPostCutoffPayments,
    remainingStatementDue,
    gracePaymentsTotal: 0,
    cycleOwnNetRemaining,
    totalCycleBalanceDue: remainingStatementDue,
    cardChargesInCycle,
    cardCreditsInCycle,
    cardPaymentsInCycle,
    cardPaymentsMadeInWindow,
    postCutoffPaymentsForCycle,
    postCutoffPaymentsTowardDue: []
  };
}

/**
 * Computes today's credit card `actualUsedAmount` starting from an initial balance
 * on `card.balanceAnchorDate` and rolling forward all post-anchor transactions
 * (`tx.date >= balanceAnchorDate`) cycle-by-cycle.
 *
 * If `balanceUsedOnAnchorDate` exceeds `openingBalance`, the difference represents
 * charges/overdraft already accumulated in the anchor cycle before `balanceAnchorDate`
 * and is preserved when rolling post-anchor transactions forward.
 */
export function calculateCreditCardUsedFromAnchor<
  T extends {
    id: string;
    date?: string;
    amount: number;
    type?: string;
    title?: string;
    category?: string;
    budgetId?: string;
    transferToBudgetId?: string;
    isTransfer?: boolean;
    isLoanPayment?: boolean;
    statementCycle?: string;
    alreadyIncludedInAnchor?: boolean;
  }
>(
  card: AccountLike,
  transactions: T[],
  balanceUsedOnAnchorDate?: number
): {
  usedToday: number;
  openingDebt: number;
  anchorCycleBase: number;
  postAnchorNetDelta: number;
  postAnchorSummary: CreditCardCycleSummary<T>;
} {
  const openingDebt = Math.max(0, Number((Number(card.openingBalance) || 0).toFixed(2)));
  const anchorCycleBase =
    balanceUsedOnAnchorDate !== undefined && !isNaN(balanceUsedOnAnchorDate)
      ? Math.max(0, Number((balanceUsedOnAnchorDate - openingDebt).toFixed(2)))
      : 0;
  const effectiveCard: AccountLike = {
    ...card,
    openingBalance: openingDebt
  };
  const postAnchorSummary = calculateCreditCardCycleSummary(effectiveCard, null, transactions);
  const usedToday = Math.max(
    0,
    Number((postAnchorSummary.allTimeLedgerNetDebt + anchorCycleBase).toFixed(2))
  );
  const postAnchorNetDelta = Number(
    (postAnchorSummary.allTimeLedgerNetDebt - openingDebt).toFixed(2)
  );
  return {
    usedToday,
    openingDebt,
    anchorCycleBase,
    postAnchorNetDelta,
    postAnchorSummary
  };
}

// ============================================================================
// Shared Accounts & Transactions Access Helpers
// ============================================================================

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase().slice(0, 100);
}

export function isValidEmailAddress(email: string): boolean {
  const clean = normalizeEmail(email);
  return clean.length >= 3 && clean.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

export function dedupeEmails(emails: Array<string | undefined | null>, maxCount = 15): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const clean = normalizeEmail(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

export function isBudgetShared(b?: { sharedWithEmails?: string[] } | null): boolean {
  return Boolean(b?.sharedWithEmails && b.sharedWithEmails.length > 0);
}

export function isBudgetOwnedByUser(
  b?: { userId?: string } | null,
  uid?: string | null,
  email?: string | null
): boolean {
  if (!b) return false;
  if (uid && b.userId === uid) return true;
  const cleanEmail = normalizeEmail(email);
  if (cleanEmail && normalizeEmail(b.userId) === cleanEmail) return true;
  return false;
}

export function getSharedEmailsForBudget(
  b?: { ownerEmail?: string; userId?: string; sharedWithEmails?: string[] } | null,
  fallbackOwnerEmail?: string | null
): string[] {
  if (!b || !b.sharedWithEmails || b.sharedWithEmails.length === 0) return [];
  const ownerEmail = normalizeEmail(b.ownerEmail) || (b.userId && b.userId.includes('@') ? normalizeEmail(b.userId) : normalizeEmail(fallbackOwnerEmail));
  const collabs = dedupeEmails(b.sharedWithEmails, 15);
  if (collabs.length === 0) return [];
  return dedupeEmails([ownerEmail, ...collabs], 16);
}

export function computeSharedEmailsForTx<
  B extends { id: string; ownerEmail?: string; userId?: string; sharedWithEmails?: string[] }
>(
  tx: { userId?: string; budgetId?: string; transferToBudgetId?: string },
  budgets: B[],
  fallbackOwnerEmail?: string | null
): string[] {
  const combined: string[] = [];
  if (tx.budgetId) {
    const src = budgets.find(b => b.id === tx.budgetId);
    if (src) {
      if (isBudgetShared(src)) {
        combined.push(...getSharedEmailsForBudget(src, fallbackOwnerEmail));
      } else if (tx.userId && src.userId && tx.userId !== src.userId) {
        const ownerEm = normalizeEmail(src.ownerEmail) || (src.userId.includes('@') ? normalizeEmail(src.userId) : normalizeEmail(fallbackOwnerEmail));
        if (ownerEm) combined.push(ownerEm);
      }
    }
  }
  if (tx.transferToBudgetId) {
    const dst = budgets.find(b => b.id === tx.transferToBudgetId);
    if (dst) {
      if (isBudgetShared(dst)) {
        combined.push(...getSharedEmailsForBudget(dst, fallbackOwnerEmail));
      } else if (tx.userId && dst.userId && tx.userId !== dst.userId) {
        const ownerEm = normalizeEmail(dst.ownerEmail) || (dst.userId.includes('@') ? normalizeEmail(dst.userId) : normalizeEmail(fallbackOwnerEmail));
        if (ownerEm) combined.push(ownerEm);
      }
    }
  }
  return dedupeEmails(combined, 16);
}

export function areStringArraysEqualSet(a?: string[], b?: string[]): boolean {
  const setA = new Set(dedupeEmails(a || [], 16));
  const setB = new Set(dedupeEmails(b || [], 16));
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}
