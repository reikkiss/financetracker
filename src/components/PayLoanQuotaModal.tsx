import React, { useState, useEffect, useMemo } from 'react';
import { X, Calendar, DollarSign, Wallet, CheckCircle2, AlertCircle } from 'lucide-react';
import { Budget } from './BudgetsPage';
import { LoanQuota, getTodayIsoLocal } from '../utils/financeMath';
import { useTranslation } from '../i18n/LanguageContext';

export interface PayLoanQuotaPayload {
  loanId: string;
  quotaId: string;
  amount: number;
  sourceBudgetId?: string; // empty/undefined if external cash
  date: string;
  notes?: string;
}

interface PayLoanQuotaModalProps {
  isOpen: boolean;
  onClose: () => void;
  loan: Budget | null;
  quota: LoanQuota | null;
  budgets: Budget[];
  currencySymbol: string;
  onConfirmPay: (payload: PayLoanQuotaPayload) => Promise<void>;
}

export default function PayLoanQuotaModal({
  isOpen,
  onClose,
  loan,
  quota,
  budgets,
  currencySymbol,
  onConfirmPay
}: PayLoanQuotaModalProps) {
  const { t } = useTranslation();
  const [amountStr, setAmountStr] = useState('');
  const [sourceBudgetId, setSourceBudgetId] = useState<string>('');
  const [date, setDate] = useState(getTodayIsoLocal());
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Liquid bank / debit accounts available to pay from
  const liquidAccounts = useMemo(() => {
    return budgets.filter(b => b.accountType === 'bank_account' || b.accountType === 'debit_account');
  }, [budgets]);

  const existingPaid = Number(quota?.paidAmount || 0);
  const quotaTotal = Number(quota?.amount || 0);
  const remainingOnQuota = Math.max(0, Number((quotaTotal - existingPaid).toFixed(2)));

  const existingInterestPaid = Number(quota?.paidInterestAmount || 0);
  const remainingInterestDue = Math.max(0, Number(((quota?.interestAmount || 0) - existingInterestPaid).toFixed(2)));

  useEffect(() => {
    if (isOpen && quota) {
      const rem = Math.max(0, Number(((quota.amount || 0) - (quota.paidAmount || 0)).toFixed(2)));
      setAmountStr(rem > 0 ? rem.toFixed(2) : (quota.amount || 0).toFixed(2));
      setDate(getTodayIsoLocal());
      setNotes('');
      // Default to first liquid account if available
      const defaultLiquid = liquidAccounts[0]?.id || 'external';
      setSourceBudgetId(defaultLiquid);
    }
  }, [isOpen, quota, liquidAccounts]);

  if (!isOpen || !loan || !quota) return null;

  const enteredAmount = Math.abs(parseFloat(amountStr) || 0);

  // Calculate split of enteredAmount
  const interestPortion = Math.min(enteredAmount, remainingInterestDue);
  const principalPortion = Math.max(0, Number((enteredAmount - interestPortion).toFixed(2)));

  const willBeFullyPaid = enteredAmount >= remainingOnQuota - 0.05 && remainingOnQuota > 0;
  const newQuotaRemaining = Math.max(0, Number((remainingOnQuota - enteredAmount).toFixed(2)));
  const excessOverQuota = Math.max(0, Number((enteredAmount - remainingOnQuota).toFixed(2)));

  const selectedSourceAcc = liquidAccounts.find(b => b.id === sourceBudgetId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enteredAmount <= 0) return;

    setIsSubmitting(true);
    try {
      await onConfirmPay({
        loanId: loan.id,
        quotaId: quota.id,
        amount: enteredAmount,
        sourceBudgetId: sourceBudgetId === 'external' ? undefined : sourceBudgetId,
        date: date || getTodayIsoLocal(),
        notes: notes.trim() || undefined
      });
      onClose();
    } catch (err) {
      console.error('Failed to process loan payment:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 dark:bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1C1C1E] border border-black/[0.08] dark:border-white/10 rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto text-[#1D1D1F] dark:text-[#F5F5F7]">
        {/* Header */}
        <div className="flex justify-between items-start">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#AF52DE]/15 text-[#8944AB] dark:text-purple-300">
                {t('default_quota_label', { num: quota.quotaNumber })}
              </span>
              <span className="text-xs text-[#86868B]">{t('modal_pay_quota_subtitle', { date: quota.dueDate })}</span>
            </div>
            <h3 className="text-lg font-bold tracking-tight text-[#1D1D1F] dark:text-white mt-1">
              {t('modal_pay_quota_heading', { name: loan.name || loan.category })}
            </h3>
          </div>
          <button
            onClick={onClose}
            aria-label={t('common_close')}
            className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quota Summary Card */}
        <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-black/[0.05] dark:border-white/10 rounded-2xl p-3.5 space-y-2">
          <div className="flex justify-between items-baseline text-xs">
            <span className="text-[#86868B]">{t('modal_pay_quota_amt_label')}</span>
            <span className="font-semibold tabular-nums text-[#1D1D1F] dark:text-white">
              {currencySymbol}{quotaTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
          </div>

          {existingPaid > 0 && (
            <div className="flex justify-between items-baseline text-xs text-[#248A3D] dark:text-[#34C759]">
              <span>{t('modal_pay_quota_paid_label')}</span>
              <span className="font-semibold tabular-nums">
                - {currencySymbol}{existingPaid.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
          )}

          <div className="flex justify-between items-baseline text-sm pt-1 border-t border-black/[0.06] dark:border-white/10">
            <span className="font-medium text-[#1D1D1F] dark:text-white">{t('modal_pay_quota_rem_label')}</span>
            <span className="font-bold text-[#AF52DE] dark:text-purple-300 tabular-nums">
              {currencySymbol}{remainingOnQuota.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] text-[#86868B] pt-1">
            <div>
              {t('modal_pay_quota_prin_label')} {currencySymbol}{(quota.principalAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </div>
            <div className="text-right">
              {t('modal_pay_quota_int_label')} {currencySymbol}{(quota.interestAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Amount Input */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="text-[11px] font-medium text-[#86868B]">{t('modal_pay_quota_amt_input', { currency: currencySymbol })}</label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setAmountStr(remainingOnQuota.toFixed(2))}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#AF52DE]/15 hover:bg-[#AF52DE]/25 text-[#8944AB] dark:text-purple-300 transition"
                >
                  {t('modal_pay_quota_full_rem')}
                </button>
                {remainingOnQuota > 10 && (
                  <button
                    type="button"
                    onClick={() => setAmountStr((remainingOnQuota / 2).toFixed(2))}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20 text-[#1D1D1F] dark:text-zinc-200 transition"
                  >
                    50%
                  </button>
                )}
                {remainingInterestDue > 0 && remainingInterestDue < remainingOnQuota && (
                  <button
                    type="button"
                    onClick={() => setAmountStr(remainingInterestDue.toFixed(2))}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20 text-[#1D1D1F] dark:text-zinc-200 transition"
                  >
                    {t('modal_pay_quota_interest_only')}
                  </button>
                )}
              </div>
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-[#86868B]">
                {currencySymbol}
              </span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amountStr}
                onChange={e => setAmountStr(e.target.value)}
                placeholder="0.00"
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl pl-9 pr-3 py-2.5 text-sm font-semibold text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#AF52DE]"
              />
            </div>
          </div>

          {/* Account Source Selector */}
          <div>
            <label className="text-[11px] font-medium text-[#86868B] block mb-1">
              {t('modal_pay_quota_from_source')}
            </label>
            <select
              value={sourceBudgetId}
              onChange={e => setSourceBudgetId(e.target.value)}
              className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#AF52DE]"
            >
              {liquidAccounts.map(b => (
                <option key={b.id} value={b.id} className="bg-white dark:bg-[#1C1C1E]">
                  {b.name || b.category} {t('modal_pay_quota_bal_tag', { amount: `${currencySymbol}${(b.accountBalance || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                </option>
              ))}
              <option value="external" className="bg-white dark:bg-[#1C1C1E]">
                {t('modal_pay_quota_external_opt')}
              </option>
            </select>
          </div>

          {/* Date Picker */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="text-[11px] font-medium text-[#86868B]">{t('modal_pay_quota_date_label')}</label>
                <button
                  type="button"
                  onClick={() => setDate(getTodayIsoLocal())}
                  className="text-[10px] text-[#0071E3] hover:underline"
                >
                  {t('modal_pay_quota_today')}
                </button>
              </div>
              <input
                type="date"
                required
                value={date}
                onChange={e => setDate(e.target.value)}
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white tabular-nums focus:outline-none focus:border-[#AF52DE]"
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-[#86868B] block mb-1">{t('modal_pay_quota_notes_ref')}</label>
              <input
                type="text"
                maxLength={500}
                placeholder={t('modal_pay_quota_notes_ph_short')}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/10 rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-white focus:outline-none focus:border-[#AF52DE]"
              />
            </div>
          </div>

          {/* Dynamic Preview & Impact Banner */}
          {enteredAmount > 0 && (
            <div className="bg-[#AF52DE]/10 border border-[#AF52DE]/25 rounded-2xl p-3 text-xs space-y-1.5 text-[#8944AB] dark:text-purple-200">
              <div className="flex items-center gap-2 font-semibold">
                {willBeFullyPaid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-[#34C759] shrink-0" />
                    <span className="text-[#248A3D] dark:text-[#34C759]">
                      {t('modal_pay_quota_settled_100')}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-4 h-4 text-[#AF52DE] shrink-0" />
                    <span>
                      {t('modal_pay_quota_partial_warn', { amount: `${currencySymbol}${newQuotaRemaining.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                    </span>
                  </>
                )}
              </div>

              {excessOverQuota > 0 && (
                <div className="text-[11px] text-[#248A3D] dark:text-[#34C759]">
                  • {t('modal_pay_quota_excess_warn', { amount: `${currencySymbol}${excessOverQuota.toLocaleString('en-US', { minimumFractionDigits: 2 })}` })}
                </div>
              )}

              <div className="text-[11px] text-[#6E6E73] dark:text-zinc-300 pt-1 border-t border-[#AF52DE]/20 flex justify-between">
                <span>{t('modal_pay_quota_est_split')}</span>
                <span className="tabular-nums">
                  {t('modal_pay_quota_split_info', {
                    interest: `${currencySymbol}${interestPortion.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
                    principal: `${currencySymbol}${principalPortion.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                  })}
                </span>
              </div>

              {selectedSourceAcc ? (
                <div className="text-[11px] text-[#0071E3] dark:text-blue-300 pt-0.5">
                  • {t('modal_pay_quota_debit_info', {
                    amount: `${currencySymbol}${enteredAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
                    account: selectedSourceAcc.name || selectedSourceAcc.category
                  })}
                </div>
              ) : (
                <div className="text-[11px] text-[#86868B] dark:text-zinc-400 pt-0.5">
                  {t('modal_pay_quota_ext_info')}
                </div>
              )}
            </div>
          )}

          {/* Action Buttons */}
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
              disabled={isSubmitting || enteredAmount <= 0}
              className="flex-1 bg-[#AF52DE] hover:bg-purple-600 disabled:opacity-50 text-white py-2.5 rounded-full text-xs font-semibold transition tabular-nums"
            >
              {isSubmitting
                ? t('modal_pay_quota_processing')
                : t('modal_pay_quota_confirm', {
                    amount: `${currencySymbol}${enteredAmount > 0 ? enteredAmount.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}`
                  })}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
