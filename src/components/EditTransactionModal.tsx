import React, { useState, useEffect } from 'react';
import { X, ArrowRightLeft, Link2, Trash2 } from 'lucide-react';
import { Budget } from './BudgetsPage';
import { Transaction } from '../App';
import {
  parseDayOfMonth,
  getCreditCardCycleForMonth,
  getTransactionCreditCardCycleKey,
  getRecentCreditCardCycles,
  isCreditCardPaymentTx,
  shiftMonthKey
} from '../utils/financeMath';
import { useTranslation } from '../i18n/LanguageContext';
import { TranslationKey } from '../i18n/translations';

interface EditTransactionModalProps {
  tx: Transaction | null;
  onClose: () => void;
  budgets: Budget[];
  availableCategories: string[];
  currencySymbol: string;
  onSave: (txId: string, updated: Partial<Transaction>) => Promise<void>;
  onDelete?: (txId: string) => void | Promise<void>;
  onOpenLinkTransfer?: (tx: Transaction) => void;
}

function getAccountTypeLabel(
  accountType: Budget['accountType'] | undefined,
  t: (key: TranslationKey) => string
): string {
  if (accountType === 'credit_card') return t('acc_suffix_credit');
  if (accountType === 'loan') return t('acc_suffix_loan');
  if (accountType === 'bank_account') return t('acc_suffix_bank');
  if (accountType === 'debit_account') return t('acc_suffix_debit');
  return t('acc_suffix_standard');
}

