import React, { useState, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Pencil,
  CreditCard,
  Landmark,
  Wallet,
  Building2,
  ArrowRightLeft,
  CheckSquare,
  Square,
  Calendar,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Calculator,
  Clock,
  GripVertical,
  ArrowUpDown,
  Check,
  AlertTriangle,
  Layers,
  Users,
  LogOut
} from 'lucide-react';
import {
  LoanQuota,
  LoanCalcMethod,
  LoanRatePeriod,
  CardInstallment,
  addMonthsToIsoDate,
  calculateCreditCardMonthlyLimit,
  calculateLoanMonthlyQuota,
  getMonthlyInterestRate,
  parseDayOfMonth,
  getActiveCreditCardCycleKey,
  getCreditCardCycleForMonth,
  getRecentCreditCardCycles,
  shiftMonthKey,
  formatShortIsoDate,
  formatMonthKeyLabel,
  evaluateCreditCardSoftCap,
  calculateCardInstallmentsSummary,
  calculateLiquidAccountLedgerSummary,
  calculateCreditCardCycleSummary,
  isBudgetShared,
  isBudgetOwnedByUser
} from '../utils/financeMath';
import { useTranslation } from '../i18n/LanguageContext';

export type { LoanQuota, LoanCalcMethod, LoanRatePeriod, CardInstallment };

export interface BudgetItem {
  id: string;
  name: string;
  amount: number;
  isPaid: boolean;
}

export interface Budget {
  id: string;
  userId: string;
  ownerEmail?: string;
  ownerName?: string;
  sharedWithEmails?: string[];
  name: string;
  category: string;
  description?: string;
  limit: number;
  color: string;
  accountType?: 'standard' | 'credit_card' | 'loan' | 'bank_account' | 'debit_account';
  apr?: number;
  creditLimit?: number;
  overdraftPercentage?: number;
  actualUsedAmount?: number;
  accountBalance?: number;
  openingBalance?: number;
  balanceAnchorDate?: string;
  extraExpenses?: number;
  items?: BudgetItem[];
  loanTermMonths?: number;
  loanStartDate?: string;
  loanCalcMethod?: LoanCalcMethod;
  loanRatePeriod?: LoanRatePeriod;
  monthlyQuota?: number;
  loanQuotas?: LoanQuota[];
  cutoffDate?: string;
  dueDate?: string;
  trackingStartCycle?: string;
  softCap?: number;
  softCapUsd?: number;
  installments?: CardInstallment[];
  order?: number;
}

interface BudgetsPageProps {
  budgets: Budget[];
  transactions: any[];
  allTransactions?: any[];
  currencySymbol?: string;
  selectedMonth?: string;
  currentUserUid?: string;
  currentUserEmail?: string;
  onOpenAddBudget: () => void;
  onOpenEditBudget: (budget: Budget) => void;
  onDeleteBudget: (id: string) => void;
  onLeaveSharedBudget?: (id: string) => Promise<void>;
  onToggleItemPaid: (budgetId: string, itemId: string) => void;
  onOpenRecordPayment?: (budget: Budget) => void;
  onOpenTransfer?: (fromBudget?: Budget) => void;
  onOpenPayLoanQuota?: (loan: Budget, quota: LoanQuota) => void;
  onToggleLoanQuotaPaid?: (budgetId: string, quotaId: string) => void;
  onReconcileLoanPayments?: (budgetId: string) => Promise<void>;
  onAddLoanQuota?: (
    budgetId: string,
    quota: { dueDate: string; amount: number; principalAmount: number; interestAmount: number }
  ) => Promise<void>;
  onDeleteLoanQuota?: (budgetId: string, quotaId: string) => Promise<void>;
  onGenerateLoanQuotas?: (budgetId: string) => Promise<void>;
  onReorderBudget?: (budgetId: string, direction: 'up' | 'down') => void;
  onReorderBudgetToIndex?: (budgetId: string, targetIndex: number) => void | Promise<void>;
  onUpdateCardInstallments?: (budgetId: string, installments: CardInstallment[]) => Promise<void>;
  onRecordCardOverdraftCharge?: (
    budgetId: string,
    amount: number,
    cycleKey?: string,
    clearOpeningBalance?: boolean
  ) => Promise<void>;
}

