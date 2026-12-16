import React from 'react';
import {
  X,
  Calendar,
  CreditCard,
  Tag,
  CheckCircle2,
  ArrowRightLeft,
  Link2,
  Users
} from 'lucide-react';
import { Transaction } from '../App';
import { Budget } from './BudgetsPage';
import {
  parseDayOfMonth,
  getCreditCardCycleForMonth,
  getCreditCardTransactionDisplayCycleKey,
  isCreditCardPaymentTx,
  formatShortIsoDate,
  getCleanTransactionDisplay,
  isDebtPaymentTransfer,
  isPureInternalTransfer
} from '../utils/financeMath';
import { useTranslation } from '../i18n/LanguageContext';

interface TransactionDetailDrawerProps {
  tx: Transaction | null;
  onClose: () => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => void;
  budgets: Budget[];
  currencySymbol: string;
  fxRateUsdToDop?: number;
  onLinkTransfer?: (tx: Transaction) => void;
}

export default function TransactionDetailDrawer({
  tx,
  onClose,
  onEdit,
  onDelete,
  budgets,
  currencySymbol,
  fxRateUsdToDop = 60.5,
  onLinkTransfer
}: TransactionDetailDrawerProps) {
  const { t, tCat, language } = useTranslation();
  const [isConfirmingDelete, setIsConfirmingDelete] = React.useState(false);

  React.useEffect(() => {
    setIsConfirmingDelete(false);
  }, [tx?.id]);

  if (!tx) return null;

  const linkedBudget = budgets.find(b => b.id === tx.budgetId);
  const transferToBudget = tx.transferToBudgetId ? budgets.find(b => b.id === tx.transferToBudgetId) : null;
  const cardBudget =
    linkedBudget?.accountType === 'credit_card'
      ? linkedBudget
      : transferToBudget?.accountType === 'credit_card'
      ? transferToBudget
      : null;
  const cardCutoffDay = cardBudget ? parseDayOfMonth(cardBudget.cutoffDate) : null;
  const cardDueDay = cardBudget ? parseDayOfMonth(cardBudget.dueDate) : null;
  const isCardPay = Boolean(cardBudget && isCreditCardPaymentTx(tx, cardBudget));
  const cardCycleKey = cardBudget ? getCreditCardTransactionDisplayCycleKey(tx, cardBudget, cardCutoffDay) : null;
  const cardCycleInfo =
    cardCutoffDay && cardCycleKey ? getCreditCardCycleForMonth(cardCutoffDay, cardDueDay, cardCycleKey, new Date(), language) : null;
  const isIncome = tx.type === 'income';
  const isDebtPay = isDebtPaymentTransfer(tx, budgets);
  const isPureTransfer = isPureInternalTransfer(tx, budgets);
  const { displayTitle, displayNotes } = getCleanTransactionDisplay(tx, linkedBudget, transferToBudget, language);

  const fxRate = fxRateUsdToDop > 0 ? fxRateUsdToDop : 60.5;
  const isUSD = currencySymbol === '$' || currencySymbol === 'US$';
  const convertedAmount = isUSD
    ? `RD$ ${(tx.amount * fxRate).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
    : `US$ ${(tx.amount / fxRate).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/45 dark:bg-black/75 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-md bg-white dark:bg-[#17171A] text-[#0E0E11] dark:text-[#F4F4F6] h-full shadow-2xl border-l border-black/[0.08] dark:border-white/[0.1] flex flex-col justify-between overflow-y-auto animate-in slide-in-from-right duration-300">
        {/* Header */}
        <div className="p-6 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between sticky top-0 bg-white/90 dark:bg-[#17171A]/95 backdrop-blur-md z-10">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs uppercase tracking-wider font-semibold text-[#86868B]">
              {t('drawer_title')}
            </span>
            {isDebtPay && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FF3B30]/15 text-[#D70015] dark:text-[#FF453A] border border-[#FF3B30]/30">
                {transferToBudget?.accountType === 'loan' || linkedBudget?.accountType === 'loan'
                  ? t('drawer_loan_pay_badge')
                  : t('drawer_card_pay_badge')}
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Hero Section */}
        <div className="p-6 space-y-5 flex-1">
          <div className="space-y-1">
            <h2 className="text-2xl font-bold tracking-[-0.03em] text-[#1D1D1F] dark:text-white">{displayTitle}</h2>
            <div className="text-3xl font-extrabold tracking-tight tabular-nums mt-2">
              <span className={isPureTransfer ? 'text-[#0071E3] dark:text-[#5AC8FA]' : isIncome ? 'text-[#248A3D] dark:text-[#34C759]' : 'text-[#1D1D1F] dark:text-white'}>
                {isPureTransfer ? '' : isIncome ? '+' : '-'} {currencySymbol}{tx.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <p className="text-xs text-[#86868B] tabular-nums pt-0.5">
              {t('drawer_approx_fx', { value: convertedAmount, rate: fxRate.toFixed(2) })}
            </p>
          </div>

          {/* Activity / Reconciliation Card */}
          <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.04] dark:border-white/5 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#86868B] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" /> {t('drawer_date')}
              </span>
              <span className="font-medium text-[#1D1D1F] dark:text-white tabular-nums">{tx.date}</span>
            </div>

            <div className="h-[0.5px] bg-black/[0.06] dark:bg-white/10" />

            <div className="flex items-center justify-between text-xs">
              <span className="text-[#86868B] flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" /> {t('drawer_category')}
              </span>
              <span className="font-medium text-[#1D1D1F] dark:text-white">{tCat(tx.category)}</span>
            </div>

            <div className="h-[0.5px] bg-black/[0.06] dark:bg-white/10" />

            <div className="flex items-center justify-between text-xs">
              <span className="text-[#86868B] flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5" /> {tx.isTransfer && transferToBudget ? t('drawer_from') : t('drawer_linked_product')}
              </span>
              <span className="font-medium text-[#1D1D1F] dark:text-white truncate max-w-[200px]">
                {linkedBudget ? linkedBudget.name || linkedBudget.category : t('drawer_general_ledger')}
              </span>
            </div>

            {tx.isTransfer && transferToBudget && (
              <>
                <div className="h-[0.5px] bg-black/[0.06] dark:bg-white/10" />
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#86868B] flex items-center gap-1.5">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-[#0071E3]" /> {t('drawer_to')}
                  </span>
                  <span className="font-medium text-[#1D1D1F] dark:text-white">
                    {transferToBudget.name || transferToBudget.category}
                  </span>
                </div>
              </>
            )}

            {cardBudget && cardCycleKey && (
              <>
                <div className="h-[0.5px] bg-black/[0.06] dark:bg-white/10" />
                <div className="flex items-start justify-between text-xs gap-2">
                  <span className="text-[#86868B] flex items-center gap-1.5 shrink-0">
                    <Calendar className="w-3.5 h-3.5 text-[#FF9F0A]" /> {isCardPay ? t('drawer_applies_cycle') : t('drawer_statement_cycle')}
                  </span>
                  <div className="text-right tabular-nums">
                    <span className="font-semibold text-[#1D1D1F] dark:text-white block">
                      {cardCycleInfo ? t('tx_badge_cycle', { cycle: cardCycleInfo.label }) : t('tx_badge_cycle', { cycle: cardCycleKey })}
                    </span>
                    {cardCycleInfo && (
                      <span className="text-[11px] text-[#86868B] block">
                        {cardCycleInfo.periodLabel}
                        {cardCycleInfo.dueDate ? ` • ${t('drawer_cycle_due_short', { date: formatShortIsoDate(cardCycleInfo.dueDate, language) })}` : ''}
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}

            {(tx.isLoanPayment || isDebtPay) && (
              <>
                <div className="h-[0.5px] bg-black/[0.06] dark:bg-white/10" />
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#86868B] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#D70015] dark:text-[#FF3B30]" /> {t('drawer_impact_cashflow')}
                  </span>
                  <span className="font-semibold text-[#D70015] dark:text-[#FF3B30]">
                    {t('drawer_real_outflow')}
                  </span>
                </div>
              </>
            )}

            {tx.sharedWithEmails && tx.sharedWithEmails.length > 0 && (
              <>
                <div className="h-[0.5px] bg-black/[0.06] dark:bg-white/10" />
                <div className="flex items-start justify-between text-xs gap-2">
                  <span className="text-[#86868B] flex items-center gap-1.5 shrink-0">
                    <Users className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#B9CEE8]" /> {t('drawer_shared_access')}
                  </span>
                  <div className="text-right">
                    {(tx.createdByName || tx.createdByEmail) && (
                      <span className="font-medium text-[#1D1D1F] dark:text-white block">
                        {t('drawer_recorded_by', { author: tx.createdByName || tx.createdByEmail || '' })}
                      </span>
                    )}
                    <span className="text-[11px] text-[#86868B] block break-all">
                      {tx.sharedWithEmails.join(', ')}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Notes */}
          {displayNotes && (
            <div className="bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-black/[0.04] dark:border-white/5 rounded-2xl p-4 space-y-2">
              <span className="text-[11px] text-[#86868B] uppercase tracking-wider font-semibold block">
                {t('common_notes')}
              </span>
              <p className="text-xs text-[#6E6E73] dark:text-zinc-300 leading-relaxed">
                {displayNotes}
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-6 border-t border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#17171A] flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              onEdit(tx);
              onClose();
            }}
            className="flex-1 min-w-[120px] py-2.5 rounded-full text-xs font-semibold bg-[#0E0E11] dark:bg-[#B9CEE8] text-white dark:text-[#0E0E11] hover:opacity-90 transition cursor-pointer"
          >
            {t('drawer_edit_btn')}
          </button>
          {onLinkTransfer && budgets.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                onLinkTransfer(tx);
                onClose();
              }}
              className="px-3.5 py-2.5 rounded-full text-xs font-semibold bg-[#0071E3]/10 text-[#0071E3] dark:text-[#5AC8FA] hover:bg-[#0071E3]/20 border border-[#0071E3]/25 transition active:scale-[0.98] flex items-center gap-1.5"
              title={tx.isTransfer ? t('drawer_link_transfer_tip_relink') : t('drawer_link_transfer_tip')}
            >
              <Link2 className="w-3.5 h-3.5" />
              {tx.isTransfer ? t('drawer_relink_btn') : t('drawer_link_btn')}
            </button>
          )}
          {isConfirmingDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onDelete(tx.id);
                  onClose();
                }}
                className="px-4 py-2.5 rounded-full text-xs font-semibold bg-[#FF3B30] text-white hover:bg-rose-600 transition active:scale-[0.98] cursor-pointer"
              >
                {t('drawer_confirm_delete_btn')}
              </button>
              <button
                type="button"
                onClick={() => setIsConfirmingDelete(false)}
                className="px-3 py-2.5 rounded-full text-xs font-semibold bg-[#F2F2F7] dark:bg-white/10 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white transition cursor-pointer"
              >
                {t('common_cancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsConfirmingDelete(true)}
              className="px-4 py-2.5 rounded-full text-xs font-semibold bg-[#FF3B30]/12 text-[#D70015] dark:text-rose-300 hover:bg-[#FF3B30]/20 border border-[#FF3B30]/25 transition active:scale-[0.98] cursor-pointer"
            >
              {t('common_delete')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