export default function EditTransactionModal({
  tx,
  onClose,
  budgets,
  availableCategories,
  currencySymbol,
  onSave,
  onDelete,
  onOpenLinkTransfer
}: EditTransactionModalProps) {
  const { t, tCat, language } = useTranslation();
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<'income' | 'expense'>('expense');
  const [category, setCategory] = useState('Groceries');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const [budgetId, setBudgetId] = useState('');
  const [isLoanPayment, setIsLoanPayment] = useState(false);
  const [isTransfer, setIsTransfer] = useState(false);
  const [transferToBudgetId, setTransferToBudgetId] = useState('');
  const [statementCycle, setStatementCycle] = useState('');
  const [alreadyIncludedInAnchor, setAlreadyIncludedInAnchor] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  useEffect(() => {
    if (tx) {
      setTitle(tx.title || '');
      setAmount(String(tx.amount || ''));
      setType(tx.type || 'expense');
      setCategory(tx.category || availableCategories[0] || 'Groceries');
      setDate(tx.date || new Date().toISOString().split('T')[0]);
      setNotes(tx.notes || '');
      setBudgetId(tx.budgetId || '');
      setIsLoanPayment(Boolean(tx.isLoanPayment));
      setIsTransfer(Boolean(tx.isTransfer));
      setTransferToBudgetId(tx.transferToBudgetId || '');
      setStatementCycle(tx.statementCycle || '');
      setAlreadyIncludedInAnchor(Boolean(tx.alreadyIncludedInAnchor));
      setIsConfirmingDelete(false);
    }
  }, [tx, availableCategories]);

  if (!tx) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Math.abs(parseFloat(amount));
    if (!title.trim() || isNaN(parsedAmount) || parsedAmount <= 0) return;

    setIsSubmitting(true);
    try {
      await onSave(tx.id, {
        title: title.trim(),
        amount: parsedAmount,
        type,
        category,
        date: date || new Date().toISOString().split('T')[0],
        notes: notes.trim() || undefined,
        budgetId: budgetId || undefined,
        isLoanPayment: isLoanPayment || undefined,
        isTransfer: isTransfer || undefined,
        transferToBudgetId: isTransfer ? transferToBudgetId || undefined : undefined,
        statementCycle: cardBudget ? statementCycle : '',
        alreadyIncludedInAnchor
      });
      onClose();
    } catch (err) {
      console.error('Failed to update transaction:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedBudget = budgets.find(b => b.id === budgetId);
  const transferTargetBudget = isTransfer ? budgets.find(b => b.id === transferToBudgetId) : undefined;
  const transferTargetIsDebt =
    transferTargetBudget?.accountType === 'credit_card' || transferTargetBudget?.accountType === 'loan';
  const cardBudget =
    selectedBudget?.accountType === 'credit_card'
      ? selectedBudget
      : transferTargetBudget?.accountType === 'credit_card'
      ? transferTargetBudget
      : undefined;
  const cardCutoffDay = cardBudget ? parseDayOfMonth(cardBudget.cutoffDate) : null;
  const cardDueDay = cardBudget ? parseDayOfMonth(cardBudget.dueDate) : null;
  const autoCycleKey = cardCutoffDay ? getTransactionCreditCardCycleKey(date, cardCutoffDay) : null;
  const isCardPaymentAuto = Boolean(
    cardBudget &&
      isCreditCardPaymentTx(
        {
          title,
          category,
          type,
          budgetId,
          transferToBudgetId,
          isTransfer,
          isLoanPayment
        },
        cardBudget
      )
  );
  const effectiveAutoCycleKey =
    autoCycleKey && isCardPaymentAuto ? shiftMonthKey(autoCycleKey, -1) : autoCycleKey;
  const autoCycleInfo =
    cardCutoffDay && effectiveAutoCycleKey ? getCreditCardCycleForMonth(cardCutoffDay, cardDueDay, effectiveAutoCycleKey, new Date(), language) : null;
  const recentCycles = cardCutoffDay
    ? getRecentCreditCardCycles(cardCutoffDay, cardDueDay, statementCycle || autoCycleKey || undefined, 8, 2, new Date(), language)
    : [];

  return (
    <div className="fixed inset-0 bg-black/40 dark:bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto text-[#1D1D1F] dark:text-[#F5F5F7]">
        <div className="flex justify-between items-center">
          <h3 className="text-lg font-bold tracking-tight text-[#1D1D1F] dark:text-white">
            {isTransfer
              ? t('modal_edit_transfer_title')
              : type === 'income'
              ? t('modal_edit_income_title')
              : t('modal_edit_expense_title')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common_close')}
            className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Type Switcher */}
          {!isTransfer && (
            <div className="flex p-1 bg-[#F2F2F7] dark:bg-[#2C2C2E] rounded-full border border-black/[0.04] dark:border-white/5">
              <button
                type="button"
                onClick={() => setType('expense')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-full transition ${
                  type === 'expense'
                    ? 'bg-[#FF3B30] text-white shadow-sm'
                    : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white'
                }`}
              >
                {t('common_expense')}
              </button>
              <button
                type="button"
                onClick={() => setType('income')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-full transition ${
                  type === 'income'
                    ? 'bg-[#34C759] text-white dark:text-black shadow-sm'
                    : 'text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white'
                }`}
              >
                {t('common_income')}
              </button>
            </div>
          )}

          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('modal_title_req')}</label>
            <input
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('modal_amount_label', { currency: currencySymbol })}</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={e => setAmount(e.target.value)}
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('modal_category_label')}</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
              >
                {availableCategories.map(c => (
                  <option key={c} value={c} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{tCat(c)}</option>
                ))}
              </select>
            </div>
          </div>

          {budgets.length > 0 && (
            <div className="space-y-2.5 bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.04] dark:border-white/5 p-3 rounded-2xl">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-[#86868B] block">
                  {isTransfer ? t('modal_link_from') : t('modal_link_account_req')}
                </label>
                {isTransfer && budgetId && transferToBudgetId && (
                  <button
                    type="button"
                    onClick={() => {
                      const prev = budgetId;
                      setBudgetId(transferToBudgetId);
                      setTransferToBudgetId(prev);
                      const nextDest = budgets.find(b => b.id === prev);
                      setIsLoanPayment(nextDest?.accountType === 'credit_card' || nextDest?.accountType === 'loan');
                    }}
                    className="text-[11px] font-semibold text-[#0071E3] dark:text-[#5AC8FA] hover:underline flex items-center gap-1 shrink-0"
                  >
                    <ArrowRightLeft className="w-3 h-3" /> {t('modal_swap')}
                  </button>
                )}
              </div>
              <select
                value={budgetId}
                onChange={e => {
                  const nextId = e.target.value;
                  setBudgetId(nextId);
                  if (nextId === transferToBudgetId) {
                    setTransferToBudgetId('');
                  }
                  const matched = budgets.find(b => b.id === nextId);
                  if (!matched || (matched.accountType !== 'credit_card' && matched.accountType !== 'loan')) {
                    if (!isTransfer) setIsLoanPayment(false);
                  }
                }}
                className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
              >
                <option value="" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('modal_none_cat_only')}</option>
                {budgets.map(b => (
                  <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">
                    {b.name || b.category} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                  </option>
                ))}
              </select>

              {budgets.length >= 2 && (
                <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isTransfer}
                    onChange={e => {
                      const checked = e.target.checked;
                      setIsTransfer(checked);
                      if (!checked) {
                        setTransferToBudgetId('');
                      } else {
                        // Smart direction: if this was an Income deposited into budgetId, budgetId is destination!
                        if (type === 'income' && budgetId) {
                          const currentDest = budgetId;
                          const fallbackSource =
                            budgets.find(b => b.id !== currentDest && (b.accountType === 'bank_account' || b.accountType === 'debit_account'))?.id ||
                            budgets.find(b => b.id !== currentDest)?.id ||
                            '';
                          setBudgetId(fallbackSource);
                          setTransferToBudgetId(currentDest);
                          const dest = budgets.find(b => b.id === currentDest);
                          setIsLoanPayment(dest?.accountType === 'credit_card' || dest?.accountType === 'loan');
                        } else {
                          const currentSource =
                            budgetId ||
                            budgets.find(b => b.accountType === 'bank_account' || b.accountType === 'debit_account')?.id ||
                            budgets[0]?.id ||
                            '';
                          if (!budgetId && currentSource) setBudgetId(currentSource);
                          const fallbackDest = budgets.find(b => b.id !== currentSource)?.id || '';
                          setTransferToBudgetId(fallbackDest);
                          const dest = budgets.find(b => b.id === fallbackDest);
                          setIsLoanPayment(dest?.accountType === 'credit_card' || dest?.accountType === 'loan');
                        }
                      }
                    }}
                    className="accent-[#0071E3] w-3.5 h-3.5"
                  />
                  <span className="text-[11px] text-[#0071E3] dark:text-blue-300 font-medium">
                    {t('modal_link_as_transfer')}
                  </span>
                </label>
              )}

              {isTransfer && (
                <div className="space-y-2">
                  <div>
                    <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('modal_to_dest_no_star')}</label>
                    <select
                      value={transferToBudgetId}
                      onChange={e => {
                        const nextDestId = e.target.value;
                        setTransferToBudgetId(nextDestId);
                        const dest = budgets.find(b => b.id === nextDestId);
                        setIsLoanPayment(dest?.accountType === 'credit_card' || dest?.accountType === 'loan');
                      }}
                      className="w-full bg-white dark:bg-[#1C1C1E] border border-[#0071E3]/40 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
                    >
                      <option value="" className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">{t('modal_select_dest_opt')}</option>
                      {budgets
                        .filter(b => b.id !== budgetId)
                        .map(b => (
                          <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white">
                            {b.name || b.category} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                          </option>
                        ))}
                    </select>
                  </div>

                  {transferToBudgetId && (
                    <p className={`text-[10px] leading-snug ${transferTargetIsDebt ? 'text-[#248A3D] dark:text-[#34C759]' : 'text-[#0071E3]/80 dark:text-blue-300/80'}`}>
                      {transferTargetIsDebt
                        ? `• ${t('modal_link_debt_effect')}`
                        : `• ${t('modal_link_internal_effect')}`}
                    </p>
                  )}
                </div>
              )}

              {onOpenLinkTransfer && !tx.isTransfer && budgets.length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLinkTransfer(tx);
                  }}
                  className="w-full py-1.5 px-3 rounded-xl bg-[#0071E3]/10 hover:bg-[#0071E3]/20 text-[#0071E3] dark:text-[#5AC8FA] border border-[#0071E3]/25 text-[11px] font-semibold transition flex items-center justify-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {t('modal_pair_merge_btn')}
                </button>
              )}

              {!isTransfer && selectedBudget && (selectedBudget.accountType === 'credit_card' || selectedBudget.accountType === 'loan') && (
                <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isLoanPayment}
                    onChange={e => setIsLoanPayment(e.target.checked)}
                    className="accent-[#34C759] w-3.5 h-3.5"
                  />
                  <span className="text-[11px] text-[#248A3D] dark:text-emerald-400 font-medium">
                    {t('modal_payment_abono_to', { name: selectedBudget.name || selectedBudget.category })}
                  </span>
                </label>
              )}

              {cardBudget && cardCutoffDay && autoCycleInfo && (
                <div className="pt-2 border-t border-black/[0.06] dark:border-white/10 space-y-1">
                  <label className="text-[10px] font-semibold text-[#86868B] uppercase tracking-wider block">
                    {t('modal_stmt_cycle_cutoff', { day: cardCutoffDay })}
                  </label>
                  <select
                    value={statementCycle}
                    onChange={e => setStatementCycle(e.target.value)}
                    className="w-full bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-xl px-2.5 py-1.5 text-[11px] text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
                  >
                    <option value="">
                      {isCardPaymentAuto ? t('modal_cycle_auto_prev_short') : t('modal_cycle_auto_date_short')} {autoCycleInfo.label} ({autoCycleInfo.periodLabel})
                    </option>
                    {recentCycles.map(c => (
                      <option key={c.cycleKey} value={c.cycleKey}>
                        {t('modal_cycle_item', { label: c.label, period: c.periodLabel })}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('common_date')}</label>
            <input
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          {(() => {
            const cleanTxDate = (date || '').slice(0, 10);
            const anchoredAccs = (
              isTransfer ? [selectedBudget, transferTargetBudget] : [selectedBudget]
            ).filter(
              (acc): acc is Budget =>
                Boolean(
                  acc &&
                    (acc.accountType === 'bank_account' ||
                      acc.accountType === 'debit_account' ||
                      acc.accountType === 'credit_card') &&
                    acc.balanceAnchorDate &&
                    /^\d{4}-\d{2}-\d{2}$/.test(acc.balanceAnchorDate)
                )
            );
            if (anchoredAccs.length === 0 || !cleanTxDate) return null;
            const beforeAnchorAccs = anchoredAccs.filter(acc => cleanTxDate < (acc.balanceAnchorDate || ''));
            const sameDayAnchorAccs = anchoredAccs.filter(acc => cleanTxDate === (acc.balanceAnchorDate || ''));
            const beforeHasCard = beforeAnchorAccs.some(a => a.accountType === 'credit_card');
            return (
              <>
                {beforeAnchorAccs.length > 0 && (
                  <div className="bg-[#0071E3]/10 border border-[#0071E3]/25 rounded-xl px-3 py-2 text-[11px] text-[#0071E3] dark:text-blue-300 leading-snug">
                    {t('modal_before_anchor_prefix', { accounts: beforeAnchorAccs.map(a => `${a.name || a.category}: ${a.balanceAnchorDate}`).join(', ') })}{' '}
                    {beforeHasCard ? t('modal_before_anchor_card') : t('modal_before_anchor_bank')}
                  </div>
                )}
                {sameDayAnchorAccs.length > 0 && (
                  <label className="flex items-start gap-2 bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.06] dark:border-white/10 rounded-xl px-3 py-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={alreadyIncludedInAnchor}
                      onChange={e => setAlreadyIncludedInAnchor(e.target.checked)}
                      className="accent-[#0071E3] w-3.5 h-3.5 mt-0.5 shrink-0"
                    />
                    <span className="text-[11px] text-[#1D1D1F] dark:text-zinc-200 leading-snug">
                      {t('modal_already_included_date_prefix')} <strong>{sameDayAnchorAccs[0].balanceAnchorDate}</strong> {t('modal_already_included_date_suffix')}
                    </span>
                  </label>
                )}
              </>
            );
          })()}

          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('modal_notes_label')}</label>
            <input
              type="text"
              maxLength={500}
              placeholder={t('modal_notes_ph_short')}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            {onDelete && tx ? (
              isConfirmingDelete ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await onDelete(tx.id);
                      onClose();
                    }}
                    className="bg-[#FF3B30] hover:bg-rose-600 text-white px-3 py-2 rounded-full text-xs font-semibold transition cursor-pointer"
                  >
                    {t('common_confirm_delete')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsConfirmingDelete(false)}
                    className="bg-[#F2F2F7] dark:bg-[#2C2C2E] text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white px-2.5 py-2 rounded-full text-xs font-semibold transition cursor-pointer"
                  >
                    {t('common_cancel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(true)}
                  className="bg-[#FF3B30]/10 hover:bg-[#FF3B30]/20 text-[#D70015] dark:text-rose-400 px-3.5 py-2 rounded-full text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
                  title={t('tx_delete_row_tip')}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('common_delete')}</span>
                </button>
              )
            ) : <div />}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:hover:bg-white/15 text-[#1D1D1F] dark:text-white px-4 py-2 rounded-full text-xs font-semibold transition cursor-pointer"
              >
                {t('common_cancel')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="bg-[#0071E3] hover:bg-[#0077ED] disabled:opacity-50 text-white px-4 py-2 rounded-full text-xs font-semibold transition cursor-pointer"
              >
                {isSubmitting ? t('common_updating') : t('modal_update_tx')}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