export default function BudgetsPage({
  budgets,
  transactions,
  allTransactions,
  currencySymbol = '$',
  selectedMonth,
  currentUserUid,
  currentUserEmail,
  onOpenAddBudget,
  onOpenEditBudget,
  onDeleteBudget,
  onLeaveSharedBudget,
  onToggleItemPaid,
  onOpenRecordPayment,
  onOpenTransfer,
  onOpenPayLoanQuota,
  onToggleLoanQuotaPaid,
  onReconcileLoanPayments,
  onAddLoanQuota,
  onDeleteLoanQuota,
  onGenerateLoanQuotas,
  onReorderBudget,
  onReorderBudgetToIndex,
  onUpdateCardInstallments,
  onRecordCardOverdraftCharge
}: BudgetsPageProps) {
  const { t, tCat, language } = useTranslation();
  const [confirmLeaveBudgetId, setConfirmLeaveBudgetId] = useState<string | null>(null);
  const [expandedLoans, setExpandedLoans] = useState<Record<string, boolean>>({});
  const [expandedCardCycles, setExpandedCardCycles] = useState<Record<string, boolean>>({});
  const [expandedLiquidLedgers, setExpandedLiquidLedgers] = useState<Record<string, boolean>>({});
  const [expandedLiquidAllRows, setExpandedLiquidAllRows] = useState<Record<string, boolean>>({});
  const [recalculatingId, setRecalculatingId] = useState<string | null>(null);
  const [cardCycleOverrides, setCardCycleOverrides] = useState<Record<string, string>>({});
  const [isReorganizeMode, setIsReorganizeMode] = useState(false);
  const [draggedBudgetId, setDraggedBudgetId] = useState<string | null>(null);
  const [dragOverBudgetId, setDragOverBudgetId] = useState<string | null>(null);
  const [orderSavedBanner, setOrderSavedBanner] = useState(false);
  const [addingQuotaLoanId, setAddingQuotaLoanId] = useState<string | null>(null);
  const [newQuotaDueDate, setNewQuotaDueDate] = useState('');
  const [newQuotaAmount, setNewQuotaAmount] = useState('');
  const [newQuotaPrincipal, setNewQuotaPrincipal] = useState('');
  const [newQuotaInterest, setNewQuotaInterest] = useState('');

  const triggerOrderSavedFeedback = () => {
    setOrderSavedBanner(true);
    setTimeout(() => setOrderSavedBanner(false), 1800);
  };

  const handleDropOnBudget = async (targetBudgetId: string) => {
    if (!draggedBudgetId || draggedBudgetId === targetBudgetId) {
      setDraggedBudgetId(null);
      setDragOverBudgetId(null);
      return;
    }
    const targetIdx = budgets.findIndex(item => item.id === targetBudgetId);
    setDraggedBudgetId(null);
    setDragOverBudgetId(null);
    if (targetIdx !== -1 && onReorderBudgetToIndex) {
      await onReorderBudgetToIndex(draggedBudgetId, targetIdx);
      triggerOrderSavedFeedback();
    }
  };

  useEffect(() => {
    setCardCycleOverrides({});
  }, [selectedMonth]);

  const currentCalendarMonth = new Date().toISOString().slice(0, 7);
  const fullLedgerTransactions = allTransactions || transactions;

  // Aggregate debt metrics
  const debtAccounts = budgets.filter(b => b.accountType === 'credit_card' || b.accountType === 'loan');
  const totalDebtBalance = debtAccounts.reduce((s, b) => s + (b.actualUsedAmount || 0), 0);
  const totalDebtLimit = debtAccounts.reduce((s, b) => {
    if (b.accountType === 'credit_card') {
      const { monthlyLimit } = calculateCreditCardMonthlyLimit(b.creditLimit || b.limit || 0, b.overdraftPercentage || 0);
      return s + monthlyLimit;
    }
    return s + (b.creditLimit || b.limit || 0);
  }, 0);

  // Aggregate liquid (bank & debit) account metrics
  const bankAccounts = budgets.filter(b => b.accountType === 'bank_account');
  const debitAccounts = budgets.filter(b => b.accountType === 'debit_account');
  const liquidAccounts = [...bankAccounts, ...debitAccounts];
  const totalBankBalance = bankAccounts.reduce((s, b) => s + (Number(b.accountBalance) || 0), 0);
  const totalDebitBalance = debitAccounts.reduce((s, b) => s + (Number(b.accountBalance) || 0), 0);
  const totalLiquidBalance = totalBankBalance + totalDebitBalance;

  const openInlineAddQuota = (b: Budget) => {
    const existing = b.loanQuotas || [];
    const lastDueDate =
      existing.length > 0
        ? addMonthsToIsoDate(existing[existing.length - 1].dueDate, 1)
        : b.loanStartDate || new Date().toISOString().split('T')[0];

    const ratePeriod: LoanRatePeriod = b.loanRatePeriod || 'annual';
    const calcMethod: LoanCalcMethod = b.loanCalcMethod || 'amortized';
    const basePrincipal = Number(b.creditLimit || b.limit || 0);
    const remBal = Number(b.actualUsedAmount ?? basePrincipal);
    const monthlyRate = getMonthlyInterestRate(Number(b.apr) || 0, ratePeriod);
    const interestBase = calcMethod === 'flat' ? basePrincipal : remBal;
    const estInterest = Number((interestBase * monthlyRate).toFixed(2));
    const estTotal =
      Number(b.monthlyQuota) ||
      calculateLoanMonthlyQuota(basePrincipal, Number(b.apr || 0), Number(b.loanTermMonths || 12), {
        ratePeriod,
        calcMethod
      }) ||
      0;
    const estPrincipal = estTotal > 0 ? Math.max(0, Number((estTotal - estInterest).toFixed(2))) : 0;

    setAddingQuotaLoanId(b.id);
    setNewQuotaDueDate(lastDueDate);
    setNewQuotaInterest(estInterest > 0 ? estInterest.toString() : '0');
    setNewQuotaPrincipal(estPrincipal > 0 ? estPrincipal.toString() : '');
    setNewQuotaAmount(estTotal > 0 ? estTotal.toString() : '');
    setExpandedLoans(prev => ({ ...prev, [b.id]: true }));
  };

  const handleSaveInlineQuota = async (e: React.FormEvent, budgetId: string) => {
    e.preventDefault();
    if (!onAddLoanQuota) return;
    const principalVal = Math.max(0, parseFloat(newQuotaPrincipal) || 0);
    const interestVal = Math.max(0, parseFloat(newQuotaInterest) || 0);
    const parsedAmount = parseFloat(newQuotaAmount);
    const amountVal = !isNaN(parsedAmount) && parsedAmount > 0 ? parsedAmount : Number((principalVal + interestVal).toFixed(2));
    if (amountVal <= 0) return;

    const finalPrincipal = principalVal > 0 ? principalVal : Math.max(0, Number((amountVal - interestVal).toFixed(2)));
    await onAddLoanQuota(budgetId, {
      dueDate: newQuotaDueDate || new Date().toISOString().split('T')[0],
      amount: Number(amountVal.toFixed(2)),
      principalAmount: Number(finalPrincipal.toFixed(2)),
      interestAmount: Number(interestVal.toFixed(2))
    });
    setAddingQuotaLoanId(null);
  };

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
            {t('bud_eyebrow')}
          </span>
          <h2 className="text-xl font-semibold text-[#0E0E11] dark:text-white tracking-[-0.02em]">
            {t('bud_title')}
          </h2>
          <p className="text-xs text-[#6B7280] dark:text-[#8C8E96] mt-0.5">
            {t('bud_subtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {orderSavedBanner && (
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-[#B9CEE8] px-2 py-1 text-[11px] font-semibold">
              <Check className="w-3 h-3" /> {t('bud_order_saved')}
            </span>
          )}
          {(onReorderBudget || onReorderBudgetToIndex) && budgets.length >= 2 && (
            <button
              type="button"
              onClick={() => setIsReorganizeMode(v => !v)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition flex items-center gap-1.5 border cursor-pointer ${
                isReorganizeMode
                  ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] border-transparent font-semibold'
                  : 'border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07]'
              }`}
              title={t('bud_reorg_btn_tip')}
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              {isReorganizeMode ? t('bud_done_reorg') : t('bud_reorganize')}
            </button>
          )}
          {onOpenTransfer && budgets.length >= 2 && (
            <button
              type="button"
              onClick={() => onOpenTransfer()}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" /> {t('bud_transfer_btn')}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAddBudget}
            className="bg-[#0E0E11] dark:bg-[#B9CEE8] hover:opacity-90 text-white dark:text-[#0E0E11] px-4 py-1.5 rounded-full text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> {t('bud_new_btn')}
          </button>
        </div>
      </div>

      {isReorganizeMode && budgets.length >= 2 && (
        <div className="bg-white dark:bg-[#1C1C1E] border border-[#0071E3]/30 rounded-[22px] p-5 shadow-[0_4px_24px_rgba(0,0,0,0.04)] dark:shadow-xl space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#1D1D1F] dark:text-white flex items-center gap-2">
                <ArrowUpDown className="w-4 h-4 text-[#0071E3]" /> {t('bud_reorg_panel_title')}
              </h3>
              <p className="text-[11px] text-[#86868B] mt-0.5">
                {t('bud_reorg_panel_desc')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsReorganizeMode(false)}
              className="px-3.5 py-1.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-semibold transition shrink-0"
            >
              {t('bud_reorg_done')}
            </button>
          </div>
          <div className="space-y-1.5">
            {budgets.map((item, idx) => (
              <div
                key={item.id}
                draggable
                onDragStart={e => {
                  setDraggedBudgetId(item.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={e => {
                  e.preventDefault();
                  if (draggedBudgetId && draggedBudgetId !== item.id) {
                    setDragOverBudgetId(item.id);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverBudgetId === item.id) setDragOverBudgetId(null);
                }}
                onDrop={e => {
                  e.preventDefault();
                  handleDropOnBudget(item.id);
                }}
                onDragEnd={() => {
                  setDraggedBudgetId(null);
                  setDragOverBudgetId(null);
                }}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border transition cursor-grab active:cursor-grabbing ${
                  dragOverBudgetId === item.id
                    ? 'bg-[#0071E3]/10 border-[#0071E3] ring-1 ring-[#0071E3]'
                    : draggedBudgetId === item.id
                    ? 'opacity-50 bg-[#F5F5F7] dark:bg-[#2C2C2E] border-black/[0.08] dark:border-white/10'
                    : 'bg-[#F5F5F7] dark:bg-[#2C2C2E]/70 border-black/[0.04] dark:border-white/5 hover:border-black/[0.1] dark:hover:border-white/15'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <GripVertical className="w-4 h-4 text-[#86868B] shrink-0" />
                  <span className="w-6 h-6 rounded-full bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 text-[11px] font-bold text-[#86868B] flex items-center justify-center tabular-nums shrink-0">
                    {idx + 1}
                  </span>
                  <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white truncate">
                    {item.name || item.category}
                  </span>
                  <span className="text-[10px] text-[#86868B] uppercase tracking-wider shrink-0">
                    {item.accountType === 'credit_card'
                      ? t('bud_badge_credit')
                      : item.accountType === 'loan'
                      ? t('bud_badge_loan')
                      : item.accountType === 'bank_account'
                      ? t('bud_badge_bank')
                      : item.accountType === 'debit_account'
                      ? t('bud_badge_debit')
                      : t('bud_badge_standard')}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={async () => {
                      if (onReorderBudgetToIndex) {
                        await onReorderBudgetToIndex(item.id, idx - 1);
                        triggerOrderSavedFeedback();
                      } else if (onReorderBudget) {
                        onReorderBudget(item.id, 'up');
                        triggerOrderSavedFeedback();
                      }
                    }}
                    className="px-2 py-1 rounded-full bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 text-[11px] font-semibold text-[#1D1D1F] dark:text-white disabled:opacity-30 hover:bg-[#E5E5EA] dark:hover:bg-white/15 transition"
                    title={t('bud_move_up')}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={idx === budgets.length - 1}
                    onClick={async () => {
                      if (onReorderBudgetToIndex) {
                        await onReorderBudgetToIndex(item.id, idx + 1);
                        triggerOrderSavedFeedback();
                      } else if (onReorderBudget) {
                        onReorderBudget(item.id, 'down');
                        triggerOrderSavedFeedback();
                      }
                    }}
                    className="px-2 py-1 rounded-full bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 text-[11px] font-semibold text-[#1D1D1F] dark:text-white disabled:opacity-30 hover:bg-[#E5E5EA] dark:hover:bg-white/15 transition"
                    title={t('bud_move_down')}
                  >
                    ▼
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Liquid Accounts Overview Cards */}
      {liquidAccounts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bento-periwinkle p-5">
            <span className="text-[11px] uppercase tracking-[0.06em] text-[#0E0E11]/70 font-semibold block">
              {t('bud_total_bank_debit')}
            </span>
            <span className="text-2xl font-semibold font-mono-num text-[#0E0E11] block mt-1.5">
              {currencySymbol}{totalLiquidBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[11px] text-[#0E0E11]/70 block mt-0.5">
              {t('bud_across_liquid', { count: liquidAccounts.length })}
            </span>
          </div>
          <div className="bento-card p-5">
            <span className="text-[11px] uppercase tracking-[0.06em] text-[#6B7280] dark:text-[#8C8E96] font-semibold block">
              {t('bud_bank_accounts_count', { count: bankAccounts.length })}
            </span>
            <span className="text-2xl font-semibold font-mono-num text-[#0E0E11] dark:text-white block mt-1.5">
              {currencySymbol}{totalBankBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mt-0.5">
              {t('bud_checking_savings')}
            </span>
          </div>
          <div className="bento-card p-5">
            <span className="text-[11px] uppercase tracking-[0.06em] text-[#6B7280] dark:text-[#8C8E96] font-semibold block">
              {t('bud_debit_accounts_count', { count: debitAccounts.length })}
            </span>
            <span className="text-2xl font-semibold font-mono-num text-[#0E0E11] dark:text-white block mt-1.5">
              {currencySymbol}{totalDebitBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mt-0.5">
              {t('bud_debit_everyday')}
            </span>
          </div>
        </div>
      )}

      {/* Debt & Credit Overview Cards */}
      {debtAccounts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bento-blush p-5">
            <span className="text-[11px] uppercase tracking-[0.06em] text-[#0E0E11]/70 font-semibold block">
              {t('bud_total_debt_loan')}
            </span>
            <span className="text-2xl font-semibold font-mono-num text-[#0E0E11] block mt-1.5">
              {currencySymbol}{totalDebtBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[11px] text-[#0E0E11]/70 block mt-0.5">
              {t('bud_across_debt', { count: debtAccounts.length })}
            </span>
          </div>
          <div className="bento-card p-5">
            <span className="text-[11px] uppercase tracking-[0.06em] text-[#6B7280] dark:text-[#8C8E96] font-semibold block">
              {t('bud_total_auth_cap')}
            </span>
            <span className="text-2xl font-semibold font-mono-num text-[#0E0E11] dark:text-white block mt-1.5">
              {currencySymbol}{totalDebtLimit.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mt-0.5">
              {t('bud_auth_cap_sub')}
            </span>
          </div>
          <div className="bento-card p-5">
            <span className="text-[11px] uppercase tracking-[0.06em] text-[#6B7280] dark:text-[#8C8E96] font-semibold block">
              {t('bud_avail_paid_prin')}
            </span>
            <span className="text-2xl font-semibold font-mono-num text-emerald-600 dark:text-[#B9CEE8] block mt-1.5">
              {currencySymbol}{Math.max(0, totalDebtLimit - totalDebtBalance).toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums block mt-0.5">
              {t('bud_pct_rem_cap', {
                pct: totalDebtLimit > 0 ? Math.round(((totalDebtLimit - totalDebtBalance) / totalDebtLimit) * 100) : 0
              })}
            </span>
          </div>
        </div>
      )}

      {/* Empty State */}
      {budgets.length === 0 ? (
        <div className="bento-card p-12 text-center text-xs text-[#6B7280] dark:text-[#8C8E96] space-y-3">
          <p>{t('bud_empty_desc')}</p>
          <button
            type="button"
            onClick={onOpenAddBudget}
            className="bg-[#0E0E11] dark:bg-[#B9CEE8] text-white dark:text-[#0E0E11] px-5 py-2.5 rounded-full font-semibold transition cursor-pointer"
          >
            {t('bud_empty_cta')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {budgets.map(b => {
            const budgetCatName = (b.name || b.category || '').trim();
            const isCreditCard = b.accountType === 'credit_card';
            const isLoan = b.accountType === 'loan';
            const isBankAccount = b.accountType === 'bank_account';
            const isDebitAccount = b.accountType === 'debit_account';
            const isCreditOrLoan = isCreditCard || isLoan;
            const isLiquidAccount = isBankAccount || isDebitAccount;
            const isStandard = !isCreditOrLoan && !isLiquidAccount;

            const spent = transactions
              .filter(
                t =>
                  t.type === 'expense' &&
                  !t.isLoanPayment &&
                  !t.isTransfer &&
                  (t.budgetId === b.id || (t.category || '').trim().toLowerCase() === budgetCatName.toLowerCase())
              )
              .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

            // Standard budget checklist items ONLY
            const items = isStandard ? (b.items || []) : [];
            const paidItemsCount = items.filter(i => i.isPaid).length;
            const itemsSum = items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
            const extraExpenses = isStandard ? (Number(b.extraExpenses) || 0) : 0;

            // Credit Card calculations (Credit Limit + Overdraft % = Monthly Limit)
            const baseCreditLimit = Number(b.creditLimit || b.limit) || 0;
            const ccCalc = calculateCreditCardMonthlyLimit(baseCreditLimit, b.overdraftPercentage || 0);
            const effectiveLimit = isCreditCard
              ? (ccCalc.monthlyLimit > 0 ? ccCalc.monthlyLimit : b.limit)
              : b.limit;

            // Liquid Account (Bank / Debit) metrics (selected month + all-time ledger net with openingBalance)
            const currentCashBalance = Number(b.accountBalance) || 0;
            const belongsDirectLiquid = (t: any) =>
              !t.isTransfer &&
              (t.budgetId === b.id || (!t.budgetId && (t.category || '').trim().toLowerCase() === budgetCatName.toLowerCase()));

            const directInflows = transactions
              .filter(t => belongsDirectLiquid(t) && t.type === 'income')
              .reduce((s, t) => s + (Number(t.amount) || 0), 0);
            const transfersIn = transactions
              .filter(t => t.isTransfer && t.transferToBudgetId === b.id)
              .reduce((s, t) => s + (Number(t.amount) || 0), 0);
            const directOutflows = transactions
              .filter(t => belongsDirectLiquid(t) && t.type === 'expense')
              .reduce((s, t) => s + (Number(t.amount) || 0), 0);
            const transfersOut = transactions
              .filter(t => t.isTransfer && t.budgetId === b.id)
              .reduce((s, t) => s + (Number(t.amount) || 0), 0);
            const totalInflows = directInflows + transfersIn;
            const totalOutflows = directOutflows + transfersOut;
            const liquidNetFlow = totalInflows - totalOutflows;

            const liquidSummary = isLiquidAccount
              ? calculateLiquidAccountLedgerSummary(b, fullLedgerTransactions)
              : null;
            const allTimeLiquidTxs = liquidSummary?.matchedTxs ?? [];
            const openingCashBalance = liquidSummary?.openingBalance ?? 0;
            const allTimeInflows = liquidSummary?.allTimeInflows ?? 0;
            const allTimeOutflows = liquidSummary?.allTimeOutflows ?? 0;
            const allTimeLedgerNet = Number((allTimeInflows - allTimeOutflows).toFixed(2));
            const expectedLiquidBalance = liquidSummary?.expectedBalance ?? currentCashBalance;
            const orphanCategoryCount = liquidSummary?.orphanCategoryCount ?? 0;
            const isLiquidLedgerExpanded = Boolean(expandedLiquidLedgers[b.id]);

            // Running balance map stepped chronologically from openingCashBalance
            const liquidRunningBalanceMap = new Map<string, number>();
            if (isLiquidAccount && isLiquidLedgerExpanded && allTimeLiquidTxs.length > 0) {
              const chrono = [...allTimeLiquidTxs].reverse();
              let running = openingCashBalance;
              for (const txItem of chrono) {
                const amt = Math.abs(Number(txItem.amount) || 0);
                const isIn = txItem.isTransfer
                  ? txItem.transferToBudgetId === b.id
                  : txItem.type === 'income';
                running = Number((running + (isIn ? amt : -amt)).toFixed(2));
                liquidRunningBalanceMap.set(txItem.id, running);
              }
            }

            const usedBalance = Number(b.actualUsedAmount) || 0;
            const installmentsSummary = isCreditCard
              ? calculateCardInstallmentsSummary(b.installments)
              : { activeCount: 0, monthlyQuotaTotal: 0, remainingCommittedTotal: 0 };
            const availableCredit = isCreditCard
              ? Math.max(0, ccCalc.monthlyLimit - usedBalance - installmentsSummary.remainingCommittedTotal)
              : Math.max(0, baseCreditLimit - usedBalance);
            const utilizationDenom = isCreditCard ? ccCalc.monthlyLimit : baseCreditLimit;
            const utilizationPct =
              utilizationDenom > 0
                ? Math.min(
                    Math.round(((usedBalance + installmentsSummary.remainingCommittedTotal) / utilizationDenom) * 100),
                    100
                  )
                : 0;

            // Credit Card Billing Cycle calculation
            const cutoffDay = isCreditCard ? parseDayOfMonth(b.cutoffDate) : null;
            const dueDay = isCreditCard ? parseDayOfMonth(b.dueDate) : null;
            const defaultCycleKey =
              isCreditCard && cutoffDay
                ? selectedMonth &&
                  selectedMonth !== 'All' &&
                  selectedMonth !== currentCalendarMonth &&
                  /^\d{4}-\d{2}$/.test(selectedMonth)
                  ? selectedMonth
                  : getActiveCreditCardCycleKey(cutoffDay)
                : '';
            const activeCycleKey = isCreditCard ? cardCycleOverrides[b.id] || defaultCycleKey : '';
            const cycleInfo =
              isCreditCard && cutoffDay && activeCycleKey
                ? getCreditCardCycleForMonth(cutoffDay, dueDay, activeCycleKey, new Date(), language)
                : null;
            const cycleOptions =
              isCreditCard && cutoffDay && activeCycleKey
                ? getRecentCreditCardCycles(cutoffDay, dueDay, activeCycleKey, 8, 2, new Date(), language)
                : [];

            const ccSummary = isCreditCard
              ? calculateCreditCardCycleSummary(b, cycleInfo, fullLedgerTransactions)
              : null;

            const cardChargesInCycle = ccSummary?.cardChargesInCycle ?? [];
            const cardPaymentsInCycle = ccSummary?.cardPaymentsInCycle ?? [];
            const postCutoffPaymentsTowardDue = ccSummary?.postCutoffPaymentsForCycle ?? [];
            const postCutoffPaymentIds = new Set(postCutoffPaymentsTowardDue.map((tx: any) => tx.id));
            const previousStatementBalance = ccSummary?.previousStatementBalance ?? 0;
            const priorUnpaidRemaining = ccSummary?.priorUnpaidRemaining ?? 0;
            const priorCreditCarryover = ccSummary?.priorCreditCarryover ?? 0;
            const paymentsMadeInWindowTotal = ccSummary?.paymentsMadeInWindowTotal ?? 0;
            const paymentsInWindowForCurrentTotal = ccSummary?.paymentsInWindowForCurrentTotal ?? 0;
            const cycleChargesTotal = ccSummary?.cycleChargesTotal ?? 0;
            const cycleCreditsTotal = ccSummary?.cycleCreditsTotal ?? 0;
            const cardUnrecordedBalanceDiff = ccSummary?.unrecordedBalanceDiff ?? 0;
            const currentCycleUnlistedAdjustment = ccSummary?.currentCycleUnlistedAdjustment ?? 0;
            const cardCreditsInCycle = ccSummary?.cardCreditsInCycle ?? [];
            const cyclePaymentsTotal = ccSummary?.cyclePaymentsTotal ?? 0;
            const postCutoffPaymentsTotal = ccSummary?.postCutoffPaymentsTotal ?? 0;
            const statementBalanceAtCutoff = ccSummary?.statementBalanceAtCutoff ?? 0;
            const remainingStatementDue = ccSummary?.remainingStatementDue ?? 0;
            const cycleNetRemaining = cycleInfo ? remainingStatementDue : 0;

            const cycleAllTxsMap = new Map<
              string,
              { tx: any; role: 'charge' | 'cycle_credit' | 'cycle_payment' | 'cycle_settlement' }
            >();
            cardChargesInCycle.forEach((tx: any) => cycleAllTxsMap.set(`${tx.id}_charge`, { tx, role: 'charge' }));
            cardCreditsInCycle.forEach((tx: any) =>
              cycleAllTxsMap.set(`${tx.id}_credit`, { tx, role: 'cycle_credit' })
            );
            cardPaymentsInCycle.forEach((tx: any) => {
              const role = postCutoffPaymentIds.has(tx.id) ? 'cycle_settlement' : 'cycle_payment';
              cycleAllTxsMap.set(`${tx.id}_settle`, { tx, role });
            });
            const cycleAllTxs = Array.from(cycleAllTxsMap.values()).sort((a, x) =>
              String(x.tx.date || '').localeCompare(String(a.tx.date || ''))
            );
            const isCycleLedgerExpanded = Boolean(expandedCardCycles[b.id]);

            const cardTrackingStartCycle = ccSummary?.trackingStartCycle ?? null;
            const isPreTrackingCycle = Boolean(ccSummary?.isPreTrackingCycle);
            const isPreAnchorCycle = Boolean(ccSummary?.isPreAnchorCycle);
            const isHistoricalCardCycle = isPreTrackingCycle || isPreAnchorCycle;
            const hasNonZeroCycleDetails =
              priorUnpaidRemaining > 0 ||
              priorCreditCarryover > 0 ||
              paymentsMadeInWindowTotal > 0 ||
              currentCycleUnlistedAdjustment > 0 ||
              cycleCreditsTotal > 0 ||
              paymentsInWindowForCurrentTotal > 0 ||
              postCutoffPaymentsTotal > 0;

            // Loan calculations & Quotas
            const loanPrincipal = Number(b.creditLimit || b.limit) || 0;
            const loanRatePeriod: LoanRatePeriod = b.loanRatePeriod || 'annual';
            const loanCalcMethod: LoanCalcMethod = b.loanCalcMethod || 'amortized';
            const monthlyRatePct = getMonthlyInterestRate(Number(b.apr) || 0, loanRatePeriod) * 100;
            const loanQuotas = isLoan ? (b.loanQuotas || []) : [];
            const paidQuotasCount = loanQuotas.filter(q => q.isPaid).length;
            const nextDueQuota = loanQuotas.find(q => !q.isPaid);
            const computedQuota =
              Number(b.monthlyQuota) ||
              calculateLoanMonthlyQuota(loanPrincipal, Number(b.apr) || 0, Number(b.loanTermMonths) || 0, {
                ratePeriod: loanRatePeriod,
                calcMethod: loanCalcMethod
              }) ||
              (loanQuotas[0]?.amount || 0);
            const totalLoanInterest =
              loanQuotas.length > 0
                ? Number(loanQuotas.reduce((s, q) => s + (Number(q.interestAmount) || 0), 0).toFixed(2))
                : Math.max(0, Number((computedQuota * (Number(b.loanTermMonths) || 0) - loanPrincipal).toFixed(2)));
            const remainingLoanInterest = Number(
              loanQuotas
                .filter(q => !q.isPaid)
                .reduce((s, q) => s + (Number(q.interestAmount) || 0), 0)
                .toFixed(2)
            );
            const paidOffPrincipal = Math.max(0, loanPrincipal - usedBalance);
            const loanPaidOffPct = loanPrincipal > 0 ? Math.min(100, Math.round((paidOffPrincipal / loanPrincipal) * 100)) : 0;
            const isScheduleExpanded = Boolean(expandedLoans[b.id]);

            // Related payments (including transfers targeting this credit card or loan across full ledger)
            const relatedPayments = fullLedgerTransactions.filter(
              t =>
                (((t.budgetId === b.id || (t.category || '').toLowerCase() === budgetCatName.toLowerCase()) && t.isLoanPayment && !t.isTransfer) ||
                  (t.isTransfer && t.transferToBudgetId === b.id))
            );
            const totalPaymentsMade = relatedPayments.reduce((s, t) => s + t.amount, 0);
            const hasFullLoanSplit =
              isLoan &&
              relatedPayments.length > 0 &&
              relatedPayments.every(
                t => typeof t.loanPrincipalPaid === 'number' && typeof t.loanInterestPaid === 'number'
              );
            const totalLoanPrincipalPaid = isLoan
              ? hasFullLoanSplit
                ? Number(relatedPayments.reduce((s, t) => s + (Number(t.loanPrincipalPaid) || 0), 0).toFixed(2))
                : paidOffPrincipal
              : 0;
            const totalLoanInterestPaid = isLoan
              ? hasFullLoanSplit
                ? Number(relatedPayments.reduce((s, t) => s + (Number(t.loanInterestPaid) || 0), 0).toFixed(2))
                : Number(
                    Math.max(
                      loanQuotas.filter(q => q.isPaid).reduce((s, q) => s + (Number(q.interestAmount) || 0), 0),
                      Math.max(0, totalPaymentsMade - paidOffPrincipal)
                    ).toFixed(2)
                  )
              : 0;
            const totalLoanPayoffLeft = Number((usedBalance + remainingLoanInterest).toFixed(2));
            const currentMonthPrefix = selectedMonth && selectedMonth !== 'All' ? selectedMonth : new Date().toISOString().slice(0, 7);
            const currentMonthLoanPaid = relatedPayments
              .filter(t => String(t.date || '').startsWith(currentMonthPrefix))
              .reduce((s, t) => s + t.amount, 0);

            const linkedQuotaTxIds = new Set(
              loanQuotas.filter(q => q.isPaid && q.paymentTxId).map(q => q.paymentTxId as string)
            );
            const unlinkedLoanPayments = isLoan
              ? relatedPayments.filter(t => {
                  if (linkedQuotaTxIds.has(t.id)) return false;
                  if (t.paidQuotaIds && t.paidQuotaIds.length > 0) {
                    const stillPaid = t.paidQuotaIds.some((qid: string) => loanQuotas.some(q => q.id === qid && q.isPaid));
                    if (stillPaid) return false;
                  }
                  return true;
                })
              : [];
            const unlinkedLoanTotal = Number(
              unlinkedLoanPayments.reduce((s, t) => s + (Number(t.amount) || 0), 0).toFixed(2)
            );

            const softCapEval = isCreditCard
              ? evaluateCreditCardSoftCap(
                  cycleInfo ? cycleChargesTotal + currentCycleUnlistedAdjustment : usedBalance,
                  b.softCap,
                  language
                )
              : { hasSoftCap: false, softCap: 0, cycleSpent: 0, pct: 0, level: 'none' as const, remainingToCap: 0, label: '' };

            const cardAlertStyle =
              dragOverBudgetId === b.id
                ? 'bento-card border-[#B9CEE8] ring-2 ring-[#B9CEE8]/40'
                : draggedBudgetId === b.id
                ? 'bento-card opacity-50'
                : softCapEval.level === 'critical'
                ? 'bento-card border-rose-500/50 hover:border-rose-500'
                : softCapEval.level === 'warning'
                ? 'bento-card border-amber-500/50 hover:border-amber-500'
                : 'bento-card hover:border-black/20 dark:hover:border-white/20';

            return (
              <div
                key={b.id}
                draggable={Boolean(onReorderBudgetToIndex && budgets.length >= 2)}
                onDragStart={e => {
                  if (!onReorderBudgetToIndex) return;
                  setDraggedBudgetId(b.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={e => {
                  if (!draggedBudgetId || draggedBudgetId === b.id) return;
                  e.preventDefault();
                  setDragOverBudgetId(b.id);
                }}
                onDragLeave={() => {
                  if (dragOverBudgetId === b.id) setDragOverBudgetId(null);
                }}
                onDrop={e => {
                  e.preventDefault();
                  handleDropOnBudget(b.id);
                }}
                onDragEnd={() => {
                  setDraggedBudgetId(null);
                  setDragOverBudgetId(null);
                }}
                className={`p-5 space-y-4 transition ${cardAlertStyle}`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 truncate">
                    {onReorderBudgetToIndex && budgets.length >= 2 && (
                      <div
                        className="mt-2.5 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white cursor-grab active:cursor-grabbing shrink-0"
                        title={t('bud_drag_reorder')}
                      >
                        <GripVertical className="w-4 h-4" />
                      </div>
                    )}
                    <div className="w-9 h-9 rounded-xl bg-[#F2F2F7] dark:bg-[#191919] border border-black/[0.05] dark:border-[#2c2c2c] flex items-center justify-center shrink-0 mt-0.5">
                      {isCreditCard ? (
                        <CreditCard className="w-4 h-4 text-[#FF9F0A]" />
                      ) : isLoan ? (
                        <Landmark className="w-4 h-4 text-[#AF52DE]" />
                      ) : isBankAccount ? (
                        <Building2 className="w-4 h-4 text-[#0071E3]" />
                      ) : isDebitAccount ? (
                        <Wallet className="w-4 h-4 text-[#248A3D] dark:text-teal-400" />
                      ) : (
                        <Wallet className="w-4 h-4 text-[#248A3D] dark:text-[#34C759]" />
                      )}
                    </div>
                    <div className="truncate">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-[#1D1D1F] dark:text-white text-sm truncate">{budgetCatName}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          isCreditCard
                            ? 'bg-[#FF9F0A]/12 text-[#B25000] dark:text-amber-400 border border-[#FF9F0A]/25'
                            : isLoan
                            ? 'bg-[#AF52DE]/12 text-[#8944AB] dark:text-purple-400 border border-[#AF52DE]/25'
                            : isBankAccount
                            ? 'bg-[#0071E3]/10 text-[#0071E3] dark:text-sky-400 border border-[#0071E3]/25'
                            : isDebitAccount
                            ? 'bg-teal-500/10 text-teal-700 dark:text-teal-400 border border-teal-500/25'
                            : 'bg-[#34C759]/12 text-[#248A3D] dark:text-emerald-400 border border-[#34C759]/25'
                        }`}>
                          {isCreditCard
                            ? t('bud_badge_credit')
                            : isLoan
                            ? t('bud_badge_loan')
                            : isBankAccount
                            ? t('bud_badge_bank')
                            : isDebitAccount
                            ? t('bud_badge_debit')
                            : t('bud_badge_standard')}
                        </span>
                        {isBudgetShared(b) && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#B9CEE8]/15 dark:text-[#B9CEE8] border border-[#0071E3]/25 dark:border-[#B9CEE8]/30"
                            title={
                              !currentUserUid || isBudgetOwnedByUser(b, currentUserUid, currentUserEmail)
                                ? `${t('common_shared')}: ${(b.sharedWithEmails || []).join(', ')}`
                                : t('bud_shared_by_owner', { owner: b.ownerName || b.ownerEmail || t('common_owner') })
                            }
                          >
                            <Users className="w-2.5 h-2.5" />
                            {!currentUserUid || isBudgetOwnedByUser(b, currentUserUid, currentUserEmail)
                              ? t('bud_shared_with', { count: b.sharedWithEmails?.length || 0 })
                              : t('bud_shared_by_owner', { owner: b.ownerName || b.ownerEmail || t('common_owner') })}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-[#86868B] block mt-0.5">
                        {t('bud_category_label', { cat: tCat(b.category || budgetCatName) })}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onOpenTransfer && (isLiquidAccount || isCreditOrLoan) && budgets.length >= 2 && (
                      <button
                        onClick={() => onOpenTransfer(b)}
                        className="px-2.5 py-1 bg-[#0071E3]/10 hover:bg-[#0071E3]/20 text-[#0071E3] dark:text-blue-300 border border-[#0071E3]/25 rounded-full text-xs font-semibold transition flex items-center gap-1"
                        title={t('bud_transfer_tip')}
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>{t('bud_transfer_btn')}</span>
                      </button>
                    )}
                    {isCreditOrLoan && onOpenRecordPayment && (
                      <button
                        onClick={() => onOpenRecordPayment(b)}
                        className="px-2.5 py-1 bg-[#34C759]/12 hover:bg-[#34C759]/20 text-[#248A3D] dark:text-emerald-400 border border-[#34C759]/25 rounded-full text-xs font-semibold transition"
                        title={t('bud_payment_tip')}
                      >
                        {t('bud_payment_btn')}
                      </button>
                    )}
                    <button
                      onClick={() => onOpenEditBudget(b)}
                      className="px-2.5 py-1 bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#282828] dark:hover:bg-[#333] rounded-full text-xs font-medium text-[#1D1D1F] dark:text-zinc-300 dark:hover:text-white transition flex items-center gap-1"
                      title={t('bud_edit_tooltip')}
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#0071E3]" />
                      <span>{t('common_edit')}</span>
                    </button>
                    {onReorderBudget && (
                      <div className="flex items-center gap-0.5 bg-[#F2F2F7] dark:bg-[#282828] rounded-full p-0.5">
                        <button
                          onClick={() => {
                            onReorderBudget(b.id, 'up');
                            triggerOrderSavedFeedback();
                          }}
                          disabled={budgets.indexOf(b) === 0}
                          className="px-1.5 py-0.5 text-[10px] text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white disabled:opacity-30 transition"
                          title={t('bud_move_up')}
                        >
                          ▲
                        </button>
                        <button
                          onClick={() => {
                            onReorderBudget(b.id, 'down');
                            triggerOrderSavedFeedback();
                          }}
                          disabled={budgets.indexOf(b) === budgets.length - 1}
                          className="px-1.5 py-0.5 text-[10px] text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white disabled:opacity-30 transition"
                          title={t('bud_move_down')}
                        >
                          ▼
                        </button>
                      </div>
                    )}
                    {!currentUserUid || isBudgetOwnedByUser(b, currentUserUid, currentUserEmail) ? (
                      <button
                        onClick={() => onDeleteBudget(b.id)}
                        className="p-1.5 hover:bg-[#F2F2F7] dark:hover:bg-[#333] rounded-full text-[#86868B] hover:text-[#D70015] dark:hover:text-rose-400 transition"
                        title={t('bud_delete_tooltip')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : onLeaveSharedBudget ? (
                      confirmLeaveBudgetId === b.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmLeaveBudgetId(null);
                              await onLeaveSharedBudget(b.id);
                            }}
                            className="px-2 py-1 rounded-full text-[10px] font-semibold bg-[#FF3B30] text-white hover:bg-rose-600 transition"
                          >
                            {t('bud_leave_btn')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmLeaveBudgetId(null)}
                            className="px-1.5 py-1 rounded-full text-[10px] text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                          >
                            {t('common_cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmLeaveBudgetId(b.id)}
                          className="p-1.5 hover:bg-[#F2F2F7] dark:hover:bg-[#333] rounded-full text-[#86868B] hover:text-[#D70015] dark:hover:text-rose-400 transition"
                          title={t('bud_leave_tip')}
                        >
                          <LogOut className="w-3.5 h-3.5" />
                        </button>
                      )
                    ) : null}
                  </div>
                </div>

                {/* Description */}
                {b.description && (
                  <p className="text-xs text-[#6E6E73] dark:text-zinc-300 bg-[#F5F5F7] dark:bg-[#191919] p-2.5 rounded-xl border border-black/[0.04] dark:border-[#2a2a2a] leading-relaxed">
                    {b.description}
                  </p>
                )}

                {/* BANK / DEBIT ACCOUNT VIEW */}
                {isLiquidAccount && (
                  <div className="space-y-2.5 bg-[#F5F5F7] dark:bg-[#171717] p-3.5 rounded-2xl border border-black/[0.04] dark:border-[#262626]">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center shadow-2xs border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {t('bud_liquid_balance')}
                        </span>
                        <span className={`text-xs font-bold tabular-nums block mt-0.5 ${currentCashBalance >= 0 ? 'text-[#248A3D] dark:text-emerald-400' : 'text-[#D70015] dark:text-rose-400'}`}>
                          {currencySymbol}{currentCashBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center shadow-2xs border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {t('bud_inflows')} ({selectedMonth && selectedMonth !== 'All' ? selectedMonth : t('common_all')})
                        </span>
                        <span className="text-xs font-bold tabular-nums text-[#0071E3] dark:text-sky-400 block mt-0.5">
                          +{currencySymbol}{totalInflows.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center shadow-2xs border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {t('bud_outflows')} ({selectedMonth && selectedMonth !== 'All' ? selectedMonth : t('common_all')})
                        </span>
                        <span className="text-xs font-bold tabular-nums text-[#D70015] dark:text-rose-400 block mt-0.5">
                          -{currencySymbol}{totalOutflows.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center shadow-2xs border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {t('bud_net_flow')} ({selectedMonth && selectedMonth !== 'All' ? selectedMonth : t('common_all')})
                        </span>
                        <span className={`text-xs font-bold tabular-nums block mt-0.5 ${liquidNetFlow >= 0 ? 'text-[#248A3D] dark:text-[#34C759]' : 'text-[#D70015] dark:text-[#FF3B30]'}`}>
                          {liquidNetFlow >= 0 ? '+' : '-'}{currencySymbol}{Math.abs(liquidNetFlow).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>

                    {isBankAccount && (b.apr || 0) > 0 && (
                      <div className="flex items-center justify-between bg-white dark:bg-[#1f1f1f] px-3 py-1.5 rounded-xl text-[11px] border border-black/[0.03] dark:border-transparent tabular-nums">
                        <span className="text-[#86868B]">{t('bud_apy_full')}</span>
                        <span className="font-bold text-[#B25000] dark:text-[#FF9F0A]">{b.apr}%</span>
                      </div>
                    )}

                    {/* Ledger Audit Formula Strip */}
                    <div className="bg-white dark:bg-[#1f1f1f] border border-black/[0.05] dark:border-white/10 rounded-xl px-3 py-2 space-y-1.5 text-[10px] tabular-nums">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#6E6E73] dark:text-zinc-300">
                        <span>
                          {t('bud_opening')}: <strong className="text-[#1D1D1F] dark:text-white">{currencySymbol}{openingCashBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                          {' + '}{t('bud_in')}: <strong className="text-[#248A3D] dark:text-[#34C759]">+{currencySymbol}{allTimeInflows.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                          {' − '}{t('bud_out')}: <strong className="text-[#D70015] dark:text-rose-400">-{currencySymbol}{allTimeOutflows.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                        </span>
                        <div className="flex items-center gap-2">
                          <span>
                            {t('bud_expected')}: <strong className="text-[#1D1D1F] dark:text-white">{currencySymbol}{expectedLiquidBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                          </span>
                        </div>
                      </div>
                      {b.balanceAnchorDate && (
                        <div className="text-[10px] text-[#248A3D] dark:text-[#34C759] flex items-center justify-between gap-2">
                          <span>
                            {t('bud_anchor_strip', { date: b.balanceAnchorDate })}
                          </span>
                        </div>
                      )}
                      {orphanCategoryCount > 0 && (
                        <div className="text-[#B25000] dark:text-[#FF9F0A] text-[10px]">
                          {t('bud_orphan_cat_notice', { count: orphanCategoryCount })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-black/[0.05] dark:border-[#262626] text-[11px]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setExpandedLiquidLedgers(prev => ({ ...prev, [b.id]: !prev[b.id] }))}
                          className="text-[#1D1D1F] dark:text-zinc-300 flex items-center gap-1 bg-white dark:bg-[#222] border border-black/[0.06] dark:border-transparent px-2.5 py-1 rounded-full font-medium transition"
                        >
                          {isLiquidLedgerExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          <span>{t('bud_activity_btn', { count: allTimeLiquidTxs.length })}</span>
                        </button>
                        <span className="text-[10px] text-[#86868B] tabular-nums">
                          {t('bud_all_time_net')} <strong className="text-[#1D1D1F] dark:text-white">{allTimeLedgerNet >= 0 ? '+' : '-'}{currencySymbol}{Math.abs(allTimeLedgerNet).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                        </span>
                      </div>
                    </div>

                    {isLiquidLedgerExpanded && (
                      <div className="space-y-1.5">
                        <div className="space-y-1 max-h-64 overflow-y-auto pr-1 scrollbar-thin">
                          {allTimeLiquidTxs.length === 0 ? (
                            <div className="bg-white dark:bg-[#1f1f1f] rounded-xl p-3 text-center text-[11px] text-[#86868B]">
                              {t('bud_no_activity')}
                            </div>
                          ) : (
                            (expandedLiquidAllRows[b.id] ? allTimeLiquidTxs : allTimeLiquidTxs.slice(0, 30)).map(txItem => {
                              const isInflow = txItem.isTransfer
                                ? txItem.transferToBudgetId === b.id
                                : txItem.type === 'income';
                              const otherAccount = txItem.isTransfer
                                ? budgets.find(x => x.id === (isInflow ? txItem.budgetId : txItem.transferToBudgetId))
                                : null;
                              const rowBal = liquidRunningBalanceMap.get(txItem.id);
                              const isUnlinkedCat = !txItem.isTransfer && !txItem.budgetId;
                              return (
                                <div
                                  key={txItem.id}
                                  className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-xl bg-white dark:bg-[#1f1f1f] border border-black/[0.03] dark:border-transparent text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="font-medium text-[#1D1D1F] dark:text-zinc-200 truncate block">
                                      {txItem.isTransfer && otherAccount
                                        ? isInflow
                                          ? t('bud_from_prefix', { name: otherAccount.name || otherAccount.category })
                                          : t('bud_to_prefix', { name: otherAccount.name || otherAccount.category })
                                        : txItem.title}
                                    </span>
                                    <span className="text-[10px] text-[#86868B] block tabular-nums">
                                      {txItem.date} • {tCat(txItem.category)}
                                      {isUnlinkedCat ? ` • ${t('bud_category_match')}` : ''}
                                    </span>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className={`font-semibold tabular-nums block ${isInflow ? 'text-[#248A3D] dark:text-[#34C759]' : 'text-[#1D1D1F] dark:text-white'}`}>
                                      {isInflow ? '+' : '-'}{currencySymbol}{Math.abs(Number(txItem.amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                    </span>
                                    {rowBal !== undefined && (
                                      <span className="text-[9px] text-[#86868B] tabular-nums block">
                                        {t('bud_bal_short')}: {currencySymbol}{rowBal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                        {allTimeLiquidTxs.length > 30 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLiquidAllRows(prev => ({ ...prev, [b.id]: !prev[b.id] }))
                            }
                            className="w-full py-1.5 rounded-xl bg-white dark:bg-[#1f1f1f] border border-black/[0.05] dark:border-white/10 text-[10px] font-semibold text-[#0071E3] dark:text-[#5AC8FA] hover:opacity-80 transition"
                          >
                            {expandedLiquidAllRows[b.id]
                              ? t('bud_show_latest_30')
                              : t('bud_show_all_txs', { count: allTimeLiquidTxs.length })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* CREDIT CARD VIEW (Cycle-Based) */}
                {isCreditCard && (
                  <div className="space-y-3 bg-[#F5F5F7] dark:bg-[#171717] p-3.5 rounded-2xl border border-black/[0.04] dark:border-[#262626]">
                    {/* Billing Cycle Selector & Dates Header */}
                    {cycleInfo ? (
                      <div className="bg-white dark:bg-[#1f1f1f] border border-black/[0.05] dark:border-white/10 rounded-xl p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                cycleInfo.status === 'open'
                                  ? 'bg-[#34C759]/15 text-[#248A3D] dark:text-[#34C759]'
                                  : cycleInfo.status === 'upcoming'
                                  ? 'bg-[#0071E3]/15 text-[#0071E3] dark:text-[#5AC8FA]'
                                  : 'bg-black/[0.06] dark:bg-white/10 text-[#6E6E73] dark:text-zinc-300'
                              }`}
                            >
                              {cycleInfo.status === 'open'
                                ? t('bud_cc_status_open')
                                : cycleInfo.status === 'upcoming'
                                ? t('bud_cc_status_upcoming')
                                : t('bud_cc_status_closed')}
                            </span>
                            <span className="text-xs font-bold text-[#1D1D1F] dark:text-white tabular-nums">
                              {cycleInfo.periodLabel}
                            </span>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setCardCycleOverrides(prev => ({
                                  ...prev,
                                  [b.id]: shiftMonthKey(cycleInfo.cycleKey, -1)
                                }))
                              }
                              className="w-6 h-6 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:hover:bg-white/15 flex items-center justify-center text-[#1D1D1F] dark:text-white transition"
                              title={t('bud_cc_prev_cycle_tip')}
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <select
                              value={cycleInfo.cycleKey}
                              onChange={e =>
                                setCardCycleOverrides(prev => ({
                                  ...prev,
                                  [b.id]: e.target.value
                                }))
                              }
                              className="bg-[#F2F2F7] dark:bg-[#2C2C2E] border border-black/[0.06] dark:border-white/10 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none cursor-pointer"
                            >
                              {cycleOptions.map(c => (
                                <option key={c.cycleKey} value={c.cycleKey} className="bg-white dark:bg-[#1C1C1E]">
                                  {c.label} ({c.periodLabel})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                setCardCycleOverrides(prev => ({
                                  ...prev,
                                  [b.id]: shiftMonthKey(cycleInfo.cycleKey, 1)
                                }))
                              }
                              className="w-6 h-6 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:hover:bg-white/15 flex items-center justify-center text-[#1D1D1F] dark:text-white transition"
                              title={t('bud_cc_next_cycle_tip')}
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1.5 border-t border-black/[0.05] dark:border-white/10 tabular-nums">
                          <span className="text-[#6E6E73] dark:text-zinc-300 flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-[#FF9F0A]" />
                            {t('bud_cc_cutoff')}: <strong className="text-[#1D1D1F] dark:text-white">{formatShortIsoDate(cycleInfo.cutoffDate, language)}</strong>
                            {cycleInfo.daysUntilCutoff > 0 && (
                              <span className="text-[10px] text-[#0071E3] dark:text-[#5AC8FA] ml-1">
                                ({t('common_in_days', { days: cycleInfo.daysUntilCutoff })})
                              </span>
                            )}
                            {cycleInfo.daysUntilCutoff === 0 && (
                              <span className="text-[10px] text-[#B25000] dark:text-[#FF9F0A] font-semibold ml-1">
                                ({t('common_today')})
                              </span>
                            )}
                            {b.balanceAnchorDate && (
                              <span className="text-[10px] text-[#86868B] ml-1">· {t('bud_cc_from_date', { date: b.balanceAnchorDate })}</span>
                            )}
                          </span>

                          {cycleInfo.dueDate ? (
                            <span className="text-[#6E6E73] dark:text-zinc-300 flex items-center gap-1">
                              <Clock className="w-3 h-3 text-[#34C759]" />
                              {t('bud_cc_due')}: <strong className="text-[#1D1D1F] dark:text-white">{formatShortIsoDate(cycleInfo.dueDate, language)}</strong>
                              {cycleInfo.daysUntilDue !== null && cycleInfo.daysUntilDue > 0 && (
                                <span className="text-[10px] text-[#248A3D] dark:text-[#34C759] ml-1">
                                  ({t('common_in_days', { days: cycleInfo.daysUntilDue })})
                                </span>
                              )}
                              {cycleInfo.daysUntilDue === 0 && (
                                <span className="text-[10px] text-[#B25000] dark:text-[#FF9F0A] font-semibold ml-1">
                                  ({t('bud_cc_due_today')})
                                </span>
                              )}
                              {cycleInfo.isPastDue && cycleNetRemaining > 0 && (
                                <span className="text-[10px] text-[#D70015] dark:text-[#FF3B30] font-semibold ml-1">
                                  ({t('common_past_due')})
                                </span>
                              )}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenEditBudget(b)}
                              className="text-[10px] text-[#0071E3] hover:underline font-medium"
                            >
                              {t('bud_cc_add_due_day')}
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="bg-[#FF9F0A]/10 border border-[#FF9F0A]/30 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#B25000] dark:text-amber-300">
                          {t('bud_cc_setup_msg')}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenEditBudget(b)}
                          className="px-2.5 py-1 rounded-full bg-[#FF9F0A] text-black font-semibold text-[10px] shrink-0"
                        >
                          {t('bud_cc_setup_btn')}
                        </button>
                      </div>
                    )}

                    {/* Core Credit Card KPIs */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {cycleInfo ? t('bud_cc_charges') : t('bud_cc_credit_limit')}
                        </span>
                        <span className="text-xs font-bold tabular-nums text-[#D70015] dark:text-rose-400 block mt-0.5">
                          {cycleInfo
                            ? `${currencySymbol}${(cycleChargesTotal + currentCycleUnlistedAdjustment).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                            : `${currencySymbol}${ccCalc.baseCreditLimit.toLocaleString()}`}
                        </span>
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {cycleInfo ? t('bud_cc_payments_to_cycle') : t('bud_cc_overdraft_limit')}
                        </span>
                        <span className="text-xs font-bold tabular-nums text-[#248A3D] dark:text-emerald-400 block mt-0.5">
                          {cycleInfo
                            ? `${currencySymbol}${cyclePaymentsTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                            : `${ccCalc.overdraftPct}%`}
                        </span>
                        {cycleInfo && (
                          <span className="text-[9px] text-[#86868B] block tabular-nums">
                            {cyclePaymentsTotal > 0
                              ? `${cardPaymentsInCycle.length} ${cardPaymentsInCycle.length === 1 ? t('bud_cc_payment_singular') : t('bud_cc_payment_plural')}`
                              : paymentsMadeInWindowTotal > 0
                              ? t('bud_cc_prior_payment_short', { amount: `${currencySymbol}${paymentsMadeInWindowTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })
                              : t('bud_cc_no_payments')}
                          </span>
                        )}
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {cycleInfo ? t('bud_cc_statement_bal') : 'APR'}
                        </span>
                        <span className="text-xs font-bold tabular-nums text-[#1D1D1F] dark:text-white block mt-0.5">
                          {cycleInfo
                            ? `${currencySymbol}${statementBalanceAtCutoff.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                            : `${b.apr || 0}%`}
                        </span>
                        {cycleInfo && (
                          <span className="text-[9px] text-[#86868B] block tabular-nums">
                            {currentCycleUnlistedAdjustment > 0
                              ? t('bud_cc_incl_overdraft_short', { amount: `${currencySymbol}${currentCycleUnlistedAdjustment.toFixed(2)}` })
                              : priorUnpaidRemaining > 0
                              ? t('bud_cc_incl_prior_short', { amount: `${currencySymbol}${priorUnpaidRemaining.toFixed(2)}` })
                              : t('bud_cc_pending_short', { amount: `${currencySymbol}${remainingStatementDue.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                          </span>
                        )}
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">{t('bud_cc_total_used')}</span>
                        <span className="text-xs font-bold tabular-nums text-[#B25000] dark:text-amber-400 block mt-0.5">
                          {currencySymbol}{usedBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[9px] text-[#86868B] block tabular-nums">
                          {t('bud_cc_limit_short', { amount: `${currencySymbol}${ccCalc.baseCreditLimit.toLocaleString()}` })}
                        </span>
                      </div>
                    </div>

                    {/* Compact Historical Notice (only for closed cycles before anchor/start) */}
                    {cycleInfo && isHistoricalCardCycle && (
                      <div className="bg-white dark:bg-[#1f1f1f] border border-black/[0.05] dark:border-white/10 rounded-xl px-3 py-2 text-[10px] text-[#6E6E73] dark:text-zinc-400 leading-snug">
                        {isPreAnchorCycle && !isPreTrackingCycle
                          ? t('bud_cc_hist_pre_anchor', { date: b.balanceAnchorDate || '' })
                          : t('bud_cc_hist_pre_track', { label: formatMonthKeyLabel(cardTrackingStartCycle!, language) })}
                      </div>
                    )}

                    {/* Compact Cycle Breakdown (only shown when non-zero adjustments/carryover/credits exist) */}
                    {cycleInfo && !isHistoricalCardCycle && hasNonZeroCycleDetails && (
                      <div className="bg-white dark:bg-[#1f1f1f] border border-black/[0.05] dark:border-white/10 rounded-xl px-3 py-2 space-y-1 text-[11px] tabular-nums">
                        {priorUnpaidRemaining > 0 && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#B25000] dark:text-[#FF9F0A]">
                              {t('bud_cc_prior_unpaid')}
                            </span>
                            <span className="font-semibold text-[#D70015] dark:text-rose-400 shrink-0">
                              {currencySymbol}{priorUnpaidRemaining.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {priorCreditCarryover > 0 && (
                          <div className="flex items-center justify-between gap-2 text-[#248A3D] dark:text-emerald-400">
                            <span className="font-medium">
                              {t('bud_cc_prior_credit_carryover')}
                            </span>
                            <span className="font-semibold shrink-0">
                              -{currencySymbol}{priorCreditCarryover.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {paymentsMadeInWindowTotal > 0 && (
                          <div className="flex items-center justify-between gap-2 text-[#6E6E73] dark:text-zinc-300">
                            <span>{t('bud_cc_payments_to_prior')}</span>
                            <span className="font-semibold text-[#248A3D] dark:text-emerald-400 shrink-0">
                              -{currencySymbol}{paymentsMadeInWindowTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {currentCycleUnlistedAdjustment > 0 && (
                          <div className="flex items-center justify-between gap-2 text-[#B25000] dark:text-[#FF9F0A]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{t('bud_cc_extra_overdraft')}</span>
                              {onRecordCardOverdraftCharge && (
                                <button
                                  type="button"
                                  disabled={recalculatingId === b.id}
                                  onClick={async () => {
                                    setRecalculatingId(b.id);
                                    try {
                                      await onRecordCardOverdraftCharge(
                                        b.id,
                                        currentCycleUnlistedAdjustment,
                                        cycleInfo.cycleKey,
                                        false
                                      );
                                    } finally {
                                      setRecalculatingId(null);
                                    }
                                  }}
                                  className="px-2 py-0.5 rounded-full bg-[#FF9F0A]/15 hover:bg-[#FF9F0A]/25 text-[#B25000] dark:text-[#FF9F0A] text-[10px] font-semibold transition cursor-pointer"
                                >
                                  {t('bud_cc_register_btn')}
                                </button>
                              )}
                            </div>
                            <span className="font-semibold shrink-0">
                              +{currencySymbol}{currentCycleUnlistedAdjustment.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {cycleCreditsTotal > 0 && (
                          <div className="flex items-center justify-between text-[#6E6E73] dark:text-zinc-300">
                            <span>− {t('bud_cc_cashback_credits')} ({cardCreditsInCycle.length})</span>
                            <span className="font-semibold text-[#248A3D] dark:text-emerald-400">
                              -{currencySymbol}{cycleCreditsTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {paymentsInWindowForCurrentTotal > 0 && (
                          <div className="flex items-center justify-between text-[#6E6E73] dark:text-zinc-300">
                            <span>{t('bud_cc_early_payments')}</span>
                            <span className="font-semibold text-[#248A3D] dark:text-emerald-400">
                              -{currencySymbol}{paymentsInWindowForCurrentTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {postCutoffPaymentsTotal > 0 && (
                          <div className="flex items-center justify-between text-[#6E6E73] dark:text-zinc-300">
                            <span>{t('bud_cc_post_cutoff_line', { count: postCutoffPaymentsTowardDue.length })}</span>
                            <span className="font-semibold text-[#248A3D] dark:text-emerald-400">
                              -{currencySymbol}{postCutoffPaymentsTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tope Personal del Ciclo (only shown when configured) */}
                    {softCapEval.hasSoftCap && (
                      <div
                        className={`rounded-xl px-3 py-2 border space-y-1.5 ${
                          softCapEval.level === 'critical'
                            ? 'bg-[#FF3B30]/12 border-[#FF3B30]/40'
                            : softCapEval.level === 'warning'
                            ? 'bg-[#FF9F0A]/14 border-[#FF9F0A]/40'
                            : 'bg-white dark:bg-[#1f1f1f] border-black/[0.05] dark:border-white/10'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span
                            className={`font-bold flex items-center gap-1 ${
                              softCapEval.level === 'critical'
                                ? 'text-[#D70015] dark:text-[#FF3B30]'
                                : softCapEval.level === 'warning'
                                ? 'text-[#B25000] dark:text-[#FF9F0A]'
                                : 'text-[#1D1D1F] dark:text-white'
                            }`}
                          >
                            {softCapEval.level !== 'safe' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                            {t('bud_cc_soft_cap')}: {softCapEval.label}
                          </span>
                          <span className="text-[#6E6E73] dark:text-zinc-300 font-semibold">
                            {currencySymbol}{softCapEval.cycleSpent.toLocaleString('en-US', { minimumFractionDigits: 2 })} / {currencySymbol}{softCapEval.softCap.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div className="w-full bg-black/[0.08] dark:bg-white/10 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${Math.min(100, softCapEval.pct)}%`,
                              backgroundColor:
                                softCapEval.level === 'critical'
                                  ? '#FF3B30'
                                  : softCapEval.level === 'warning'
                                  ? '#FF9F0A'
                                  : '#34C759'
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Cuotas / Diferidos (only shown when configured) */}
                    {b.installments && b.installments.length > 0 && (
                      <div className="bg-white dark:bg-[#1f1f1f] border border-black/[0.05] dark:border-white/10 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="font-bold text-[#1D1D1F] dark:text-white flex items-center gap-1.5">
                            <Layers className="w-3.5 h-3.5 text-[#0071E3]" />
                            {t('bud_cc_installments')} ({installmentsSummary.activeCount})
                          </span>
                          <span className="text-[#B25000] dark:text-[#FF9F0A] font-semibold">
                            {t('bud_cc_committed', { amount: `${currencySymbol}${installmentsSummary.remainingCommittedTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {b.installments.map(inst => (
                            <div
                              key={inst.id}
                              className="flex items-center justify-between gap-2 text-[11px] bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 px-2.5 py-1.5 rounded-lg tabular-nums"
                            >
                              <div className="min-w-0 flex-1">
                                <span className={`font-medium truncate block ${inst.isActive ? 'text-[#1D1D1F] dark:text-white' : 'line-through text-[#86868B]'}`}>
                                  {inst.title} ({inst.monthsPaid}/{inst.termMonths} {t('bud_cc_quots_label')})
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-semibold text-[#1D1D1F] dark:text-white">
                                  {currencySymbol}{inst.monthlyQuota.toLocaleString('en-US', { minimumFractionDigits: 2 })}{t('bud_cc_per_mo')}
                                </span>
                                {onUpdateCardInstallments && inst.isActive && inst.monthsPaid < inst.termMonths && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextList = (b.installments || []).map(x => {
                                        if (x.id !== inst.id) return x;
                                        const nextPaid = Math.min(x.termMonths, (x.monthsPaid || 0) + 1);
                                        return { ...x, monthsPaid: nextPaid, isActive: nextPaid < x.termMonths };
                                      });
                                      onUpdateCardInstallments(b.id, nextList);
                                    }}
                                    className="px-2 py-0.5 rounded-full bg-[#34C759]/15 text-[#248A3D] dark:text-[#34C759] font-semibold text-[10px]"
                                    title={t('bud_cc_mark_quota_tip')}
                                  >
                                    {t('bud_cc_inst_plus_one')}
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Credit Utilization Bar */}
                    <div className="space-y-1.5 pt-0.5">
                      <div className="flex justify-between text-[11px] text-[#86868B] tabular-nums">
                        <span>
                          {t('bud_cc_utilization_pct', { pct: utilizationPct })}
                          {installmentsSummary.remainingCommittedTotal > 0 ? t('bud_cc_incl_installments') : ''}
                        </span>
                        <span className="text-[#248A3D] dark:text-emerald-400 font-semibold">
                          {t('bud_cc_available_amt', { amount: `${currencySymbol}${availableCredit.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                        </span>
                      </div>
                      <div className="w-full bg-[#E5E5EA] dark:bg-[#121212] h-2 rounded-full overflow-hidden border border-black/[0.04] dark:border-[#292929]">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${utilizationPct}%`,
                            backgroundColor: usedBalance > ccCalc.baseCreditLimit ? '#FF3B30' : (b.color || '#FF9F0A')
                          }}
                        />
                      </div>
                      {usedBalance > ccCalc.baseCreditLimit && (
                        <span className="text-[10px] text-[#B25000] dark:text-amber-400 block tabular-nums">
                          {t('bud_cc_overdraft_over_base', { amount: `${currencySymbol}${(usedBalance - ccCalc.baseCreditLimit).toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                        </span>
                      )}
                    </div>

                    {/* Expandable Cycle Charges & Payments List */}
                    {cycleInfo && (
                      <div className="pt-1 border-t border-black/[0.05] dark:border-[#262626] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedCardCycles(prev => ({ ...prev, [b.id]: !prev[b.id] }))}
                            className="text-[11px] text-[#1D1D1F] dark:text-zinc-300 flex items-center gap-1 bg-white dark:bg-[#222] border border-black/[0.06] dark:border-transparent px-2.5 py-1 rounded-full font-medium transition"
                          >
                            {isCycleLedgerExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            <span>
                              {isCycleLedgerExpanded ? t('bud_cc_hide_movs') : t('bud_cc_view_movs')} {t('bud_cc_cycle_movs', { count: cycleAllTxs.length })}
                            </span>
                          </button>
                        </div>

                        {isCycleLedgerExpanded && (
                          <div className="space-y-1 max-h-56 overflow-y-auto pr-1 scrollbar-thin">
                            {cycleAllTxs.length === 0 ? (
                              <div className="bg-white dark:bg-[#1f1f1f] rounded-xl p-3 text-center text-[11px] text-[#86868B]">
                                {t('bud_cc_no_cycle_movs', { period: cycleInfo.periodLabel })}
                              </div>
                            ) : (
                              cycleAllTxs.map(({ tx: txItem, role }) => {
                                const isPayment = role === 'cycle_payment' || role === 'cycle_settlement' || role === 'cycle_credit';
                                return (
                                  <div
                                    key={`${txItem.id}_${role}`}
                                    className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-xl bg-white dark:bg-[#1f1f1f] border border-black/[0.03] dark:border-transparent text-xs"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-medium text-[#1D1D1F] dark:text-zinc-200 truncate">
                                          {txItem.title}
                                        </span>
                                        {role === 'cycle_payment' && (
                                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-[#34C759]/15 text-[#248A3D] dark:text-[#34C759] shrink-0">
                                            {t('bud_cc_pay_this_cycle')}
                                          </span>
                                        )}
                                        {role === 'cycle_settlement' && (
                                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-[#0071E3]/15 text-[#0071E3] dark:text-[#5AC8FA] shrink-0">
                                            {t('bud_cc_pay_post_cutoff')}
                                          </span>
                                        )}
                                        {role === 'cycle_credit' && (
                                          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-[#34C759]/15 text-[#248A3D] dark:text-[#34C759] shrink-0">
                                            {t('bud_cc_cashback_credits')}
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[10px] text-[#86868B] block tabular-nums">
                                        {txItem.date} • {tCat(txItem.category)}
                                        {txItem.statementCycle ? ` • ${t('bud_cc_stmt_tag', { cycle: txItem.statementCycle })}` : ''}
                                      </span>
                                    </div>
                                    <span
                                      className={`font-semibold tabular-nums shrink-0 ${
                                        isPayment ? 'text-[#248A3D] dark:text-[#34C759]' : 'text-[#1D1D1F] dark:text-white'
                                      }`}
                                    >
                                      {isPayment ? '+' : '-'}{currencySymbol}{Number(txItem.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                    </span>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* LOAN ACCOUNT VIEW + MONTHLY QUOTAS */}
                {isLoan && (
                  <div className="space-y-3 bg-[#F5F5F7] dark:bg-[#171717] p-3.5 rounded-2xl border border-black/[0.04] dark:border-[#262626]">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">
                          {loanRatePeriod === 'monthly' ? t('bud_loan_monthly_rate') : t('bud_loan_interest_apr')}
                        </span>
                        <span className="text-xs font-bold tabular-nums text-[#8944AB] dark:text-purple-400 block mt-0.5">
                          {b.apr || 0}%
                        </span>
                        <span className="text-[9px] text-[#86868B] block tabular-nums">
                          {monthlyRatePct.toFixed(2)}%{t('bud_cc_per_mo')} • {loanCalcMethod === 'flat' ? t('bud_loan_flat') : t('bud_loan_amort')}
                        </span>
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">{t('bud_loan_principal')}</span>
                        <span className="text-xs font-bold tabular-nums text-[#1D1D1F] dark:text-white block mt-0.5">{currencySymbol}{loanPrincipal.toLocaleString()}</span>
                        <span className="text-[9px] text-[#86868B] block tabular-nums">
                          {t('bud_loan_total_int_short', { amount: `${currencySymbol}${totalLoanInterest.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                        </span>
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">{t('bud_loan_rem_principal')}</span>
                        <span className="text-xs font-bold tabular-nums text-[#D70015] dark:text-rose-400 block mt-0.5">
                          {currencySymbol}{usedBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                        {loanQuotas.length > 0 && (
                          <span className="text-[9px] text-[#86868B] block tabular-nums">
                            {t('bud_loan_rem_int_short', { amount: `${currencySymbol}${remainingLoanInterest.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                          </span>
                        )}
                      </div>
                      <div className="bg-white dark:bg-[#1f1f1f] p-2.5 rounded-xl text-center border border-black/[0.03] dark:border-transparent">
                        <span className="text-[10px] text-[#86868B] block">{t('bud_loan_monthly_quota')}</span>
                        <span className="text-xs font-bold tabular-nums text-[#248A3D] dark:text-emerald-400 block mt-0.5">
                          {currencySymbol}{computedQuota.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[9px] text-[#86868B] block tabular-nums">
                          {loanQuotas.length > 0
                            ? t('bud_loan_payoff_left', { amount: `${currencySymbol}${totalLoanPayoffLeft.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })
                            : t('bud_loan_repay_total', { amount: `${currencySymbol}${(loanPrincipal + totalLoanInterest).toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                        </span>
                      </div>
                    </div>

                    {/* Loan Payoff Progress */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#86868B] tabular-nums">
                        <span>{t('bud_loan_paid_off')}: {loanPaidOffPct}%</span>
                        <span className="text-[#1D1D1F] dark:text-zinc-300 font-medium">
                          {b.loanTermMonths ? t('bud_loan_term_months', { term: b.loanTermMonths }) : ''}
                          {loanQuotas.length > 0
                            ? t('bud_loan_quotas_paid_of', { paid: paidQuotasCount, total: loanQuotas.length })
                            : t('bud_loan_no_schedule')}
                        </span>
                      </div>
                      <div className="w-full bg-[#E5E5EA] dark:bg-[#121212] h-2 rounded-full overflow-hidden border border-black/[0.04] dark:border-[#292929]">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${loanPaidOffPct}%`,
                            backgroundColor: b.color || '#AF52DE'
                          }}
                        />
                      </div>
                    </div>

                    {/* Existing unlinked transfer/payment notice */}
                    {unlinkedLoanTotal > 0 && loanQuotas.length > 0 && nextDueQuota && (
                      <div className="bg-[#0071E3]/10 border border-[#0071E3]/25 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="text-[#0071E3] dark:text-blue-300 font-semibold block tabular-nums">
                            {t('bud_loan_unlinked_warn')}: {currencySymbol}{unlinkedLoanTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </span>
                          <span className="text-[10px] text-[#6E6E73] dark:text-zinc-400 block mt-0.5 tabular-nums">
                            {unlinkedLoanTotal >= nextDueQuota.amount - 1.0
                              ? t('bud_loan_covers_quota', { num: nextDueQuota.quotaNumber })
                              : t('bud_loan_rem_finish_quota', {
                                  num: nextDueQuota.quotaNumber,
                                  amount: `${currencySymbol}${Math.max(0, nextDueQuota.amount - unlinkedLoanTotal).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                                })}
                          </span>
                        </div>
                        {onReconcileLoanPayments && unlinkedLoanTotal >= nextDueQuota.amount - 1.0 && (
                          <button
                            type="button"
                            onClick={() => onReconcileLoanPayments(b.id)}
                            className="bg-[#0071E3] hover:bg-[#0077ED] text-white px-2.5 py-1.5 rounded-full text-[11px] font-semibold shrink-0 transition"
                          >
                            {t('bud_loan_apply_quotas_btn')}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Next Due Quota Quick Banner */}
                    {nextDueQuota && (() => {
                      const coveredByTransfer = unlinkedLoanTotal >= nextDueQuota.amount - 1.0;
                      const quotaPaidSoFar = Number(nextDueQuota.paidAmount || 0);
                      const quotaRemaining = Math.max(0, Number((nextDueQuota.amount - quotaPaidSoFar).toFixed(2)));
                      const partialRemDue = Math.max(0, Number((quotaRemaining - unlinkedLoanTotal).toFixed(2)));
                      void partialRemDue;
                      return (
                        <div className="bg-[#AF52DE]/10 border border-[#AF52DE]/25 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[#8944AB] dark:text-purple-300 font-semibold tabular-nums">
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              <span>{t('bud_loan_next_quota', { num: nextDueQuota.quotaNumber })} • {t('bud_loan_due_date', { date: nextDueQuota.dueDate })}</span>
                            </div>
                            <span className="text-[10px] text-[#6E6E73] dark:text-zinc-400 block mt-0.5 tabular-nums">
                              {t('tx_principal_short')}: {currencySymbol}{nextDueQuota.principalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} • {t('tx_interest_short')}: {currencySymbol}{nextDueQuota.interestAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                            {quotaPaidSoFar > 0 && (
                              <span className="text-[10px] text-[#248A3D] dark:text-[#34C759] font-medium block mt-0.5 tabular-nums">
                                {t('bud_loan_paid_sofar')}: {currencySymbol}{quotaPaidSoFar.toLocaleString('en-US', { minimumFractionDigits: 2 })} • {t('bud_loan_left_to_pay')}: {currencySymbol}{quotaRemaining.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {onOpenPayLoanQuota && (
                              <button
                                type="button"
                                onClick={() => onOpenPayLoanQuota(b, nextDueQuota)}
                                className="bg-[#AF52DE] hover:bg-purple-600 text-white px-3 py-1.5 rounded-full text-[11px] font-semibold transition tabular-nums"
                              >
                                {quotaPaidSoFar > 0
                                  ? t('bud_loan_pay_remaining', { amount: `${currencySymbol}${quotaRemaining.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })
                                  : t('bud_loan_pay_quota', { amount: `${currencySymbol}${nextDueQuota.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                              </button>
                            )}
                            {coveredByTransfer && onToggleLoanQuotaPaid && (
                              <button
                                type="button"
                                onClick={() => onToggleLoanQuotaPaid(b.id, nextDueQuota.id)}
                                className="bg-[#0071E3] hover:bg-[#0077ED] text-white px-2.5 py-1.5 rounded-full text-[11px] font-semibold transition"
                              >
                                {t('bud_loan_apply_transfer')}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Quotas Controls Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-black/[0.06] dark:border-[#262626]">
                      <div className="flex items-center gap-2">
                        {loanQuotas.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedLoans(prev => ({ ...prev, [b.id]: !prev[b.id] }))}
                            className="text-[11px] text-[#1D1D1F] dark:text-zinc-300 dark:hover:text-white flex items-center gap-1 bg-white dark:bg-[#222] border border-black/[0.06] dark:border-transparent px-2.5 py-1 rounded-full transition font-medium"
                          >
                            {isScheduleExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            <span>
                              {isScheduleExpanded ? t('bud_loan_hide_quotas') : t('bud_loan_follow_quotas')}{' '}
                              {t('bud_loan_monthly_quotas_btn', { paid: paidQuotasCount, total: loanQuotas.length })}
                            </span>
                          </button>
                        )}
                        {loanQuotas.length === 0 && onGenerateLoanQuotas && loanPrincipal > 0 && (
                          <button
                            type="button"
                            onClick={() => onGenerateLoanQuotas(b.id)}
                            className="text-[11px] text-[#0E0E11] dark:text-[#ECC7EC] flex items-center gap-1 border border-black/[0.14] dark:border-white/[0.18] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] px-2.5 py-1 rounded-full transition font-medium cursor-pointer"
                          >
                            <Calculator className="w-3.5 h-3.5" />
                            <span>{t('bud_loan_autogen_quotas')}</span>
                          </button>
                        )}
                      </div>

                      {onAddLoanQuota && (
                        <button
                          type="button"
                          onClick={() => (addingQuotaLoanId === b.id ? setAddingQuotaLoanId(null) : openInlineAddQuota(b))}
                          className="text-[11px] text-[#248A3D] dark:text-emerald-400 flex items-center gap-1 bg-[#34C759]/12 hover:bg-[#34C759]/20 border border-[#34C759]/25 px-2.5 py-1 rounded-full transition font-medium"
                        >
                          <Plus className="w-3 h-3" />
                          <span>{addingQuotaLoanId === b.id ? t('common_cancel') : t('bud_loan_create_quota')}</span>
                        </button>
                      )}
                    </div>

                    {/* Inline Create Quota Form */}
                    {addingQuotaLoanId === b.id && (
                      <form onSubmit={e => handleSaveInlineQuota(e, b.id)} className="bg-white dark:bg-[#121212] border border-black/[0.06] dark:border-[#2d2d2d] rounded-xl p-3 space-y-2.5">
                        <span className="text-[11px] font-semibold text-[#1D1D1F] dark:text-white block">{t('bud_loan_add_monthly_quota')}</span>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="text-[10px] text-[#86868B] block mb-0.5">{t('bud_loan_due_date_col')}</label>
                            <input
                              type="date"
                              required
                              value={newQuotaDueDate}
                              onChange={e => setNewQuotaDueDate(e.target.value)}
                              className="w-full bg-[#F5F5F7] dark:bg-[#1b1b1b] border border-black/[0.08] dark:border-[#333] rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-[#86868B] block mb-0.5">{t('bud_loan_principal_col', { currency: currencySymbol })}</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0.00"
                              value={newQuotaPrincipal}
                              onChange={e => {
                                const p = e.target.value;
                                setNewQuotaPrincipal(p);
                                const sum = (parseFloat(p) || 0) + (parseFloat(newQuotaInterest) || 0);
                                if (sum > 0) setNewQuotaAmount(sum.toFixed(2));
                              }}
                              className="w-full bg-[#F5F5F7] dark:bg-[#1b1b1b] border border-black/[0.08] dark:border-[#333] rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-[#86868B] block mb-0.5">{t('bud_loan_interest_col', { currency: currencySymbol })}</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0.00"
                              value={newQuotaInterest}
                              onChange={e => {
                                const intr = e.target.value;
                                setNewQuotaInterest(intr);
                                const sum = (parseFloat(newQuotaPrincipal) || 0) + (parseFloat(intr) || 0);
                                if (sum > 0) setNewQuotaAmount(sum.toFixed(2));
                              }}
                              className="w-full bg-[#F5F5F7] dark:bg-[#1b1b1b] border border-black/[0.08] dark:border-[#333] rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-[#86868B] block mb-0.5">{t('bud_loan_quota_total_col', { currency: currencySymbol })}</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              required
                              placeholder="0.00"
                              value={newQuotaAmount}
                              onChange={e => setNewQuotaAmount(e.target.value)}
                              className="w-full bg-[#F5F5F7] dark:bg-[#1b1b1b] border border-black/[0.08] dark:border-[#333] rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white font-semibold tabular-nums"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="submit"
                            className="bg-[#34C759] hover:bg-emerald-500 text-black px-3 py-1 rounded-full text-[11px] font-semibold"
                          >
                            {t('bud_loan_save_quota')}
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Expandable Monthly Quotas Schedule */}
                    {isScheduleExpanded && loanQuotas.length > 0 && (
                      <div className="space-y-1 max-h-60 overflow-y-auto pr-1 scrollbar-thin pt-1">
                        {loanQuotas.map(q => {
                          const quotaPaid = Number(q.paidAmount || 0);
                          const quotaRem = Math.max(0, Number((q.amount - quotaPaid).toFixed(2)));
                          return (
                            <div
                              key={q.id}
                              className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-xl bg-white dark:bg-[#1d1d1d] hover:bg-[#F2F2F7] dark:hover:bg-[#242424] border border-black/[0.03] dark:border-transparent transition text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (q.isPaid) {
                                    onToggleLoanQuotaPaid && onToggleLoanQuotaPaid(b.id, q.id);
                                  } else if (onOpenPayLoanQuota) {
                                    onOpenPayLoanQuota(b, q);
                                  } else if (onToggleLoanQuotaPaid) {
                                    onToggleLoanQuotaPaid(b.id, q.id);
                                  }
                                }}
                                className="flex items-center gap-2 min-w-0 flex-1 text-left"
                              >
                                {q.isPaid ? (
                                  <CheckSquare className="w-4 h-4 text-[#AF52DE] shrink-0" />
                                ) : (
                                  <Square className="w-4 h-4 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-zinc-300 shrink-0" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className={`font-medium truncate tabular-nums ${q.isPaid ? 'line-through text-[#86868B]' : 'text-[#1D1D1F] dark:text-zinc-200'}`}>
                                      {t('default_quota_label', { num: q.quotaNumber })} • {q.dueDate}
                                    </span>
                                    {!q.isPaid && quotaPaid > 0 && (
                                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-[#34C759]/15 text-[#248A3D] dark:text-[#34C759] tabular-nums">
                                        {t('bud_loan_quota_paid_amt', { amount: `${currencySymbol}${quotaPaid.toFixed(2)}` })}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[10px] text-[#86868B] block tabular-nums">
                                    {t('bud_loan_prin_short')}: {currencySymbol}{q.principalAmount.toFixed(2)} | {t('bud_loan_int_short')}: {currencySymbol}{q.interestAmount.toFixed(2)} | {t('bud_bal_short')}: {currencySymbol}{q.remainingBalance.toFixed(2)}
                                  </span>
                                </div>
                              </button>
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="text-right">
                                  <span className={`font-semibold tabular-nums block ${q.isPaid ? 'line-through text-[#86868B]' : 'text-[#1D1D1F] dark:text-white'}`}>
                                    {currencySymbol}{q.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                  </span>
                                  {!q.isPaid && quotaPaid > 0 && (
                                    <span className="text-[10px] text-[#AF52DE] font-medium tabular-nums block">
                                      {t('bud_loan_quota_rem_amt', { amount: `${currencySymbol}${quotaRem.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                                    </span>
                                  )}
                                </div>
                                {!q.isPaid && onOpenPayLoanQuota && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPayLoanQuota(b, q)}
                                    className="text-[10px] font-semibold px-2 py-1 rounded-full bg-[#AF52DE]/15 hover:bg-[#AF52DE]/25 text-[#8944AB] dark:text-purple-300 transition"
                                  >
                                    {quotaPaid > 0 ? t('bud_loan_pay_partial_btn') : t('bud_loan_pay_btn')}
                                  </button>
                                )}
                                {onDeleteLoanQuota && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteLoanQuota(b.id, q.id)}
                                    className="text-[#86868B] hover:text-[#D70015] dark:hover:text-rose-400 p-0.5"
                                    title={t('bud_loan_delete_quota_tip')}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {totalPaymentsMade > 0 && (
                      <div className="text-[11px] text-[#248A3D] dark:text-emerald-400 pt-1 space-y-0.5 tabular-nums">
                        <div className="flex items-center justify-between">
                          <span>{t('bud_loan_total_payments_rec')}</span>
                          <span className="font-semibold">{currencySymbol}{totalPaymentsMade.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[#6E6E73] dark:text-zinc-400">
                          <span>{t('bud_loan_applied_split')}</span>
                          <span>
                            <span className="text-[#8944AB] dark:text-purple-300 font-medium">
                              {t('bud_loan_prin_short')}: {currencySymbol}{totalLoanPrincipalPaid.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                            {' • '}
                            <span className="text-[#B25000] dark:text-amber-300 font-medium">
                              {t('bud_loan_int_short')}: {currencySymbol}{totalLoanInterestPaid.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </span>
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Monthly Spending / Cycle / Quota Progress */}
                {(!isLiquidAccount || effectiveLimit > 0) && (() => {
                  const progressTarget = isLoan ? computedQuota : effectiveLimit;
                  const progressCurrent = isLoan
                    ? currentMonthLoanPaid
                    : isCreditCard && cycleInfo
                    ? cycleChargesTotal
                    : isLiquidAccount
                    ? directOutflows
                    : spent;
                  const progressPct = progressTarget > 0 ? Math.min(Math.round((progressCurrent / progressTarget) * 100), 100) : 0;
                  const isBarOver = !isLoan && progressTarget > 0 && progressCurrent > progressTarget;
                  return (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-[#6E6E73] dark:text-[#9b9b9b] tabular-nums">
                        <span>
                          {isLoan
                            ? t('bud_prog_this_month_paid')
                            : isCreditCard && cycleInfo
                            ? t('bud_prog_cycle_charges', { label: cycleInfo.label })
                            : t('bud_prog_month_spent')}
                          : {currencySymbol}{progressCurrent.toFixed(2)}
                        </span>
                        <span className={isBarOver ? 'text-[#D70015] dark:text-rose-400 font-bold' : 'text-[#1D1D1F] dark:text-white font-semibold'}>
                          {isLoan ? t('bud_loan_monthly_quota') : isCreditCard ? t('bud_std_cycle_limit') : t('bud_std_monthly_limit')}: {currencySymbol}{progressTarget.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="w-full bg-[#E5E5EA] dark:bg-[#191919] h-2 rounded-full overflow-hidden border border-black/[0.04] dark:border-[#2d2d2d]">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${progressPct}%`,
                            backgroundColor: isBarOver ? '#FF3B30' : isLoan ? '#AF52DE' : (b.color || '#34C759')
                          }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-[#86868B] tabular-nums">
                        <span>
                          {isLoan
                            ? t('bud_prog_pct_of_quota', { pct: progressPct })
                            : isCreditCard && cycleInfo
                            ? t('bud_prog_pct_of_cycle', { pct: progressPct })
                            : t('bud_prog_pct_of_month', { pct: progressPct })}
                        </span>
                        {isBarOver && <span className="text-[#D70015] dark:text-rose-400 font-semibold">{t('bud_prog_over_limit')}</span>}
                      </div>
                    </div>
                  );
                })()}

                {/* Items Belonging to This Budget (Standard budgets ONLY) */}
                {isStandard && items.length > 0 && (
                  <div className="space-y-2 bg-[#F5F5F7] dark:bg-[#171717] p-3 rounded-2xl border border-black/[0.04] dark:border-[#262626]">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-[#1D1D1F] dark:text-white">
                        {t('bud_std_belonging_items', { paid: paidItemsCount, total: items.length })}
                      </span>
                      <span className="text-[10px] text-[#86868B] tabular-nums">
                        {t('bud_std_items_sum')}: {currencySymbol}{itemsSum.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </span>
                    </div>

                    <div className="space-y-1 pt-1 max-h-48 overflow-y-auto pr-1 scrollbar-thin">
                      {items.map(item => (
                        <div
                          key={item.id}
                          onClick={() => onToggleItemPaid(b.id, item.id)}
                          className="flex items-center gap-2.5 py-1.5 px-2 rounded-xl hover:bg-white dark:hover:bg-[#222] cursor-pointer group transition select-none"
                        >
                          {item.isPaid ? (
                            <CheckSquare className="w-4 h-4 text-[#0071E3] shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-[#86868B] group-hover:text-[#1D1D1F] dark:group-hover:text-zinc-300 shrink-0" />
                          )}
                          <span className={`text-xs flex-1 transition ${item.isPaid ? 'line-through text-[#86868B]' : 'text-[#1D1D1F] dark:text-zinc-200'}`}>
                            {item.name}
                          </span>
                          <span className={`text-xs font-semibold shrink-0 transition tabular-nums ${item.isPaid ? 'line-through text-[#86868B]' : 'text-[#1D1D1F] dark:text-white'}`}>
                            {currencySymbol}{Number(item.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      ))}
                    </div>

                    {extraExpenses > 0 && (
                      <div className="flex justify-between items-center text-[11px] text-[#86868B] pt-2 border-t border-black/[0.06] dark:border-[#262626] px-1 tabular-nums">
                        <span>{t('bud_std_extra_buffer')}</span>
                        <span className="font-semibold text-[#1D1D1F] dark:text-zinc-300">
                          {currencySymbol}{extraExpenses.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between items-center text-[11px] text-[#6E6E73] dark:text-[#aaa] pt-1.5 border-t border-black/[0.06] dark:border-[#242424] px-1 font-medium tabular-nums">
                      <span>{t('bud_std_total_calc')}</span>
                      <span className="font-bold text-[#1D1D1F] dark:text-white">
                        {currencySymbol}{(itemsSum + extraExpenses).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
