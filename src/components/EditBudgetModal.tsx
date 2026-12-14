import React, { useState, useEffect } from 'react';
import { X, Wallet, Building2, CreditCard, Landmark, Plus, Trash2, CheckSquare, Square, Users, LogOut } from 'lucide-react';
import { Budget, BudgetItem } from './BudgetsPage';
import {
  LoanQuota,
  LoanCalcMethod,
  LoanRatePeriod,
  CardInstallment,
  calculateCreditCardMonthlyLimit,
  calculateLoanMonthlyQuota,
  generateLoanQuotasSchedule,
  parseDayOfMonth,
  getActiveCreditCardCycleKey,
  getCreditCardCycleForMonth,
  formatShortIsoDate,
  calculateLiquidAccountLedgerSummary,
  calculateCreditCardUsedFromAnchor,
  getTodayIsoLocal,
  normalizeEmail,
  isValidEmailAddress,
  dedupeEmails,
  isBudgetOwnedByUser
} from '../utils/financeMath';

interface EditBudgetModalProps {
  budget: Budget | null;
  transactions?: any[];
  onClose: () => void;
  availableCategories: string[];
  currencySymbol: string;
  colors?: string[];
  currentUserUid?: string;
  currentUserEmail?: string;
  onLeaveSharedBudget?: (budgetId: string) => Promise<void>;
  onSave: (budgetId: string, updated: Partial<Budget>) => Promise<void>;
}

const DEFAULT_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#f43f5e', '#6366f1'];

