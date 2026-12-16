import React, { useState, useEffect } from 'react';
import { X, ArrowRightLeft } from 'lucide-react';
import { Budget } from './BudgetsPage';
import {
  parseDayOfMonth,
  getCreditCardPaymentAppliedCycleKey,
  getCreditCardCycleForMonth
} from '../utils/financeMath';
import { useTranslation } from '../i18n/LanguageContext';
import { TranslationKey } from '../i18n/translations';

interface TransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  budgets: Budget[];
  currencySymbol: string;
  initialFromId?: string;
  initialToId?: string;
  initialAmount?: number;
  initialTitle?: string;
  onSave: (data: {
    fromBudgetId: string;
    toBudgetId: string;
    amount: number;
    date: string;
    title?: string;
    notes?: string;
    alreadyIncludedInAnchor?: boolean;
  }) => Promise<void>;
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

export default function TransferModal({
  isOpen,
  onClose,
  budgets,
  currencySymbol,
  initialFromId,
  initialToId,
  initialAmount,
  initialTitle,
  onSave
}: TransferModalProps) {
  const { t, language } = useTranslation();
  const [fromId, setFromId] = useState(budgets[0]?.id || '');
  const [toId, setToId] = useState(budgets[1]?.id || '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [alreadyIncludedInAnchor, setAlreadyIncludedInAnchor] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen && budgets.length > 0) {
      let defaultTo = initialToId || '';
      let defaultFrom = initialFromId || '';

      if (initialToId) {
        if (!defaultFrom || defaultFrom === initialToId) {
          defaultFrom =
            budgets.find(b => (b.accountType === 'bank_account' || b.accountType === 'debit_account') && b.id !== initialToId)?.id ||
            budgets.find(b => b.id !== initialToId)?.id ||
            '';
        }
      } else {
        if (!defaultFrom) {
          defaultFrom =
            budgets.find(b => b.accountType === 'bank_account' || b.accountType === 'debit_account')?.id ||
            budgets[0]?.id ||
            '';
        }
        defaultTo = budgets.find(b => b.id !== defaultFrom)?.id || '';
      }

      setFromId(defaultFrom);
      setToId(defaultTo);
      setAmount(initialAmount ? String(initialAmount) : '');
      setDate(new Date().toISOString().split('T')[0]);
      const destinationAcc = budgets.find(b => b.id === defaultTo);
      setTitle(
        initialTitle ||
          (destinationAcc
            ? `${t('common_payment')} ${destinationAcc.name || destinationAcc.category}`
            : '')
      );
      setNotes('');
      setAlreadyIncludedInAnchor(false);
    }
  }, [isOpen, initialFromId, initialToId, initialAmount, initialTitle, budgets, t]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Math.abs(parseFloat(amount));
    if (!fromId || !toId || fromId === toId || isNaN(parsedAmount) || parsedAmount <= 0) return;

    setIsSubmitting(true);
    try {
      await onSave({
        fromBudgetId: fromId,
        toBudgetId: toId,
        amount: parsedAmount,
        date: date || new Date().toISOString().split('T')[0],
        title: title.trim() || undefined,
        notes: notes.trim() || undefined,
        alreadyIncludedInAnchor: alreadyIncludedInAnchor || undefined
      });
      onClose();
    } catch (err) {
      console.error('Failed to save transfer:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const amt = Math.abs(parseFloat(amount) || 0);
  const fromAcc = budgets.find(b => b.id === fromId);
  const toAcc = budgets.find(b => b.id === toId);
  const toIsDebt = toAcc?.accountType === 'credit_card' || toAcc?.accountType === 'loan';
  const fromIsLiquid = fromAcc?.accountType === 'bank_account' || fromAcc?.accountType === 'debit_account';
  const toIsLiquid = toAcc?.accountType === 'bank_account' || toAcc?.accountType === 'debit_account';
  const toCardCutoffDay = toAcc?.accountType === 'credit_card' ? parseDayOfMonth(toAcc.cutoffDate) : null;
  const toCardDueDay = toAcc?.accountType === 'credit_card' ? parseDayOfMonth(toAcc.dueDate) : null;
  const appliedCardCycleKey =
    toAcc?.accountType === 'credit_card' && toCardCutoffDay
      ? getCreditCardPaymentAppliedCycleKey(date || new Date().toISOString().split('T')[0], toCardCutoffDay)
      : null;
  const appliedCardCycleInfo =
    toCardCutoffDay && appliedCardCycleKey
      ? getCreditCardCycleForMonth(toCardCutoffDay, toCardDueDay, appliedCardCycleKey, new Date(), language)
      : null;

  return (
    <div className="fixed inset-0 bg-black/40 dark:bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.06] dark:border-white/10 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto text-[#1D1D1F] dark:text-[#F5F5F7]">
        <div className="flex justify-between items-center">
          <h3 className="text-lg font-bold tracking-tight text-[#1D1D1F] dark:text-white flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-[#0071E3]" />
            {t('modal_transfer_title')}
          </h3>
          <button
            onClick={onClose}
            aria-label={t('common_close')}
            className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[11px] text-[#86868B]">
          {t('modal_transfer_desc_long')}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="text-[11px] text-[#86868B] block mb-1">{t('modal_from_source')}</label>
            <select
              required
              value={fromId}
              onChange={e => {
                const nextFrom = e.target.value;
                setFromId(nextFrom);
                if (nextFrom === toId) {
                  const nextTo = budgets.find(b => b.id !== nextFrom)?.id || '';
                  setToId(nextTo);
                }
              }}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
            >
              {budgets.map(b => (
                <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E]">
                  {b.name || b.category} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] text-[#86868B] block mb-1">{t('modal_to_dest')}</label>
            <select
              required
              value={toId}
              onChange={e => setToId(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
            >
              <option value="" className="bg-white dark:bg-[#1C1C1E]">{t('modal_select_dest_opt')}</option>
              {budgets
                .filter(b => b.id !== fromId)
                .map(b => (
                  <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E]">
                    {b.name || b.category} {getAccountTypeLabel(b.accountType, t)}{b.sharedWithEmails && b.sharedWithEmails.length > 0 ? ` · ${t('common_shared')}` : ''}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-[#86868B] block mb-1">{t('modal_amount_label', { currency: currencySymbol })}</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#86868B] block mb-1">{t('common_date')}</label>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#0071E3]"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] text-[#86868B] block mb-1">{t('modal_title_opt')}</label>
            <input
              type="text"
              maxLength={200}
              placeholder={t('modal_transfer_title_ph')}
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          <div>
            <label className="text-[11px] text-[#86868B] block mb-1">{t('modal_notes_label')}</label>
            <input
              type="text"
              maxLength={500}
              placeholder={t('modal_transfer_notes_ph')}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          {(() => {
            const cleanTxDate = (date || '').slice(0, 10);
            const anchoredAccs = [fromAcc, toAcc].filter(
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
            return (
              <>
                {beforeAnchorAccs.length > 0 && (
                  <div className="bg-[#0071E3]/10 border border-[#0071E3]/25 rounded-xl px-3 py-2 text-[11px] text-[#0071E3] dark:text-blue-300 leading-snug">
                    {t('modal_before_anchor_transfer', { accounts: beforeAnchorAccs.map(a => `${a.name || a.category}: ${a.balanceAnchorDate}`).join(', ') })}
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

          {fromAcc && toAcc && amt > 0 && (
            <div className="bg-[#0071E3]/10 border border-[#0071E3]/25 rounded-2xl p-3 text-[11px] space-y-1 text-[#0071E3] dark:text-blue-200 tabular-nums">
              {fromIsLiquid && (
                <div>• {t('modal_balance_decreases', { name: fromAcc.name || fromAcc.category, amount: `${currencySymbol}${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}</div>
              )}
              {toIsLiquid && (
                <div>• {t('modal_balance_increases', { name: toAcc.name || toAcc.category, amount: `${currencySymbol}${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}</div>
              )}
              {toIsDebt && (
                <div>• {t('modal_debt_reduces', { name: toAcc.name || toAcc.category, amount: `${currencySymbol}${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}</div>
              )}
              {appliedCardCycleInfo && (
                <div className="text-[10px] text-[#0071E3] dark:text-[#5AC8FA] pt-0.5 font-medium">
                  {t('modal_transfer_applied_cycle_pre')} <strong>{appliedCardCycleInfo.label}</strong> ({appliedCardCycleInfo.periodLabel}) {t('modal_transfer_applied_cycle_post')}
                </div>
              )}
              {toIsDebt ? (
                <div className="text-[10px] text-[#248A3D] dark:text-[#34C759] pt-0.5 font-medium">
                  {t('modal_debt_cashflow_spending')}
                </div>
              ) : (
                <div className="text-[10px] text-[#0071E3]/80 dark:text-blue-300/80 pt-0.5">
                  {t('modal_internal_cashflow_bullet')}
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:hover:bg-white/15 text-[#1D1D1F] dark:text-white py-2.5 rounded-full text-xs font-semibold transition"
            >
              {t('common_cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !fromId || !toId || fromId === toId || amt <= 0}
              className="flex-1 bg-[#0071E3] hover:bg-[#0077ED] disabled:opacity-50 text-white py-2.5 rounded-full text-xs font-semibold transition"
            >
              {isSubmitting ? t('common_saving') : t('modal_save_transfer')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
