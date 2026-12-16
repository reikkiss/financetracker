import React from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

interface MonthlyStatsPageProps {
  statsQuarterFilter: 'All' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
  setStatsQuarterFilter: (q: 'All' | 'Q1' | 'Q2' | 'Q3' | 'Q4') => void;
  filteredMonthsStats: any[];
  currencySymbol: string;
  selectedMonth?: string;
  onSelectMonth?: (month: string) => void;
}

export default function MonthlyStatsPage({
  statsQuarterFilter,
  setStatsQuarterFilter,
  filteredMonthsStats,
  currencySymbol,
  selectedMonth,
  onSelectMonth
}: MonthlyStatsPageProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Quarter Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
            {t('stats_eyebrow')}
          </span>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white">
            {t('stats_heading')}
          </h2>
        </div>

        <div className="flex p-1 bg-black/[0.04] dark:bg-[#17171A] rounded-full border border-black/[0.08] dark:border-white/[0.08] self-start sm:self-center">
          {(['All', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map(q => (
            <button
              key={q}
              type="button"
              onClick={() => setStatsQuarterFilter(q)}
              className={`py-1.5 px-3.5 rounded-full text-xs font-medium transition cursor-pointer ${
                statsQuarterFilter === q
                  ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] font-semibold'
                  : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
              }`}
            >
              {q === 'All' ? t('stats_all') : q}
            </button>
          ))}
        </div>
      </div>

      {/* Monthly Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {filteredMonthsStats.map(m => {
          const mIncome = m.income || 0;
          const mExpense = m.expense || 0;
          const mCashflow = m.cashflow || 0;
          const ratio = m.ratio || 0;
          const isSelected = selectedMonth === m.key;

          return (
            <div
              key={m.key}
              onClick={() => onSelectMonth && onSelectMonth(m.key)}
              className={`bento-card p-5 space-y-4 flex flex-col justify-between transition cursor-pointer hover:border-black/25 dark:hover:border-white/25 ${
                isSelected
                  ? 'border-[#0E0E11] dark:border-[#B9CEE8] ring-1 ring-[#0E0E11]/20 dark:ring-[#B9CEE8]/35'
                  : m.isCurrentMonth
                  ? 'border-black/20 dark:border-white/20'
                  : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.08] pb-3 mb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-[#0E0E11] dark:text-white text-sm tracking-tight truncate">
                      {m.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-semibold shrink-0">
                    {isSelected && (
                      <span className="text-[#0E0E11] dark:text-[#B9CEE8]">{t('stats_status_active')}</span>
                    )}
                    {m.isCurrentMonth && !isSelected && (
                      <span className="text-[#6B7280] dark:text-[#ECC7EC]">{t('stats_status_current')}</span>
                    )}
                    <span className="text-[#6B7280] dark:text-[#8C8E96]">{m.q}</span>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-[#6B7280] dark:text-[#8C8E96] flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> {t('stats_income_col')}
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold font-mono-num">
                      {currencySymbol}{mIncome.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-[#6B7280] dark:text-[#8C8E96] flex items-center gap-1.5">
                      <TrendingDown className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" /> {t('stats_expense_col')}
                    </span>
                    <span className="text-[#0E0E11] dark:text-[#F4F4F6] font-semibold font-mono-num">
                      {currencySymbol}{mExpense.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>

                  <div className="h-[1px] bg-black/[0.06] dark:bg-white/[0.07] my-1" />

                  <div className="flex justify-between items-center">
                    <span className="text-[#6B7280] dark:text-[#8C8E96] font-medium">{t('stats_net_cashflow_col')}</span>
                    <span
                      className={`font-semibold font-mono-num text-sm ${
                        mCashflow >= 0 ? 'text-emerald-600 dark:text-[#B9CEE8]' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {mCashflow >= 0 ? '+' : ''}
                      {currencySymbol}{mCashflow.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-2">
                <div className="w-full bg-black/[0.07] dark:bg-white/[0.08] h-[3px] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.min(100, ratio)}%`,
                      backgroundColor: ratio > 90 ? '#F43F5E' : ratio > 75 ? '#ECC7EC' : '#B9CEE8'
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-[#6B7280] dark:text-[#8C8E96]">
                  <span>{t('stats_expense_ratio_col')}</span>
                  <span className="font-mono-num font-semibold text-[#0E0E11] dark:text-[#F4F4F6]">{ratio}%</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