export default function EditBudgetModal({
  budget,
  transactions = [],
  onClose,
  availableCategories,
  currencySymbol,
  colors = DEFAULT_COLORS,
  currentUserUid,
  currentUserEmail = '',
  onLeaveSharedBudget,
  onSave
}: EditBudgetModalProps) {
  const [accountType, setAccountType] = useState<Budget['accountType']>('standard');
  const [category, setCategory] = useState('Groceries');
  const [description, setDescription] = useState('');
  const [limit, setLimit] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [accountBalance, setAccountBalance] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [balanceAnchorDate, setBalanceAnchorDate] = useState('');
  const [creditUsedBalance, setCreditUsedBalance] = useState('');
  const [cardBalanceMode, setCardBalanceMode] = useState<'today' | 'at_anchor'>('today');
  const [cardAnchorUsedInput, setCardAnchorUsedInput] = useState('');
  const [apr, setApr] = useState('');
  const [overdraftPercentage, setOverdraftPercentage] = useState('');
  const [cutoffDate, setCutoffDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [trackingStartCycle, setTrackingStartCycle] = useState('');
  const [softCap, setSoftCap] = useState('');
  const [softCapUsd, setSoftCapUsd] = useState('');
  const [installments, setInstallments] = useState<CardInstallment[]>([]);
  const [instTitle, setInstTitle] = useState('');
  const [instTotalAmount, setInstTotalAmount] = useState('');
  const [instTermMonths, setInstTermMonths] = useState('12');
  const [instMonthsPaid, setInstMonthsPaid] = useState('0');
  const [instChargeDay, setInstChargeDay] = useState('');
  const [loanTermMonths, setLoanTermMonths] = useState('12');
  const [loanStartDate, setLoanStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [loanCalcMethod, setLoanCalcMethod] = useState<LoanCalcMethod>('amortized');
  const [loanRatePeriod, setLoanRatePeriod] = useState<LoanRatePeriod>('annual');
  const [customMonthlyQuota, setCustomMonthlyQuota] = useState('');
  const [loanQuotas, setLoanQuotas] = useState<LoanQuota[]>([]);
  const [extraExpenses, setExtraExpenses] = useState('');
  const [items, setItems] = useState<BudgetItem[]>([]);
  const [itemName, setItemName] = useState('');
  const [itemAmount, setItemAmount] = useState('');
  const [color, setColor] = useState(colors[0] || '#10b981');
  const [sharedWithEmails, setSharedWithEmails] = useState<string[]>([]);
  const [shareEmailInput, setShareEmailInput] = useState('');
  const [shareEmailError, setShareEmailError] = useState<string | null>(null);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (budget) {
      const ratePeriod: LoanRatePeriod = budget.loanRatePeriod || 'annual';
      const calcMethod: LoanCalcMethod = budget.loanCalcMethod || 'amortized';
      const basePrincipal = Number(budget.creditLimit ?? budget.limit ?? 0);
      const formulaQuota = calculateLoanMonthlyQuota(basePrincipal, Number(budget.apr || 0), Number(budget.loanTermMonths || 12), {
        ratePeriod,
        calcMethod
      });
      const isCustomQuota =
        budget.monthlyQuota !== undefined &&
        budget.monthlyQuota > 0 &&
        Math.abs(budget.monthlyQuota - formulaQuota) > 0.05;

      setAccountType(budget.accountType || 'standard');
      setCategory(budget.name || budget.category || availableCategories[0] || 'Groceries');
      setDescription(budget.description || '');
      setLimit(budget.limit > 0 ? String(budget.limit) : '');
      setCreditLimit(budget.creditLimit !== undefined ? String(budget.creditLimit) : '');
      const currentLiquidBal = Number(budget.accountBalance) || 0;
      setAccountBalance(String(currentLiquidBal));
      if (budget.accountType === 'bank_account' || budget.accountType === 'debit_account') {
        const liqSum = calculateLiquidAccountLedgerSummary(budget, transactions);
        const resolvedOpening =
          budget.openingBalance !== undefined
            ? Number(budget.openingBalance)
            : Number((currentLiquidBal - liqSum.allTimeLedgerNet).toFixed(2));
        setOpeningBalance(String(resolvedOpening));
        setBalanceAnchorDate(budget.balanceAnchorDate || getTodayIsoLocal());
        setCreditUsedBalance('');
      } else if (budget.accountType === 'credit_card') {
        const currentUsed = Number(budget.actualUsedAmount) || 0;
        const resolvedOpening =
          budget.openingBalance !== undefined && budget.openingBalance !== null
            ? Math.max(0, Number(budget.openingBalance))
            : 0;
        const cleanAnchorOnOpen =
          budget.balanceAnchorDate && /^\d{4}-\d{2}-\d{2}$/.test(budget.balanceAnchorDate.trim().slice(0, 10))
            ? budget.balanceAnchorDate.trim().slice(0, 10)
            : undefined;
        let initialUsedDisplay = currentUsed;
        if (cleanAnchorOnOpen) {
          const rolledOnOpen = calculateCreditCardUsedFromAnchor(
            {
              ...budget,
              accountType: 'credit_card',
              openingBalance: resolvedOpening,
              balanceAnchorDate: cleanAnchorOnOpen
            },
            transactions
          );
          const diffFromRolled = Number((currentUsed - rolledOnOpen.usedToday).toFixed(2));
          const trackedCharges = rolledOnOpen.postAnchorSummary.trackedCharges;
          const isStaleMismatch =
            Math.abs(diffFromRolled) > 0.01 &&
            (diffFromRolled < 0 ||
              trackedCharges <= 0.01 ||
              diffFromRolled > Math.max(1500, trackedCharges * 0.35));
          if (isStaleMismatch) {
            initialUsedDisplay = rolledOnOpen.usedToday;
          }
        }
        setOpeningBalance(String(resolvedOpening));
        setBalanceAnchorDate(cleanAnchorOnOpen || '');
        setCreditUsedBalance(String(initialUsedDisplay));
        setCardBalanceMode('today');
        setCardAnchorUsedInput(String(resolvedOpening));
        setTrackingStartCycle(budget.trackingStartCycle || '');
      } else {
        setOpeningBalance('');
        setBalanceAnchorDate('');
        setCreditUsedBalance('');
        setCardBalanceMode('today');
        setCardAnchorUsedInput('');
        setTrackingStartCycle('');
      }
      setApr(budget.apr !== undefined ? String(budget.apr) : '');
      setOverdraftPercentage(budget.overdraftPercentage !== undefined ? String(budget.overdraftPercentage) : '');
      setLoanTermMonths(budget.loanTermMonths ? String(budget.loanTermMonths) : '12');
      setLoanStartDate(budget.loanStartDate || new Date().toISOString().split('T')[0]);
      setLoanCalcMethod(calcMethod);
      setLoanRatePeriod(ratePeriod);
      setCustomMonthlyQuota(isCustomQuota ? String(budget.monthlyQuota) : '');
      setLoanQuotas(budget.accountType === 'loan' && budget.loanQuotas ? [...budget.loanQuotas] : []);
      setExtraExpenses(budget.extraExpenses !== undefined && budget.extraExpenses > 0 ? String(budget.extraExpenses) : '');
      setItems(budget.items ? [...budget.items] : []);
      setItemName('');
      setItemAmount('');
      setColor(budget.color || colors[0] || '#10b981');
      const parsedCutoff = parseDayOfMonth(budget.cutoffDate);
      const parsedDue = parseDayOfMonth(budget.dueDate);
      setCutoffDate(parsedCutoff ? String(parsedCutoff) : budget.cutoffDate || '');
      setDueDate(parsedDue ? String(parsedDue) : budget.dueDate || '');
      setSoftCap(budget.softCap && budget.softCap > 0 ? String(budget.softCap) : '');
      setSoftCapUsd(budget.softCapUsd && budget.softCapUsd > 0 ? String(budget.softCapUsd) : '');
      setInstallments(budget.installments ? [...budget.installments] : []);
      setInstTitle('');
      setInstTotalAmount('');
      setInstMonthsPaid('0');
      setInstChargeDay('');
      setSharedWithEmails(dedupeEmails(budget.sharedWithEmails || [], 15));
      setShareEmailInput('');
      setShareEmailError(null);
      setConfirmingLeave(false);
    }
  }, [budget]);

  if (!budget) return null;

  const isOwner = !currentUserUid || isBudgetOwnedByUser(budget, currentUserUid, currentUserEmail);

  const handleAddShareEmail = () => {
    const clean = normalizeEmail(shareEmailInput);
    const myEmail = normalizeEmail(currentUserEmail);
    setShareEmailError(null);
    if (!clean) return;
    if (!isValidEmailAddress(clean)) {
      setShareEmailError('Enter a valid email address.');
      return;
    }
    if (myEmail && clean === myEmail) {
      setShareEmailError('You are already the owner of this account.');
      return;
    }
    if (sharedWithEmails.includes(clean)) {
      setShareEmailError('This email is already added.');
      return;
    }
    if (sharedWithEmails.length >= 15) {
      setShareEmailError('Maximum 15 collaborators per shared account.');
      return;
    }
    setSharedWithEmails(prev => dedupeEmails([...prev, clean], 15));
    setShareEmailInput('');
  };

  const handleAddInstallment = () => {
    const total = parseFloat(instTotalAmount);
    const term = Math.max(1, Math.floor(parseFloat(instTermMonths) || 12));
    const paid = Math.min(term, Math.max(0, Math.floor(parseFloat(instMonthsPaid) || 0)));
    if (!instTitle.trim() || isNaN(total) || total <= 0) return;
    const quota = Number((total / term).toFixed(2));
    const parsedDay = parseDayOfMonth(instChargeDay) || parseDayOfMonth(cutoffDate) || new Date().getDate();
    setInstallments(prev => [
      ...prev,
      {
        id: `inst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: instTitle.trim().slice(0, 120),
        totalAmount: Number(total.toFixed(2)),
        termMonths: term,
        monthsPaid: paid,
        monthlyQuota: quota,
        startDate: new Date().toISOString().split('T')[0],
        chargeDay: parsedDay,
        isActive: paid < term
      }
    ]);
    setInstTitle('');
    setInstTotalAmount('');
    setInstMonthsPaid('0');
  };

  const handleAddNewItem = () => {
    if (!itemName.trim() || !itemAmount) return;
    const amt = parseFloat(itemAmount);
    if (isNaN(amt) || amt < 0) return;
    setItems(prev => [
      ...prev,
      {
        id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: itemName.trim(),
        amount: amt,
        isPaid: false
      }
    ]);
    setItemName('');
    setItemAmount('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!category.trim()) return;

    let computedLimit = parseFloat(limit) || 0;
    let computedCreditLimit: number | undefined;
    let computedApr: number | undefined;
    let computedOverdraft: number | undefined;
    let computedAccountBalance: number | undefined;
    let computedOpeningBalance: number | undefined;
    let computedLoanTerm: number | undefined;
    let computedMonthlyQuota: number | undefined;
    let computedLoanQuotas: LoanQuota[] | undefined;
    let nextActualUsedAmount: number | undefined = budget.actualUsedAmount;

    if (accountType === 'credit_card') {
      const baseCredit = parseFloat(creditLimit) || 0;
      const overPct = parseFloat(overdraftPercentage) || 0;
      const cc = calculateCreditCardMonthlyLimit(baseCredit, overPct);
      computedLimit = cc.monthlyLimit;
      computedCreditLimit = baseCredit;
      computedOverdraft = overPct;
      computedApr = apr ? parseFloat(apr) : 0;
      computedOpeningBalance =
        openingBalance.trim() !== ''
          ? Math.max(0, Number((parseFloat(openingBalance) || 0).toFixed(2)))
          : undefined;
      const cleanAnchorForSave = /^\d{4}-\d{2}-\d{2}$/.test(balanceAnchorDate.trim())
        ? balanceAnchorDate.trim()
        : undefined;
      if (cardBalanceMode === 'at_anchor' && cleanAnchorForSave) {
        const anchorUsedVal =
          cardAnchorUsedInput.trim() !== ''
            ? Math.max(0, Number((parseFloat(cardAnchorUsedInput) || 0).toFixed(2)))
            : computedOpeningBalance ?? 0;
        computedOpeningBalance = anchorUsedVal;
        const rolled = calculateCreditCardUsedFromAnchor(
          {
            ...budget,
            accountType: 'credit_card',
            cutoffDate: cutoffDate || budget.cutoffDate,
            trackingStartCycle: trackingStartCycle || undefined,
            openingBalance: anchorUsedVal,
            balanceAnchorDate: cleanAnchorForSave
          },
          transactions,
          anchorUsedVal
        );
        nextActualUsedAmount = rolled.usedToday;
      } else {
        nextActualUsedAmount =
          creditUsedBalance !== ''
            ? Math.max(0, Number((parseFloat(creditUsedBalance) || 0).toFixed(2)))
            : budget.actualUsedAmount ?? 0;
      }
    } else if (accountType === 'loan') {
      const principal = Math.max(0, parseFloat(creditLimit) || 0);
      const parsedApr = Math.max(0, parseFloat(apr) || 0);
      const term = Math.min(600, Math.max(1, Math.floor(parseFloat(loanTermMonths) || 12)));
      const customQuota = Math.max(0, parseFloat(customMonthlyQuota) || 0);

      const generated = generateLoanQuotasSchedule({
        principal,
        annualApr: parsedApr,
        termMonths: term,
        startDate: loanStartDate || new Date().toISOString().split('T')[0],
        ratePeriod: loanRatePeriod,
        calcMethod: loanCalcMethod,
        customMonthlyQuota: customQuota > 0 ? customQuota : undefined,
        existingQuotas: budget.loanQuotas
      });

      const finalQuotas = loanQuotas.length > 0 ? loanQuotas : generated.quotas;
      const resolvedMonthlyQuota = customQuota > 0 ? customQuota : generated.monthlyQuota;

      computedLimit = resolvedMonthlyQuota > 0 ? resolvedMonthlyQuota : principal;
      computedCreditLimit = principal;
      computedApr = parsedApr;
      computedLoanTerm = finalQuotas.length > 0 ? finalQuotas.length : term;
      computedMonthlyQuota = resolvedMonthlyQuota;
      computedLoanQuotas = finalQuotas;
      computedOverdraft = 0;

      if (budget.accountType === 'loan') {
        const oldPrincipal = Number(budget.creditLimit ?? principal);
        const oldUsed = Number(budget.actualUsedAmount ?? oldPrincipal);
        const principalAlreadyPaid = Math.max(0, Number((oldPrincipal - oldUsed).toFixed(2)));
        nextActualUsedAmount = Math.max(0, Number((principal - principalAlreadyPaid).toFixed(2)));
      } else {
        nextActualUsedAmount = principal;
      }
    } else if (accountType === 'bank_account' || accountType === 'debit_account') {
      computedAccountBalance = Number((parseFloat(accountBalance) || 0).toFixed(2));
      const liqSum = calculateLiquidAccountLedgerSummary(budget, transactions);
      computedOpeningBalance =
        openingBalance !== ''
          ? Number((parseFloat(openingBalance) || 0).toFixed(2))
          : Number((computedAccountBalance - liqSum.allTimeLedgerNet).toFixed(2));
      computedLimit = limit ? Math.max(0, parseFloat(limit) || 0) : 0;
      computedApr = accountType === 'bank_account' && apr ? Math.max(0, parseFloat(apr) || 0) : undefined;
    } else {
      const itemsSum = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
      const extra = parseFloat(extraExpenses) || 0;
      if (items.length > 0 || extra > 0) {
        computedLimit = itemsSum + extra;
      }
    }

    setIsSubmitting(true);
    try {
      await onSave(budget.id, {
        category: category.trim(),
        name: category.trim(),
        description: description.trim(),
        accountType,
        limit: computedLimit,
        creditLimit: computedCreditLimit,
        accountBalance: computedAccountBalance,
        openingBalance: computedOpeningBalance,
        balanceAnchorDate:
          (accountType === 'bank_account' || accountType === 'debit_account' || accountType === 'credit_card') &&
          /^\d{4}-\d{2}-\d{2}$/.test(balanceAnchorDate.trim())
            ? balanceAnchorDate.trim()
            : undefined,
        apr: computedApr,
        overdraftPercentage: computedOverdraft,
        actualUsedAmount: nextActualUsedAmount,
        loanTermMonths: computedLoanTerm,
        loanStartDate: accountType === 'loan' ? loanStartDate : undefined,
        loanCalcMethod: accountType === 'loan' ? loanCalcMethod : undefined,
        loanRatePeriod: accountType === 'loan' ? loanRatePeriod : undefined,
        monthlyQuota: computedMonthlyQuota,
        loanQuotas: computedLoanQuotas,
        items: accountType === 'standard' ? items : [],
        extraExpenses: accountType === 'standard' ? (parseFloat(extraExpenses) || 0) : 0,
        color,
        cutoffDate:
          accountType === 'credit_card'
            ? (() => {
                const day = parseDayOfMonth(cutoffDate);
                return day ? String(day) : cutoffDate.trim() || undefined;
              })()
            : undefined,
        dueDate:
          accountType === 'credit_card'
            ? (() => {
                const day = parseDayOfMonth(dueDate);
                return day ? String(day) : dueDate.trim() || undefined;
              })()
            : undefined,
        trackingStartCycle:
          accountType === 'credit_card' && /^\d{4}-\d{2}$/.test(trackingStartCycle.trim())
            ? trackingStartCycle.trim()
            : undefined,
        softCap:
          accountType === 'credit_card' && parseFloat(softCap) > 0
            ? Number(parseFloat(softCap).toFixed(2))
            : undefined,
        softCapUsd:
          accountType === 'credit_card' && parseFloat(softCapUsd) > 0
            ? Number(parseFloat(softCapUsd).toFixed(2))
            : undefined,
        installments: accountType === 'credit_card' ? installments : undefined,
        ...(isOwner ? { sharedWithEmails } : {})
      });
      onClose();
    } catch (err) {
      console.error('Failed to update budget:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 dark:bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto text-[#1D1D1F] dark:text-[#F5F5F7]">
        <div className="flex justify-between items-center">
          <h3 className="text-lg font-bold tracking-tight text-[#1D1D1F] dark:text-white">Edit Budget / Account</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {!isOwner && (
            <div className="bg-[#0071E3]/10 border border-[#0071E3]/25 rounded-2xl p-3 text-xs text-[#0071E3] dark:text-[#B9CEE8] leading-relaxed">
              Shared by <span className="font-semibold">{budget.ownerName || budget.ownerEmail || 'Account Owner'}</span>. You can update balances, items, or quotas; only the owner can rename or change sharing access.
            </div>
          )}

          {/* Account Type */}
          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1.5">Account / Budget Type</label>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setAccountType('standard')}
                className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11px] font-medium border transition ${
                  accountType === 'standard'
                    ? 'bg-emerald-500/15 text-[#248A3D] dark:text-emerald-300 border-emerald-500/40'
                    : 'bg-[#F2F2F7] dark:bg-[#2C2C2E] text-[#86868B] dark:text-zinc-400 border-black/[0.04] dark:border-white/5 hover:text-[#1D1D1F] dark:hover:text-white'
                } ${!isOwner ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" /> Standard
              </button>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setAccountType('bank_account')}
                className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11px] font-medium border transition ${
                  accountType === 'bank_account'
                    ? 'bg-sky-500/15 text-[#0071E3] dark:text-sky-300 border-sky-500/40'
                    : 'bg-[#F2F2F7] dark:bg-[#2C2C2E] text-[#86868B] dark:text-zinc-400 border-black/[0.04] dark:border-white/5 hover:text-[#1D1D1F] dark:hover:text-white'
                } ${!isOwner ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" /> Bank
              </button>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setAccountType('debit_account')}
                className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11px] font-medium border transition ${
                  accountType === 'debit_account'
                    ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/40'
                    : 'bg-[#F2F2F7] dark:bg-[#2C2C2E] text-[#86868B] dark:text-zinc-400 border-black/[0.04] dark:border-white/5 hover:text-[#1D1D1F] dark:hover:text-white'
                } ${!isOwner ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" /> Debit
              </button>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setAccountType('credit_card')}
                className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11px] font-medium border transition ${
                  accountType === 'credit_card'
                    ? 'bg-amber-500/15 text-[#B25000] dark:text-amber-300 border-amber-500/40'
                    : 'bg-[#F2F2F7] dark:bg-[#2C2C2E] text-[#86868B] dark:text-zinc-400 border-black/[0.04] dark:border-white/5 hover:text-[#1D1D1F] dark:hover:text-white'
                } ${!isOwner ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <CreditCard className="w-3.5 h-3.5 shrink-0" /> Credit
              </button>
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setAccountType('loan')}
                className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11px] font-medium border transition col-span-2 sm:col-span-1 ${
                  accountType === 'loan'
                    ? 'bg-purple-500/15 text-[#8944AB] dark:text-purple-300 border-purple-500/40'
                    : 'bg-[#F2F2F7] dark:bg-[#2C2C2E] text-[#86868B] dark:text-zinc-400 border-black/[0.04] dark:border-white/5 hover:text-[#1D1D1F] dark:hover:text-white'
                } ${!isOwner ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                <Landmark className="w-3.5 h-3.5 shrink-0" /> Loan
              </button>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">Budget Name / Category *</label>
            <input
              type="text"
              required
              disabled={!isOwner}
              maxLength={50}
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white disabled:opacity-60 focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">Description</label>
            <textarea
              rows={2}
              disabled={!isOwner}
              maxLength={500}
              value={description}
              onChange={e => setDescription(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white disabled:opacity-60 focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          {/* Credit Card Terms */}
          {accountType === 'credit_card' && (() => {
            const cc = calculateCreditCardMonthlyLimit(
              parseFloat(creditLimit) || 0,
              parseFloat(overdraftPercentage) || 0
            );
            return (
              <div className="space-y-3">
                <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.04] dark:border-white/5 p-3.5 rounded-2xl space-y-3">
                  <div className="text-xs font-semibold text-[#B25000] dark:text-amber-400 flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5" /> Credit Card Terms
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Credit Limit ({currencySymbol}) *</label>
                      <input
                        type="number"
                        required
                        step="0.01"
                        min="0.01"
                        value={creditLimit}
                        onChange={e => setCreditLimit(e.target.value)}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Overdraft %</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={overdraftPercentage}
                        onChange={e => setOverdraftPercentage(e.target.value)}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">APR (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={apr}
                        onChange={e => setApr(e.target.value)}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>
                  {(() => {
                    const cleanAnchor = /^\d{4}-\d{2}-\d{2}$/.test(balanceAnchorDate.trim())
                      ? balanceAnchorDate.trim()
                      : undefined;
                    const parsedOpening = Math.max(0, Number((parseFloat(openingBalance) || 0).toFixed(2)));
                    const computeUsedForParams = (
                      nextOpeningVal: number,
                      nextAnchorVal?: string,
                      nextCutoffVal?: string,
                      nextTrackVal?: string,
                      anchorBaseUsed?: number
                    ) => {
                      return calculateCreditCardUsedFromAnchor(
                        {
                          ...budget,
                          accountType: 'credit_card',
                          cutoffDate: nextCutoffVal || cutoffDate || budget.cutoffDate,
                          trackingStartCycle: nextTrackVal !== undefined ? nextTrackVal || undefined : trackingStartCycle || undefined,
                          openingBalance: nextOpeningVal,
                          balanceAnchorDate: nextAnchorVal
                        },
                        transactions,
                        anchorBaseUsed
                      );
                    };

                    const anchorUsedParsed =
                      cardAnchorUsedInput.trim() !== ''
                        ? Math.max(0, Number((parseFloat(cardAnchorUsedInput) || 0).toFixed(2)))
                        : parsedOpening;
                    const rolledPreview = computeUsedForParams(
                      parsedOpening,
                      cleanAnchor,
                      cutoffDate || budget.cutoffDate,
                      trackingStartCycle,
                      cardBalanceMode === 'at_anchor' && cleanAnchor ? anchorUsedParsed : undefined
                    );
                    const netLedgerDebt = rolledPreview.postAnchorNetDelta;
                    const calcExpectedUsed = rolledPreview.usedToday;
                    return (
                      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 rounded-xl p-2.5 space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="text-[10px] text-[#86868B] block mb-1">
                              Balance Inicial No Pagado de Ciclos Anteriores ({currencySymbol}, opc.)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={openingBalance}
                              onChange={e => {
                                const val = e.target.value;
                                setOpeningBalance(val);
                                const nextOpen = Math.max(0, Number((parseFloat(val) || 0).toFixed(2)));
                                if (cardBalanceMode === 'at_anchor') {
                                  setCardAnchorUsedInput(val);
                                }
                                const nextRolled = computeUsedForParams(nextOpen, cleanAnchor);
                                setCreditUsedBalance(String(nextRolled.usedToday));
                              }}
                              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="text-[10px] text-[#86868B]">
                                Fecha del ajuste inicial (opc.)
                              </label>
                              {balanceAnchorDate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBalanceAnchorDate('');
                                    setCardBalanceMode('today');
                                    const nextRolled = computeUsedForParams(parsedOpening, undefined);
                                    setCreditUsedBalance(String(nextRolled.usedToday));
                                  }}
                                  className="text-[10px] font-semibold text-[#86868B] hover:text-[#FF3B30]"
                                >
                                  Quitar
                                </button>
                              )}
                            </div>
                            <input
                              type="date"
                              value={balanceAnchorDate}
                              onChange={e => {
                                const nextDate = e.target.value;
                                setBalanceAnchorDate(nextDate);
                                const nextClean = /^\d{4}-\d{2}-\d{2}$/.test(nextDate.trim()) ? nextDate.trim() : undefined;
                                if (!nextClean) setCardBalanceMode('today');
                                const nextRolled = computeUsedForParams(
                                  parsedOpening,
                                  nextClean,
                                  cutoffDate || budget.cutoffDate,
                                  trackingStartCycle,
                                  cardBalanceMode === 'at_anchor' && nextClean ? anchorUsedParsed : undefined
                                );
                                setCreditUsedBalance(String(nextRolled.usedToday));
                              }}
                              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-[10px] text-[#86868B]">
                              {cardBalanceMode === 'at_anchor' && cleanAnchor
                                ? `Balance Usado exactamente el ${cleanAnchor} (${currencySymbol})`
                                : `Balance Total Usado HOY (${currencySymbol})`}
                            </label>
                            {cleanAnchor && (
                              <div className="flex items-center gap-1 bg-[#F5F5F7] dark:bg-[#2C2C2E] p-0.5 rounded-lg text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => setCardBalanceMode('today')}
                                  className={`px-2 py-0.5 rounded-md font-semibold transition ${
                                    cardBalanceMode === 'today'
                                      ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-sm'
                                      : 'text-[#86868B]'
                                  }`}
                                >
                                  Usado hoy
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCardBalanceMode('at_anchor');
                                    setCardAnchorUsedInput(String(parsedOpening));
                                    const nextRolled = computeUsedForParams(
                                      parsedOpening,
                                      cleanAnchor,
                                      cutoffDate || budget.cutoffDate,
                                      trackingStartCycle,
                                      parsedOpening
                                    );
                                    setCreditUsedBalance(String(nextRolled.usedToday));
                                  }}
                                  className={`px-2 py-0.5 rounded-md font-semibold transition ${
                                    cardBalanceMode === 'at_anchor'
                                      ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-sm'
                                      : 'text-[#86868B]'
                                  }`}
                                >
                                  Balance al {cleanAnchor}
                                </button>
                              </div>
                            )}
                          </div>

                          {cardBalanceMode === 'at_anchor' && cleanAnchor ? (
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={cardAnchorUsedInput}
                              onChange={e => {
                                const val = e.target.value;
                                setCardAnchorUsedInput(val);
                                setOpeningBalance(val);
                                const nextAnchorUsed = Math.max(0, Number((parseFloat(val) || 0).toFixed(2)));
                                const nextRolled = computeUsedForParams(
                                  nextAnchorUsed,
                                  cleanAnchor,
                                  cutoffDate || budget.cutoffDate,
                                  trackingStartCycle,
                                  nextAnchorUsed
                                );
                                setCreditUsedBalance(String(nextRolled.usedToday));
                              }}
                              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                            />
                          ) : (
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={creditUsedBalance}
                              onChange={e => setCreditUsedBalance(e.target.value)}
                              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-amber-500"
                            />
                          )}
                        </div>

                        <div className="text-[10px] text-[#86868B] tabular-nums">
                          <span>
                            {cleanAnchor
                              ? `Desde ${cleanAnchor}: Inicial ${currencySymbol}${(cardBalanceMode === 'at_anchor' ? anchorUsedParsed : parsedOpening).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${netLedgerDebt >= 0 ? '+' : '−'} Mov. desde ${cleanAnchor} (${currencySymbol}${Math.abs(netLedgerDebt).toLocaleString('en-US', { minimumFractionDigits: 2 })}) = ${currencySymbol}${calcExpectedUsed.toLocaleString('en-US', { minimumFractionDigits: 2 })} hoy. Movimientos previos al ${cleanAnchor} no inflan la deuda.`
                              : 'Ingresa la fecha real del balance inicial (no el día en que haces el ajuste) para sumar automáticamente los cargos desde esa fecha.'}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Día de Corte (Cutoff Day 1–31)</label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        placeholder="Ej. 15"
                        value={cutoffDate}
                        onChange={e => setCutoffDate(e.target.value)}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] tabular-nums focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Día de Pago (Due Day 1–31)</label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        placeholder="Ej. 5"
                        value={dueDate}
                        onChange={e => setDueDate(e.target.value)}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] tabular-nums focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>
                  {(() => {
                    const cDay = parseDayOfMonth(cutoffDate);
                    const dDay = parseDayOfMonth(dueDate);
                    if (!cDay) return null;
                    const activeKey = getActiveCreditCardCycleKey(cDay);
                    const preview = getCreditCardCycleForMonth(cDay, dDay, activeKey);
                    return (
                      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 tabular-nums">
                        <span className="text-[#86868B]">
                          Ciclo actual: <strong className="text-[#1D1D1F] dark:text-white">{preview.periodLabel}</strong>
                        </span>
                        <span className="text-[#B25000] dark:text-amber-300 font-medium">
                          Corte: {formatShortIsoDate(preview.cutoffDate)}
                          {preview.dueDate ? ` • Pago: ${formatShortIsoDate(preview.dueDate)}` : ''}
                        </span>
                      </div>
                    );
                  })()}

                  {/* Soft Cap por Ciclo */}
                  <div className="pt-2 border-t border-black/[0.06] dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#1D1D1F] dark:text-white">
                        Tope Personal por Ciclo (Soft Cap)
                      </span>
                      <span className="text-[10px] text-[#86868B]">
                        Alerta Ámbar 75% / Rojo 90%
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[10px] text-[#86868B] block mb-1">Tope Máximo ({currencySymbol})</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Ej. 25000"
                          value={softCap}
                          onChange={e => setSoftCap(e.target.value)}
                          className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[#86868B] block mb-1">Tope Ref. US$ (Opcional)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Ej. 150"
                          value={softCapUsd}
                          onChange={e => setSoftCapUsd(e.target.value)}
                          className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Cuotas / Diferidos */}
                  <div className="pt-2 border-t border-black/[0.06] dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#1D1D1F] dark:text-white">
                        Cuotas / Diferidos (Extracrédito o 0% Interés)
                      </span>
                      <span className="text-[10px] text-[#86868B]">Descuenta disponible</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      <input
                        type="text"
                        placeholder="Compra (ej. Laptop)"
                        value={instTitle}
                        onChange={e => setInstTitle(e.target.value)}
                        className="col-span-2 sm:col-span-2 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-[11px] text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3]"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder={`Total (${currencySymbol})`}
                        value={instTotalAmount}
                        onChange={e => setInstTotalAmount(e.target.value)}
                        className="bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2 py-1.5 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                      />
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min="1"
                          max="120"
                          placeholder="Meses"
                          value={instTermMonths}
                          onChange={e => setInstTermMonths(e.target.value)}
                          title="Plazo en meses"
                          className="w-1/2 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-1.5 py-1.5 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                        />
                        <input
                          type="number"
                          min="0"
                          placeholder="Pag."
                          value={instMonthsPaid}
                          onChange={e => setInstMonthsPaid(e.target.value)}
                          title="Cuotas ya pagadas"
                          className="w-1/2 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-1.5 py-1.5 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="number"
                        min="1"
                        max="31"
                        placeholder="Día de cobro mensual (opc.)"
                        value={instChargeDay}
                        onChange={e => setInstChargeDay(e.target.value)}
                        className="w-44 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                      />
                      <button
                        type="button"
                        onClick={handleAddInstallment}
                        className="bg-[#0071E3] hover:bg-[#0077ED] text-white px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3 h-3" /> Agregar Cuota
                      </button>
                    </div>
                    {installments.length > 0 && (
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                        {installments.map(inst => (
                          <div key={inst.id} className="flex items-center justify-between gap-2 bg-white dark:bg-[#1C1C1E] px-2.5 py-1.5 rounded-xl text-[11px] tabular-nums">
                            <div className="min-w-0 flex-1">
                              <span className={`truncate font-medium block ${inst.isActive ? 'text-[#1D1D1F] dark:text-zinc-200' : 'line-through text-[#86868B]'}`}>
                                {inst.title} ({inst.monthsPaid}/{inst.termMonths})
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-semibold text-[#1D1D1F] dark:text-white">
                                {currencySymbol}{inst.monthlyQuota.toLocaleString('en-US', { minimumFractionDigits: 2 })}/mes
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setInstallments(prev =>
                                    prev.map(x => {
                                      if (x.id !== inst.id) return x;
                                      const nextPaid = Math.min(x.termMonths, (x.monthsPaid || 0) + 1);
                                      return { ...x, monthsPaid: nextPaid, isActive: nextPaid < x.termMonths };
                                    })
                                  )
                                }
                                className="px-2 py-0.5 rounded-full bg-[#34C759]/12 text-[#248A3D] dark:text-[#34C759] font-semibold text-[10px]"
                                title="Registrar +1 cuota pagada"
                              >
                                +1
                              </button>
                              <button
                                type="button"
                                onClick={() => setInstallments(prev => prev.filter(x => x.id !== inst.id))}
                                className="text-[#86868B] hover:text-[#FF3B30]"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[#B25000] dark:text-amber-300 font-semibold block">Calculated Monthly Limit</span>
                    <span className="text-[10px] text-[#B25000]/80 dark:text-amber-400/80 tabular-nums">
                      Credit Limit ({currencySymbol}{cc.baseCreditLimit.toLocaleString()}) + {cc.overdraftPct}% Overdraft
                    </span>
                  </div>
                  <span className="text-base font-bold text-[#1D1D1F] dark:text-white tabular-nums">
                    {currencySymbol}{cc.monthlyLimit.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Loan Terms */}
          {accountType === 'loan' && (() => {
            const principal = Math.max(0, parseFloat(creditLimit) || 0);
            const parsedApr = Math.max(0, parseFloat(apr) || 0);
            const term = Math.min(600, Math.max(1, Math.floor(parseFloat(loanTermMonths) || 12)));
            const customQuota = Math.max(0, parseFloat(customMonthlyQuota) || 0);
            const previewSchedule = generateLoanQuotasSchedule({
              principal,
              annualApr: parsedApr,
              termMonths: term,
              startDate: loanStartDate || new Date().toISOString().split('T')[0],
              ratePeriod: loanRatePeriod,
              calcMethod: loanCalcMethod,
              customMonthlyQuota: customQuota > 0 ? customQuota : undefined,
              existingQuotas: budget.loanQuotas
            });
            const displayQuotas = loanQuotas.length > 0 ? loanQuotas : previewSchedule.quotas;

            return (
              <div className="space-y-3">
                <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.04] dark:border-white/5 p-3.5 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#8944AB] dark:text-purple-400 flex items-center gap-1.5">
                      <Landmark className="w-3.5 h-3.5" /> Loan Terms & Quotas
                    </span>
                    {principal > 0 && (
                      <button
                        type="button"
                        onClick={() => setLoanQuotas(previewSchedule.quotas)}
                        className="text-[10px] bg-purple-500/15 hover:bg-purple-500/25 text-[#8944AB] dark:text-purple-300 border border-purple-500/30 px-2.5 py-1 rounded-full transition"
                      >
                        Regenerate {term} Quotas
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-[#86868B] block mb-1">Rate Period</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setLoanRatePeriod('annual');
                            setLoanQuotas([]);
                          }}
                          className={`py-1.5 px-2 rounded-xl text-[11px] font-medium border transition ${
                            loanRatePeriod === 'annual'
                              ? 'bg-purple-500/15 text-[#8944AB] dark:text-purple-300 border-purple-500/40'
                              : 'bg-white dark:bg-[#1C1C1E] text-[#86868B] dark:text-zinc-400 border-black/[0.08] dark:border-white/10 hover:text-[#1D1D1F] dark:hover:text-white'
                          }`}
                        >
                          Annual (APR %)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLoanRatePeriod('monthly');
                            setLoanQuotas([]);
                          }}
                          className={`py-1.5 px-2 rounded-xl text-[11px] font-medium border transition ${
                            loanRatePeriod === 'monthly'
                              ? 'bg-purple-500/15 text-[#8944AB] dark:text-purple-300 border-purple-500/40'
                              : 'bg-white dark:bg-[#1C1C1E] text-[#86868B] dark:text-zinc-400 border-black/[0.08] dark:border-white/10 hover:text-[#1D1D1F] dark:hover:text-white'
                          }`}
                        >
                          Monthly (%)
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] text-[#86868B] block mb-1">Method</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setLoanCalcMethod('amortized');
                            setLoanQuotas([]);
                          }}
                          className={`py-1.5 px-2 rounded-xl text-[11px] font-medium border transition ${
                            loanCalcMethod === 'amortized'
                              ? 'bg-purple-500/15 text-[#8944AB] dark:text-purple-300 border-purple-500/40'
                              : 'bg-white dark:bg-[#1C1C1E] text-[#86868B] dark:text-zinc-400 border-black/[0.08] dark:border-white/10 hover:text-[#1D1D1F] dark:hover:text-white'
                          }`}
                        >
                          Amortized
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLoanCalcMethod('flat');
                            setLoanQuotas([]);
                          }}
                          className={`py-1.5 px-2 rounded-xl text-[11px] font-medium border transition ${
                            loanCalcMethod === 'flat'
                              ? 'bg-purple-500/15 text-[#8944AB] dark:text-purple-300 border-purple-500/40'
                              : 'bg-white dark:bg-[#1C1C1E] text-[#86868B] dark:text-zinc-400 border-black/[0.08] dark:border-white/10 hover:text-[#1D1D1F] dark:hover:text-white'
                          }`}
                        >
                          Flat Interest
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Principal ({currencySymbol}) *</label>
                      <input
                        type="number"
                        required
                        step="0.01"
                        min="0.01"
                        value={creditLimit}
                        onChange={e => {
                          setCreditLimit(e.target.value);
                          setLoanQuotas([]);
                        }}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-purple-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">
                        {loanRatePeriod === 'monthly' ? 'Monthly Rate (%)' : 'Interest Rate (APR %)'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={apr}
                        onChange={e => {
                          setApr(e.target.value);
                          setLoanQuotas([]);
                        }}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-purple-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Term (Months)</label>
                      <input
                        type="number"
                        min="1"
                        max="600"
                        value={loanTermMonths}
                        onChange={e => {
                          setLoanTermMonths(e.target.value);
                          setLoanQuotas([]);
                        }}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-purple-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Start / Due Date</label>
                      <input
                        type="date"
                        value={loanStartDate}
                        onChange={e => {
                          setLoanStartDate(e.target.value);
                          setLoanQuotas([]);
                        }}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-purple-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-[#86868B] block mb-1">Custom Monthly Quota ({currencySymbol}, optional)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder={
                        previewSchedule.monthlyQuota > 0
                          ? `Auto-calculated: ${previewSchedule.monthlyQuota.toFixed(2)}`
                          : 'Auto-calculated from Principal + Rate + Term'
                      }
                      value={customMonthlyQuota}
                      onChange={e => {
                        setCustomMonthlyQuota(e.target.value);
                        setLoanQuotas([]);
                      }}
                      className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] tabular-nums focus:outline-none focus:border-purple-500"
                    />
                  </div>

                  {displayQuotas.length > 0 && (
                    <div className="space-y-1 max-h-32 overflow-y-auto pr-1 pt-1 border-t border-black/[0.06] dark:border-white/10">
                      <span className="text-[10px] text-[#86868B] block mb-1">
                        Monthly Quotas ({displayQuotas.length} quotas):
                      </span>
                      {displayQuotas.slice(0, 10).map(q => (
                        <div key={q.id} className="flex items-center justify-between text-[11px] bg-white dark:bg-[#1C1C1E] px-2.5 py-1 rounded-lg tabular-nums">
                          <span className={q.isPaid ? 'line-through text-[#86868B]' : 'text-[#424245] dark:text-zinc-300'}>
                            #{q.quotaNumber} • {q.dueDate}
                          </span>
                          <span className="font-semibold text-[#1D1D1F] dark:text-white tabular-nums">{currencySymbol}{q.amount.toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {principal > 0 && (
                  <div className="bg-purple-500/10 border border-purple-500/30 rounded-2xl p-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="text-[#8944AB] dark:text-purple-300 font-semibold block">Monthly Quota Payment</span>
                      <span className="text-[10px] text-[#8944AB]/80 dark:text-purple-300/80 tabular-nums">
                        Total Interest: {currencySymbol}{previewSchedule.totalInterest.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <span className="text-base font-bold text-[#1D1D1F] dark:text-white tabular-nums">
                      {currencySymbol}{(customQuota > 0 ? customQuota : previewSchedule.monthlyQuota).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Bank / Debit Account Details */}
          {(accountType === 'bank_account' || accountType === 'debit_account') && (() => {
            const liqSum = calculateLiquidAccountLedgerSummary(budget, transactions);
            const ledgerNet = liqSum.allTimeLedgerNet;
            return (
              <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.04] dark:border-white/5 p-3.5 rounded-2xl space-y-3">
                <div className={`text-xs font-semibold flex items-center gap-1.5 ${accountType === 'bank_account' ? 'text-[#0071E3] dark:text-sky-400' : 'text-teal-700 dark:text-teal-400'}`}>
                  {accountType === 'bank_account' ? <Building2 className="w-3.5 h-3.5" /> : <Wallet className="w-3.5 h-3.5" />}
                  {accountType === 'bank_account' ? 'Bank Account Details' : 'Debit Account Details'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] text-[#86868B] block mb-1">Real Current Balance ({currencySymbol})</label>
                    <input
                      type="number"
                      step="0.01"
                      value={accountBalance}
                      onChange={e => {
                        const val = e.target.value;
                        setAccountBalance(val);
                        const parsed = parseFloat(val);
                        if (!isNaN(parsed)) {
                          setOpeningBalance(String(Number((parsed - ledgerNet).toFixed(2))));
                        }
                      }}
                      className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#86868B] block mb-1">Opening Balance ({currencySymbol})</label>
                    <input
                      type="number"
                      step="0.01"
                      value={openingBalance}
                      onChange={e => {
                        const val = e.target.value;
                        setOpeningBalance(val);
                        const parsed = parseFloat(val);
                        if (!isNaN(parsed)) {
                          setAccountBalance(String(Number((parsed + ledgerNet).toFixed(2))));
                        }
                      }}
                      className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-[#86868B] bg-white/80 dark:bg-[#1C1C1E]/80 border border-black/[0.05] dark:border-white/10 rounded-xl px-2.5 py-1.5 tabular-nums">
                  Opening ({currencySymbol}{(parseFloat(openingBalance) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}) + All-Time Ledger ({ledgerNet >= 0 ? '+' : '-'}{currencySymbol}{Math.abs(ledgerNet).toLocaleString('en-US', { minimumFractionDigits: 2 })}) = <strong className="text-[#1D1D1F] dark:text-white">{currencySymbol}{((parseFloat(openingBalance) || 0) + ledgerNet).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                </p>
                <div className="bg-white/80 dark:bg-[#1C1C1E]/80 border border-black/[0.05] dark:border-white/10 rounded-xl px-2.5 py-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-medium text-[#1D1D1F] dark:text-white">
                      Saldo real fijado al día (Fecha ancla)
                    </label>
                    <input
                      type="date"
                      value={balanceAnchorDate}
                      onChange={e => setBalanceAnchorDate(e.target.value)}
                      className="bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-lg px-2 py-1 text-[11px] text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                    />
                  </div>
                  <p className="text-[10px] text-[#6E6E73] dark:text-zinc-400 leading-snug">
                    Cualquier movimiento anterior a esta fecha ajustará el Opening Balance automáticamente sin inflar el balance actual.
                  </p>
                </div>
                <div className={`grid grid-cols-1 ${accountType === 'bank_account' ? 'sm:grid-cols-2' : ''} gap-2.5`}>
                  <div>
                    <label className="text-[11px] text-[#86868B] block mb-1">Monthly Spend Limit ({currencySymbol}, opt.)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={limit}
                      onChange={e => setLimit(e.target.value)}
                      className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                    />
                  </div>
                  {accountType === 'bank_account' && (
                    <div>
                      <label className="text-[11px] text-[#86868B] block mb-1">Interest APY (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={apr}
                        onChange={e => setApr(e.target.value)}
                        className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Items Checklist for Standard */}
          {accountType === 'standard' && (
            <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.04] dark:border-white/5 p-3.5 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white">Items Belonging to This Budget</span>
                <span className="text-[10px] text-[#86868B]">Auto-calculates limit</span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. Supermercado, Luz"
                  value={itemName}
                  onChange={e => setItemName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddNewItem();
                    }
                  }}
                  className="flex-1 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3]"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={`Amount (${currencySymbol})`}
                  value={itemAmount}
                  onChange={e => setItemAmount(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddNewItem();
                    }
                  }}
                  className="w-28 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                />
                <button
                  type="button"
                  onClick={handleAddNewItem}
                  className="bg-[#34C759] hover:bg-emerald-500 text-white dark:text-black px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>

              {items.length > 0 && (
                <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                  {items.map(item => (
                    <div key={item.id} className="flex items-center justify-between gap-2 bg-white dark:bg-[#1C1C1E] px-2.5 py-1.5 rounded-xl text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          setItems(prev => prev.map(i => (i.id === item.id ? { ...i, isPaid: !i.isPaid } : i)))
                        }
                        className="shrink-0"
                      >
                        {item.isPaid ? (
                          <CheckSquare className="w-4 h-4 text-[#0071E3]" />
                        ) : (
                          <Square className="w-4 h-4 text-[#86868B]" />
                        )}
                      </button>
                      <span className={`truncate flex-1 ${item.isPaid ? 'line-through text-[#86868B]' : 'text-[#1D1D1F] dark:text-zinc-200'}`}>
                        {item.name}
                      </span>
                      <span className={`font-semibold shrink-0 tabular-nums ${item.isPaid ? 'line-through text-[#86868B]' : 'text-[#1D1D1F] dark:text-white'}`}>
                        {currencySymbol}{Number(item.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </span>
                      <button
                        type="button"
                        onClick={() => setItems(prev => prev.filter(i => i.id !== item.id))}
                        className="text-[#86868B] hover:text-[#FF3B30]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="text-[11px] text-[#86868B] block mb-1">Other Extra Expenses ({currencySymbol})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={extraExpenses}
                  onChange={e => setExtraExpenses(e.target.value)}
                  className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-1.5 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                />
              </div>
            </div>
          )}

          {/* Standard Limit input or Calculated Banner */}
          {accountType === 'standard' && (() => {
            const itemsSum = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
            const extra = parseFloat(extraExpenses) || 0;
            const hasChecklist = items.length > 0 || extra > 0;
            const totalCalculated = itemsSum + extra;

            if (hasChecklist) {
              return (
                <div className="bg-[#34C759]/10 border border-[#34C759]/30 rounded-2xl p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[#248A3D] dark:text-[#34C759] font-semibold block">Calculated Monthly Limit</span>
                    <span className="text-[10px] text-[#248A3D]/80 dark:text-emerald-400/80 tabular-nums">
                      Items ({currencySymbol}{itemsSum.toLocaleString()}) + Extra ({currencySymbol}{extra.toLocaleString()})
                    </span>
                  </div>
                  <span className="text-base font-bold text-[#1D1D1F] dark:text-white tabular-nums">
                    {currencySymbol}{totalCalculated.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              );
            }

            return (
              <div>
                <label className="text-[11px] font-medium text-[#86868B] block mb-1">Monthly Limit ({currencySymbol}) *</label>
                <input
                  type="number"
                  required
                  step="0.01"
                  min="0.01"
                  value={limit}
                  onChange={e => setLimit(e.target.value)}
                  className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
                />
              </div>
            );
          })()}

          {/* Share Account & Transactions */}
          <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.05] dark:border-white/10 p-3.5 rounded-2xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#B9CEE8]" />
                <span className="text-xs font-semibold text-[#1D1D1F] dark:text-white">
                  Shared Account &amp; Transactions
                </span>
              </div>
              <span className="text-[10px] text-[#86868B] tabular-nums">
                {sharedWithEmails.length}/15 collaborators
              </span>
            </div>

            {isOwner ? (
              <>
                <p className="text-[11px] text-[#6E6E73] dark:text-zinc-400 leading-snug">
                  All past and future transactions on this account are shared with everyone listed below. Removing someone revokes their access immediately.
                </p>
                <div className="flex gap-2">
                  <input
                    type="email"
                    placeholder="collaborator@gmail.com"
                    value={shareEmailInput}
                    onChange={e => {
                      setShareEmailInput(e.target.value);
                      if (shareEmailError) setShareEmailError(null);
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddShareEmail();
                      }
                    }}
                    className="flex-1 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3]"
                  />
                  <button
                    type="button"
                    onClick={handleAddShareEmail}
                    className="bg-[#0E0E11] hover:bg-black dark:bg-[#B9CEE8] dark:hover:bg-[#CADCF2] text-white dark:text-[#0E0E11] px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 shrink-0 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
                {shareEmailError && (
                  <p className="text-[11px] text-[#D70015] dark:text-rose-400">{shareEmailError}</p>
                )}
                {sharedWithEmails.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {sharedWithEmails.map(email => (
                      <span
                        key={email}
                        className="inline-flex items-center gap-1.5 bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 px-2.5 py-1 rounded-full text-[11px] text-[#1D1D1F] dark:text-zinc-200"
                      >
                        <span className="truncate max-w-[200px]">{email}</span>
                        <button
                          type="button"
                          onClick={() => setSharedWithEmails(prev => prev.filter(e => e !== email))}
                          className="text-[#86868B] hover:text-[#D70015] dark:hover:text-rose-400"
                          title="Remove collaborator"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2.5">
                <div className="text-[11px] text-[#6E6E73] dark:text-zinc-400">
                  Owner: <span className="font-semibold text-[#1D1D1F] dark:text-white">{budget.ownerName || budget.ownerEmail || 'Owner'}</span>
                  {budget.ownerEmail && budget.ownerName && budget.ownerEmail !== budget.ownerName && (
                    <span> ({budget.ownerEmail})</span>
                  )}
                </div>
                {sharedWithEmails.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {sharedWithEmails.map(email => (
                      <span
                        key={email}
                        className="inline-flex items-center bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 px-2.5 py-1 rounded-full text-[11px] text-[#1D1D1F] dark:text-zinc-200"
                      >
                        {email}
                      </span>
                    ))}
                  </div>
                )}
                {onLeaveSharedBudget && (
                  <div className="pt-1">
                    {confirmingLeave ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isLeaving}
                          onClick={async () => {
                            setIsLeaving(true);
                            try {
                              await onLeaveSharedBudget(budget.id);
                              onClose();
                            } finally {
                              setIsLeaving(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-full text-xs font-semibold bg-[#FF3B30] hover:bg-rose-600 disabled:opacity-50 text-white transition"
                        >
                          {isLeaving ? 'Leaving...' : 'Confirm Leave Account'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingLeave(false)}
                          className="px-3 py-1.5 rounded-full text-xs font-medium bg-white dark:bg-[#1C1C1E] text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingLeave(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#FF3B30]/12 hover:bg-[#FF3B30]/20 text-[#D70015] dark:text-rose-300 border border-[#FF3B30]/25 transition"
                      >
                        <LogOut className="w-3.5 h-3.5" /> Leave Shared Account
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Color theme */}
          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">Color Theme</label>
            <div className="flex items-center gap-2">
              {colors.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-5 h-5 rounded-full transition-transform ${
                    color === c ? 'scale-125 ring-2 ring-[#1D1D1F] dark:ring-white' : 'opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:hover:bg-white/15 text-[#1D1D1F] dark:text-white py-2.5 rounded-full text-xs font-semibold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 bg-[#0071E3] hover:bg-[#0077ED] disabled:opacity-50 text-white py-2.5 rounded-full text-xs font-semibold transition"
            >
              {isSubmitting ? 'Updating...' : 'Update Budget'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
