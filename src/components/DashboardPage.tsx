import React, { useState, useMemo, useRef } from 'react';
import {
  Plus,
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  CreditCard,
  Building2,
  Wallet,
  ArrowRightLeft,
  AlertTriangle,
  CheckCircle2,
  Calendar
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip
} from 'recharts';
import { Budget } from './BudgetsPage';
import TransactionDetailDrawer from './TransactionDetailDrawer';
import {
  calculateCreditCardMonthlyLimit,
  parseDayOfMonth,
  getActiveCreditCardCycleKey,
  getCreditCardCycleForMonth,
  getTransactionCreditCardCycleKey,
  formatShortIsoDate,
  getCleanTransactionDisplay,
  evaluateCreditCardSoftCap,
  getCreditCardGoldenRuleStatus,
  calculateCardInstallmentsSummary,
  isDebtPaymentTransfer,
  isPureInternalTransfer,
  isRealExpenseTransaction,
  getTransactionExpenseCategory,
  calculateLiquidAccountLedgerSummary,
  calculateCreditCardCycleSummary
} from '../utils/financeMath';

export interface Transaction {
  id: string;
  userId: string;
  title: string;
  amount: number;
  type: 'income' | 'expense';
  category: string;
  date: string;
  notes?: string;
  budgetId?: string;
  isLoanPayment?: boolean;
  loanPrincipalPaid?: number;
  loanInterestPaid?: number;
  paidQuotaIds?: string[];
  isTransfer?: boolean;
  transferToBudgetId?: string;
  status?: 'pending' | 'cleared';
  emailId?: string;
  emailOutcome?: 'approved' | 'declined' | 'reversed';
  emailContext?: string;
  statementCycle?: string;
}

interface DashboardPageProps {
  transactions: Transaction[];
  allTransactions?: Transaction[];
  budgets?: Budget[];
  chartMode: 'Expense' | 'Income' | 'Cashflow';
  setChartMode: (mode: 'Expense' | 'Income' | 'Cashflow') => void;
  breakdownMode?: 'Expense' | 'Income';
  setBreakdownMode?: (mode: 'Expense' | 'Income') => void;
  monthlyChartData: any[];
  breakdownData?: any[];
  totalIncome: number;
  totalExpense: number;
  currencySymbol: string;
  currencyCode?: string;
  fxRateUsdToDop?: number;
  colors?: string[];
  onOpenAddTx: (type: 'income' | 'expense', datePrefill?: string) => void;
  onOpenEditTx: (transaction: Transaction) => void;
  onDeleteTx: (id: string) => void;
  onOpenAddBudget?: () => void;
  onNavigateBudgets?: () => void;
  onNavigateTransactions?: () => void;
  onMarkCleared?: (txId: string) => void;
  onOpenLinkTransfer?: (tx: Transaction) => void;
  selectedMonth?: string;
}

function CustomChartTooltip({ active, payload, label, displaySymbol }: any) {
  if (active && payload && payload.length) {
    return (
      <div className="bg-white dark:bg-[#1E1E22] border border-black/[0.08] dark:border-white/[0.12] rounded-2xl p-3 shadow-lg text-xs space-y-1">
        <div className="font-semibold text-[#6B7280] dark:text-[#8C8E96] text-[11px] tabular-nums">{label}</div>
        {payload.map((entry: any, index: number) => (
          <div key={`item-${index}`} className="flex items-center justify-between gap-3 text-[#0E0E11] dark:text-white">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
              <span className="text-[#6B7280] dark:text-[#8C8E96] capitalize">{entry.name}:</span>
            </span>
            <span className="font-semibold font-mono-num">
              {displaySymbol}{Number(entry.value).toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
          </div>
        ))}
      </div>
    );
  }
  return null;
}

function formatCompactMetric(value: number, symbol: string): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${symbol}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${sign}${symbol}${(abs / 1_000).toFixed(1)}k`;
  return `${sign}${symbol}${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function DashboardPage({
  transactions,
  allTransactions,
  budgets = [],
  chartMode,
  setChartMode,
  monthlyChartData,
  totalIncome,
  totalExpense,
  currencySymbol,
  currencyCode = 'USD',
  fxRateUsdToDop = 60.5,
  onOpenAddTx,
  onOpenEditTx,
  onDeleteTx,
  onOpenAddBudget,
  onNavigateBudgets,
  onNavigateTransactions,
  onMarkCleared,
  onOpenLinkTransfer,
  selectedMonth
}: DashboardPageProps) {
  const fullLedgerTransactions = allTransactions || transactions;
  const activeFxRate = fxRateUsdToDop > 0 ? fxRateUsdToDop : 60.5;
  const [currencySegment, setCurrencySegment] = useState<'All' | 'DOP' | 'USD'>('All');
  const [selectedTxForDetail, setSelectedTxForDetail] = useState<Transaction | null>(null);
  const [feedStatusFilter, setFeedStatusFilter] = useState<'all' | 'pending' | 'cleared'>('all');
  const [feedSearch, setFeedSearch] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const feedSectionRef = useRef<HTMLElement | null>(null);

  const currentCalendarMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const { displaySymbol, fxMultiplier } = useMemo(() => {
    const baseIsDop = currencyCode === 'DOP' || currencySymbol === 'RD$';
    if (currencySegment === 'All') {
      return { displaySymbol: currencySymbol, fxMultiplier: 1 };
    }
    if (currencySegment === 'DOP') {
      return {
        displaySymbol: 'RD$',
        fxMultiplier: baseIsDop ? 1 : activeFxRate
      };
    }
    return {
      displaySymbol: 'US$',
      fxMultiplier: baseIsDop ? 1 / activeFxRate : 1
    };
  }, [currencySegment, currencyCode, currencySymbol, activeFxRate]);

  const formatAmt = (val: number) =>
    `${displaySymbol}${(val * fxMultiplier).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;

  // 1. Real balances & debt exposure
  const {
    netLiquidCash,
    totalCreditExposure,
    totalCreditCapacity,
    creditAccountsCount,
    pendingFlotantesSum,
    pendingCount
  } = useMemo(() => {
    let liquid = 0;
    let exposure = 0;
    let capacity = 0;
    let debtCount = 0;
    let flotantes = 0;
    let pCount = 0;

    budgets.forEach(b => {
      if (b.accountType === 'bank_account' || b.accountType === 'debit_account') {
        liquid += Number(b.accountBalance) || 0;
      } else if (b.accountType === 'credit_card' || b.accountType === 'loan') {
        exposure += Number(b.actualUsedAmount) || 0;
        if (b.accountType === 'credit_card') {
          const { monthlyLimit } = calculateCreditCardMonthlyLimit(
            Number(b.creditLimit || b.limit || 0),
            b.overdraftPercentage || 0
          );
          capacity += monthlyLimit > 0 ? monthlyLimit : Number(b.creditLimit || b.limit || 0);
        } else {
          capacity += Number(b.creditLimit || b.limit || 0);
        }
        debtCount += 1;
      }
    });

    fullLedgerTransactions.forEach(t => {
      if (t.emailOutcome === 'declined') return;
      if (t.status === 'pending') {
        flotantes += Number(t.amount) || 0;
        pCount += 1;
      }
    });

    return {
      netLiquidCash: liquid,
      totalCreditExposure: exposure,
      totalCreditCapacity: capacity,
      creditAccountsCount: debtCount,
      pendingFlotantesSum: flotantes,
      pendingCount: pCount
    };
  }, [budgets, fullLedgerTransactions]);

  const creditUtilizationPct = useMemo(() => {
    if (totalCreditCapacity <= 0) return 0;
    return Math.min(100, Math.round((totalCreditExposure / totalCreditCapacity) * 100));
  }, [totalCreditExposure, totalCreditCapacity]);

  // 2. Category breakdown (real expenses incl. card & loan payments)
  const allCategories = useMemo(() => {
    const map: Record<string, number> = {};
    transactions
      .filter(t => isRealExpenseTransaction(t, budgets))
      .forEach(t => {
        const cat = getTransactionExpenseCategory(t, budgets);
        map[cat] = (map[cat] || 0) + t.amount;
      });
    const total = Object.values(map).reduce((s, v) => s + v, 0);
    return Object.entries(map)
      .map(([name, value]) => ({
        name,
        value,
        percent: total > 0 ? (value / total) * 100 : 0
      }))
      .sort((a, b) => b.value - a.value);
  }, [transactions, budgets]);

  const displayedCategories = showAllCategories ? allCategories.slice(0, 7) : allCategories.slice(0, 3);
  const topCategoryMax = allCategories[0]?.value || 1;

  // 3. Chart timeline data converted to active currency segment
  const convertedChartData = useMemo(() => {
    return monthlyChartData.map(pt => ({
      name: pt.name || pt.date || 'Month',
      income: Number(((pt.income || 0) * fxMultiplier).toFixed(2)),
      expense: Number(((pt.expense || 0) * fxMultiplier).toFixed(2)),
      cashflow: Number(((pt.cashflow || 0) * fxMultiplier).toFixed(2))
    }));
  }, [monthlyChartData, fxMultiplier]);

  // 4. Vertical Pill Equalizer Bars for Ice Periwinkle Card (11 real periods or days)
  const equalizerBars = useMemo(() => {
    const slots = 11;
    // Prefer monthly activity bars if we have >= 3 months, else daily buckets across active month
    if (convertedChartData.length >= 3) {
      const slice = convertedChartData.slice(-slots);
      const maxVal = Math.max(
        1,
        ...slice.map(d => Math.max(d.income || 0, d.expense || 0))
      );
      const padded = Array.from({ length: slots }, (_, i) => {
        const offset = i - (slots - slice.length);
        if (offset < 0) return { label: '', value: 0, ratio: 0 };
        const d = slice[offset];
        const v = Math.max(d.income || 0, d.expense || 0);
        return {
          label: d.name,
          value: v,
          ratio: v > 0 ? Math.max(0.18, v / maxVal) : 0
        };
      });
      return padded;
    }

    // Group active transactions into 11 3-day buckets across month (Days 1-3, 4-6, ..., 28-31)
    const buckets = Array.from({ length: slots }, (_, i) => ({
      label: `Days ${i * 3 + 1}-${Math.min(31, (i + 1) * 3)}`,
      value: 0,
      ratio: 0
    }));
    transactions.forEach(t => {
      if (t.emailOutcome === 'declined' || isPureInternalTransfer(t, budgets)) return;
      const dayNum = parseInt((t.date || '').slice(8, 10), 10);
      if (!isNaN(dayNum) && dayNum >= 1 && dayNum <= 31) {
        const idx = Math.min(slots - 1, Math.floor((dayNum - 1) / 3));
        buckets[idx].value += (Number(t.amount) || 0) * fxMultiplier;
      }
    });
    const maxB = Math.max(1, ...buckets.map(b => b.value));
    return buckets.map(b => ({
      ...b,
      ratio: b.value > 0 ? Math.max(0.16, b.value / maxB) : 0
    }));
  }, [convertedChartData, transactions, budgets, fxMultiplier]);

  // 5. Dot-Matrix Stacked Column Data for Blush Lilac Card (16 columns from real spending & credit charges)
  const dotMatrixColumns = useMemo(() => {
    const colCount = 16;
    const cols = Array.from({ length: colCount }, (_, i) => ({
      index: i,
      label: `${Math.min(30, i * 2 + 1)}`,
      value: 0,
      isCurrentHalf: i >= 8
    }));
    transactions.forEach(t => {
      if (t.emailOutcome === 'declined') return;
      if (!isRealExpenseTransaction(t, budgets) && !t.isTransfer) return;
      const dayNum = parseInt((t.date || '').slice(8, 10), 10);
      if (!isNaN(dayNum) && dayNum >= 1 && dayNum <= 31) {
        const idx = Math.min(colCount - 1, Math.floor((dayNum - 1) / 2));
        cols[idx].value += Number(t.amount) || 0;
      }
    });
    const maxVal = Math.max(1, ...cols.map(c => c.value));
    return cols.map(c => {
      const dots = c.value <= 0 ? 1 : Math.min(7, Math.max(2, Math.round((c.value / maxVal) * 7)));
      return { ...c, dots };
    });
  }, [transactions, budgets]);

  // 6. Monthly Comparison (Current vs Previous month)
  const monthComparison = useMemo(() => {
    const curr = convertedChartData[convertedChartData.length - 1];
    const prev = convertedChartData[convertedChartData.length - 2];
    const currExp = curr ? curr.expense : totalExpense * fxMultiplier;
    const prevExp = prev ? prev.expense : 0;
    const pctDelta =
      prevExp > 0
        ? ((currExp - prevExp) / prevExp) * 100
        : currExp > 0
        ? 100
        : 0;
    const maxBar = Math.max(1, currExp, prevExp);
    const formatShortMonth = (ym?: string) => {
      if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || 'Prev';
      const [y, m] = ym.split('-').map(Number);
      return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short' });
    };
    return {
      currVal: currExp,
      prevVal: prevExp,
      pctDelta,
      currHeightPct: Math.max(24, Math.round((currExp / maxBar) * 100)),
      prevHeightPct: prevExp > 0 ? Math.max(24, Math.round((prevExp / maxBar) * 100)) : 28,
      currLabel: formatShortMonth(curr?.name || (selectedMonth && selectedMonth !== 'All' ? selectedMonth : currentCalendarMonth)),
      prevLabel: formatShortMonth(prev?.name || 'Prior')
    };
  }, [convertedChartData, totalExpense, fxMultiplier, selectedMonth, currentCalendarMonth]);

  // 7. Inflow / Outflow Ratio & Savings Rate
  const { incomeSharePct, expenseSharePct, savingsRatePct } = useMemo(() => {
    const totalFlow = totalIncome + totalExpense;
    const inShare = totalFlow > 0 ? Math.round((totalIncome / totalFlow) * 100) : 0;
    const outShare = totalFlow > 0 ? 100 - inShare : 0;
    const savRate =
      totalIncome > 0
        ? Math.round(((totalIncome - totalExpense) / totalIncome) * 100)
        : 0;
    return {
      incomeSharePct: inShare,
      expenseSharePct: outShare,
      savingsRatePct: savRate
    };
  }, [totalIncome, totalExpense]);

  // 8. Filter transactions for activity feed
  const filteredFeed = useMemo(() => {
    return transactions.filter(t => {
      if (feedStatusFilter === 'pending' && (t.status !== 'pending' || t.emailOutcome === 'declined')) return false;
      if (feedStatusFilter === 'cleared' && (t.status === 'pending' || t.emailOutcome === 'declined')) return false;
      if (feedSearch.trim()) {
        const query = feedSearch.toLowerCase();
        const matchTitle = (t.title || '').toLowerCase().includes(query);
        const matchCat = (t.category || '').toLowerCase().includes(query);
        const matchNotes = (t.notes || '').toLowerCase().includes(query);
        if (!matchTitle && !matchCat && !matchNotes) return false;
      }
      return true;
    });
  }, [transactions, feedStatusFilter, feedSearch]);

  const walletAccounts = useMemo(
    () =>
      budgets.filter(
        b =>
          b.accountType === 'bank_account' ||
          b.accountType === 'debit_account' ||
          b.accountType === 'credit_card' ||
          b.accountType === 'loan'
      ),
    [budgets]
  );

  const displayedWalletCards = walletAccounts.length > 0 ? walletAccounts : budgets;

  return (
    <div className="space-y-8 pb-12">
      {/* 1. EDITORIAL BENTO GRID (Obsidian + Ice Periwinkle + Blush Lilac) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        {/* LEFT COLUMN (4 cols): Tall Ice Periwinkle Card + Stacked Dark Pending Conversion Tile */}
        <div className="lg:col-span-4 flex flex-col gap-4 sm:gap-5">
          <div className="bento-periwinkle p-6 sm:p-7 flex flex-col justify-between min-h-[370px] flex-1">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#0E0E11]/75">
                  Net liquid cash
                </span>
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center p-0.5 rounded-full bg-[#0E0E11]/10 text-[10px] font-semibold">
                    {(['All', 'DOP', 'USD'] as const).map(seg => (
                      <button
                        key={seg}
                        type="button"
                        onClick={() => setCurrencySegment(seg)}
                        className={`px-2 py-0.5 rounded-full transition cursor-pointer ${
                          currencySegment === seg
                            ? 'bg-[#0E0E11] text-white'
                            : 'text-[#0E0E11]/70 hover:text-[#0E0E11]'
                        }`}
                      >
                        {seg === 'DOP' ? 'RD$' : seg === 'USD' ? 'US$' : 'All'}
                      </button>
                    ))}
                  </div>
                  <Calendar className="w-4 h-4 text-[#0E0E11]/65 shrink-0" />
                </div>
              </div>

              <div>
                <div className="text-3xl sm:text-[42px] font-semibold tracking-[-0.04em] text-[#0E0E11] leading-none font-mono-num">
                  {formatCompactMetric(netLiquidCash * fxMultiplier, displaySymbol)}
                </div>
                <div className="text-[11px] font-medium text-[#0E0E11]/70 mt-2 tabular-nums">
                  Full balance {formatAmt(netLiquidCash)} · Net flow {totalIncome - totalExpense >= 0 ? '+' : ''}{formatAmt(totalIncome - totalExpense)}
                </div>
              </div>
            </div>

            {/* Vertical Rounded-Pill Equalizer Visualization */}
            <div className="pt-8">
              <div className="flex items-end justify-between gap-1.5 h-36 px-1">
                {equalizerBars.map((bar, idx) => {
                  const hasValue = bar.ratio > 0;
                  const heightPx = hasValue ? Math.max(20, Math.round(bar.ratio * 136)) : 14;
                  return (
                    <div
                      key={idx}
                      className="flex-1 flex flex-col items-center justify-end h-full group relative"
                      title={bar.label ? `${bar.label}: ${displaySymbol}${bar.value.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : undefined}
                    >
                      <div
                        className={`w-full max-w-[16px] rounded-full transition-all duration-300 ${
                          hasValue ? 'bg-[#0E0E11] group-hover:opacity-80' : 'bg-[#0E0E11]/20'
                        }`}
                        style={{ height: `${heightPx}px` }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[10px] text-[#0E0E11]/55 font-medium pt-2.5 tabular-nums">
                <span>{equalizerBars.find(b => b.label)?.label || 'Start'}</span>
                <span>Activity cadence</span>
                <span>{equalizerBars[equalizerBars.length - 1]?.label || 'Latest'}</span>
              </div>
            </div>
          </div>

          {/* Bottom Stacked Dark Tile (Pending Flotantes) */}
          <button
            type="button"
            onClick={() => {
              setFeedStatusFilter(prev => (prev === 'pending' ? 'all' : 'pending'));
              feedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="bento-card p-5 flex items-center justify-between text-left hover:border-black/20 dark:hover:border-white/20 transition cursor-pointer group"
          >
            <div>
              <span className="text-xs text-[#6B7280] dark:text-[#8C8E96] block">
                Pending flotantes ({pendingCount})
              </span>
              <div className="text-2xl font-semibold text-[#0E0E11] dark:text-white mt-1 font-mono-num">
                {formatAmt(pendingFlotantesSum)}
              </div>
            </div>
            <ArrowUpRight className="w-5 h-5 text-[#6B7280] dark:text-[#8C8E96] group-hover:text-[#0E0E11] dark:group-hover:text-white transition" />
          </button>
        </div>

        {/* MIDDLE COLUMN (4 cols): Ranked Spending Categories + Monthly Pace Comparison */}
        <div className="lg:col-span-4 flex flex-col gap-4 sm:gap-5">
          {/* Top Spending Categories with Crisp Bottom Hairline Rules */}
          <div className="bento-card p-6 flex flex-col justify-between flex-1 min-h-[245px]">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#6B7280] dark:text-[#8C8E96]">
                  Top spending categories
                </span>
                <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
                  {formatCompactMetric(totalExpense * fxMultiplier, displaySymbol)}
                </span>
              </div>

              {displayedCategories.length > 0 ? (
                <div className="space-y-3.5">
                  {displayedCategories.map(cat => {
                    const widthPct = Math.max(8, Math.round((cat.value / topCategoryMax) * 100));
                    return (
                      <div key={cat.name} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <span className="text-[#0E0E11] dark:text-[#F4F4F6] font-medium truncate">
                            {cat.name}
                          </span>
                          <span className="font-semibold text-[#0E0E11] dark:text-white font-mono-num shrink-0">
                            {formatCompactMetric(cat.value * fxMultiplier, displaySymbol)}
                          </span>
                        </div>
                        <div className="h-[2px] w-full bg-black/[0.08] dark:bg-white/[0.1] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0E0E11] dark:bg-white/85 rounded-full transition-all duration-500"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-6 text-xs text-[#6B7280] dark:text-[#8C8E96]">
                  No expenses recorded for this period.
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-5 mt-2">
              <span className="text-xs text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
                {allCategories.length > 3
                  ? showAllCategories
                    ? `Showing top ${displayedCategories.length}`
                    : `+${allCategories.length - 3} more`
                  : `${allCategories.length} categories`}
              </span>
              {allCategories.length > 3 ? (
                <button
                  type="button"
                  onClick={() => setShowAllCategories(v => !v)}
                  className="px-4 py-1.5 rounded-full text-xs font-medium border border-black/[0.16] dark:border-white/[0.2] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  {showAllCategories ? 'Show fewer' : 'View all categories'}
                </button>
              ) : onNavigateTransactions ? (
                <button
                  type="button"
                  onClick={onNavigateTransactions}
                  className="px-4 py-1.5 rounded-full text-xs font-medium border border-black/[0.16] dark:border-white/[0.2] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  View ledger
                </button>
              ) : null}
            </div>
          </div>

          {/* Monthly Pace Comparison (Hatched Prev vs Solid Periwinkle Current) */}
          <div className="bento-card p-6 flex flex-col justify-between min-h-[215px]">
            <div>
              <span className="text-xs font-medium text-[#6B7280] dark:text-[#8C8E96] block">
                Spending vs prior month
              </span>
              <div className="flex items-baseline gap-2 mt-1.5">
                <span className="text-3xl sm:text-4xl font-semibold tracking-[-0.04em] text-[#0E0E11] dark:text-white font-mono-num">
                  {monthComparison.pctDelta >= 0 ? '+' : ''}
                  {monthComparison.pctDelta.toFixed(1)}%
                </span>
                <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
                  {formatCompactMetric(monthComparison.currVal, displaySymbol)} this cycle
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-4 items-end">
              <div className="space-y-1.5 flex flex-col items-center">
                <div className="w-full h-16 flex items-end">
                  <div
                    className="w-full rounded-xl bento-hatch transition-all duration-500"
                    style={{ height: `${monthComparison.prevHeightPct}%` }}
                    title={`${monthComparison.prevLabel}: ${displaySymbol}${monthComparison.prevVal.toLocaleString('en-US', { minimumFractionDigits: 2 })}`}
                  />
                </div>
                <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] font-medium">
                  {monthComparison.prevLabel}
                </span>
              </div>

              <div className="space-y-1.5 flex flex-col items-center">
                <div className="w-full h-16 flex items-end">
                  <div
                    className="w-full rounded-xl bg-[#B9CEE8] transition-all duration-500"
                    style={{ height: `${monthComparison.currHeightPct}%` }}
                    title={`${monthComparison.currLabel}: ${displaySymbol}${monthComparison.currVal.toLocaleString('en-US', { minimumFractionDigits: 2 })}`}
                  />
                </div>
                <span className="text-[11px] text-[#0E0E11] dark:text-white font-semibold">
                  {monthComparison.currLabel}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (4 cols): Blush Lilac Dot-Matrix Card + 2 Micro Stat Cards */}
        <div className="lg:col-span-4 flex flex-col gap-4 sm:gap-5">
          {/* Blush Lilac Focal Card (#ECC7EC) */}
          <div className="bento-blush p-6 sm:p-7 flex flex-col justify-between min-h-[300px] flex-1">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-medium text-[#0E0E11]/75">
                  Credit utilization
                </span>
                <div className="flex items-center gap-3 text-[10px] font-medium text-[#0E0E11]/75">
                  <span className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0E0E11]/30" /> First half
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0E0E11]" /> Recent
                  </span>
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <span className="text-4xl sm:text-[44px] font-semibold tracking-[-0.04em] text-[#0E0E11] leading-none font-mono-num">
                  {creditUtilizationPct}%
                </span>
                <span className="text-xs font-semibold text-[#0E0E11]/80 font-mono-num">
                  {formatAmt(totalCreditExposure)} used
                </span>
              </div>
              <span className="text-[11px] text-[#0E0E11]/65 block">
                {creditAccountsCount > 0
                  ? `${creditAccountsCount} credit/loan line(s) · Cap ${formatCompactMetric(totalCreditCapacity * fxMultiplier, displaySymbol)}`
                  : 'No credit cards or loans linked'}
              </span>
            </div>

            {/* Dot-Matrix Stacked Circle Column Chart */}
            <div className="pt-6">
              <div className="grid grid-cols-16 gap-1 items-end h-28">
                {dotMatrixColumns.map(col => (
                  <div
                    key={col.index}
                    className="flex flex-col-reverse items-center gap-[3px]"
                    title={`Day ~${col.label}: ${displaySymbol}${(col.value * fxMultiplier).toLocaleString('en-US', { minimumFractionDigits: 2 })}`}
                  >
                    {Array.from({ length: col.dots }, (_, dIdx) => (
                      <span
                        key={dIdx}
                        className={`w-2.5 h-2.5 rounded-full transition-all ${
                          col.isCurrentHalf && col.value > 0
                            ? 'bg-[#0E0E11]'
                            : col.value > 0
                            ? 'bg-[#0E0E11]/45'
                            : 'bg-[#0E0E11]/18'
                        }`}
                      />
                    ))}
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-[10px] font-medium text-[#0E0E11]/65 pt-3 tabular-nums">
                <span>Day 1</span>
                <span>Day 10</span>
                <span>Day 20</span>
                <span>Day 30</span>
              </div>
            </div>
          </div>

          {/* Two Bottom Micro-Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Savings Rate + Vertical Tick Spectrum */}
            <div className="bento-card p-5 flex flex-col justify-between space-y-4">
              <div>
                <span className="text-xs text-[#6B7280] dark:text-[#8C8E96] block">
                  Monthly retention rate
                </span>
                <span className="text-2xl font-semibold text-[#0E0E11] dark:text-white font-mono-num block mt-1">
                  {savingsRatePct >= 0 ? `+${savingsRatePct}%` : `${savingsRatePct}%`}
                </span>
              </div>

              <div className="flex items-end justify-between gap-[3px] h-5 pt-1">
                {Array.from({ length: 22 }, (_, i) => {
                  const pctMark = ((i + 1) / 22) * 100;
                  const active = pctMark <= Math.max(8, Math.abs(savingsRatePct));
                  const h = 5 + Math.round((i / 21) * 11);
                  return (
                    <span
                      key={i}
                      className={`w-[2px] rounded-full transition-all ${
                        active
                          ? 'bg-[#0E0E11] dark:bg-[#B9CEE8]'
                          : 'bg-black/15 dark:bg-white/15'
                      }`}
                      style={{ height: `${h}px` }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Income vs Expense Ratio Split */}
            <div className="bento-card p-5 flex flex-col justify-between space-y-4">
              <span className="text-xs text-[#6B7280] dark:text-[#8C8E96] block">
                Cashflow composition
              </span>
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-2xl font-semibold text-[#0E0E11] dark:text-white font-mono-num">
                    {incomeSharePct}%
                  </span>
                  <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] ml-1">in</span>
                </div>
                <div>
                  <span className="text-2xl font-semibold text-[#0E0E11] dark:text-white font-mono-num">
                    {expenseSharePct}%
                  </span>
                  <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] ml-1">out</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. CONNECTED ACCOUNTS & WALLET SHELF */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
              Wallet &amp; Accounts
            </span>
            <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white">
              Connected Cards, Banks &amp; Budgets
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {onNavigateBudgets && (
              <button
                type="button"
                onClick={onNavigateBudgets}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition cursor-pointer"
              >
                Manage All
              </button>
            )}
            {onOpenAddBudget && (
              <button
                type="button"
                onClick={onOpenAddBudget}
                className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] hover:opacity-90 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Account
              </button>
            )}
          </div>
        </div>

        {displayedWalletCards.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayedWalletCards.map((b, idx) => {
              const isCredit = b.accountType === 'credit_card';
              const isLoan = b.accountType === 'loan';
              const isBank = b.accountType === 'bank_account';
              const isDebit = b.accountType === 'debit_account';
              const isStandard = !isCredit && !isLoan && !isBank && !isDebit;

              const baseLimit = Number(b.creditLimit || b.limit || 0);
              const ccCalc = isCredit
                ? calculateCreditCardMonthlyLimit(baseLimit, b.overdraftPercentage || 0)
                : null;
              const limit = isCredit
                ? ccCalc && ccCalc.monthlyLimit > 0
                  ? ccCalc.monthlyLimit
                  : baseLimit
                : baseLimit;
              const used = Number(b.actualUsedAmount) || 0;
              const standardSpent = isStandard
                ? transactions
                    .filter(
                      t =>
                        t.emailOutcome !== 'declined' &&
                        t.type === 'expense' &&
                        !t.isTransfer &&
                        !t.isLoanPayment &&
                        (t.budgetId === b.id ||
                          (t.category || '').toLowerCase() === (b.name || b.category || '').toLowerCase())
                    )
                    .reduce((s, t) => s + t.amount, 0)
                : 0;

              const isLiquid = isBank || isDebit;
              const accountCatLower = (b.name || b.category || '').trim().toLowerCase();
              const liquidInflows = isLiquid
                ? transactions
                    .filter(t => {
                      if (t.emailOutcome === 'declined') return false;
                      if (t.isTransfer) return t.transferToBudgetId === b.id;
                      return (
                        t.type === 'income' &&
                        (t.budgetId === b.id || (!t.budgetId && (t.category || '').trim().toLowerCase() === accountCatLower))
                      );
                    })
                    .reduce((s, t) => s + (Number(t.amount) || 0), 0)
                : 0;
              const liquidOutflows = isLiquid
                ? transactions
                    .filter(t => {
                      if (t.emailOutcome === 'declined') return false;
                      if (t.isTransfer) return t.budgetId === b.id;
                      return (
                        t.type === 'expense' &&
                        (t.budgetId === b.id || (!t.budgetId && (t.category || '').trim().toLowerCase() === accountCatLower))
                      );
                    })
                    .reduce((s, t) => s + (Number(t.amount) || 0), 0)
                : 0;

              const liquidSummary = isLiquid
                ? calculateLiquidAccountLedgerSummary(b, fullLedgerTransactions)
                : null;
              const liquidPendingHold =
                (liquidSummary?.pendingOutflows || 0) - (liquidSummary?.pendingInflows || 0);

              const liquidClearedBalance = isLiquid
                ? Number(((Number(b.accountBalance) || 0) + liquidPendingHold).toFixed(2))
                : 0;

              const cutoffDay = isCredit ? parseDayOfMonth(b.cutoffDate) : null;
              const dueDay = isCredit ? parseDayOfMonth(b.dueDate) : null;
              const cycleKey =
                isCredit && cutoffDay
                  ? selectedMonth &&
                    selectedMonth !== 'All' &&
                    selectedMonth !== currentCalendarMonth &&
                    /^\d{4}-\d{2}$/.test(selectedMonth)
                    ? selectedMonth
                    : getActiveCreditCardCycleKey(cutoffDay)
                  : '';
              const cycleInfo =
                isCredit && cutoffDay && cycleKey
                  ? getCreditCardCycleForMonth(cutoffDay, dueDay, cycleKey)
                  : null;
              const ccSummary = isCredit
                ? calculateCreditCardCycleSummary(b, cycleInfo, fullLedgerTransactions)
                : null;
              const cardCycleCharges = ccSummary?.cycleChargesTotal ?? 0;
              const cardPriorUnpaid = ccSummary?.priorUnpaidRemaining ?? 0;
              const cardWindowPayments = ccSummary?.paymentsMadeInWindowTotal ?? 0;
              const cardAllTimeNet = ccSummary?.allTimeLedgerNetDebt ?? 0;
              const cardAllTimeChargesCount = ccSummary?.allTimeChargesCount ?? 0;
              const cardUntrackedPrior = ccSummary?.untrackedPriorDebt ?? 0;
              const cardUnregisteredShortfall = ccSummary?.unregisteredFirstCycleShortfall ?? 0;

              const installmentSummary = isCredit
                ? calculateCardInstallmentsSummary(b.installments)
                : { activeCount: 0, monthlyQuotaTotal: 0, remainingCommittedTotal: 0 };
              const softCapEval = isCredit
                ? evaluateCreditCardSoftCap(cardCycleCharges, b.softCap)
                : { hasSoftCap: false, softCap: 0, cycleSpent: 0, pct: 0, level: 'none' as const, remainingToCap: 0, label: '' };
              const goldenRule =
                isCredit && cutoffDay ? getCreditCardGoldenRuleStatus(cutoffDay, dueDay) : null;
              const remainingCardLimit = isCredit
                ? Math.max(0, limit - used - installmentSummary.remainingCommittedTotal)
                : 0;

              const utilization =
                isCredit && limit > 0
                  ? Math.min(100, Math.round(((used + installmentSummary.remainingCommittedTotal) / limit) * 100))
                  : isStandard && limit > 0
                  ? Math.min(100, Math.round((standardSpent / limit) * 100))
                  : 0;

              const borderAlertClass =
                isCredit && softCapEval.level === 'critical'
                  ? 'border-rose-500/45'
                  : isCredit && softCapEval.level === 'warning'
                  ? 'border-amber-500/45'
                  : '';

              return (
                <div
                  key={b.id || idx}
                  onClick={() => onNavigateBudgets && onNavigateBudgets()}
                  className={`bento-card p-6 flex flex-col justify-between space-y-4 hover:border-black/20 dark:hover:border-white/20 transition cursor-pointer ${borderAlertClass}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
                        {isCredit
                          ? 'Credit Card'
                          : isLoan
                          ? 'Loan Facility'
                          : isBank
                          ? 'Bank Account'
                          : isDebit
                          ? 'Debit Account'
                          : 'Budget Envelope'}
                      </span>
                      <h4 className="text-base font-semibold text-[#0E0E11] dark:text-white tracking-tight mt-0.5 truncate">
                        {b.name || b.category}
                      </h4>
                    </div>
                    <div className="w-9 h-9 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08] flex items-center justify-center shrink-0">
                      {isCredit ? (
                        <CreditCard
                          className={`w-4 h-4 ${
                            softCapEval.level === 'critical'
                              ? 'text-rose-500'
                              : softCapEval.level === 'warning'
                              ? 'text-amber-500'
                              : 'text-[#0E0E11] dark:text-[#ECC7EC]'
                          }`}
                        />
                      ) : isLoan ? (
                        <Building2 className="w-4 h-4 text-[#0E0E11] dark:text-[#ECC7EC]" />
                      ) : (
                        <Wallet className="w-4 h-4 text-[#0E0E11] dark:text-[#B9CEE8]" />
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block">
                      {isCredit || isLoan
                        ? 'Current Balance Used'
                        : isStandard
                        ? 'Monthly Spent'
                        : 'Available Balance'}
                    </span>
                    <div className="text-2xl font-semibold text-[#0E0E11] dark:text-white font-mono-num tracking-tight">
                      {formatAmt(isCredit || isLoan ? used : isStandard ? standardSpent : Number(b.accountBalance) || 0)}
                    </div>

                    {isLiquid && (
                      <div className="space-y-1 pt-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">+{formatAmt(liquidInflows)}</span>
                          <span className="text-rose-600 dark:text-rose-400">-{formatAmt(liquidOutflows)}</span>
                          <span className="font-semibold text-[#0E0E11] dark:text-white">
                            Net {liquidInflows - liquidOutflows >= 0 ? '+' : '-'}{formatAmt(Math.abs(liquidInflows - liquidOutflows))}
                          </span>
                        </div>
                        {Math.abs(liquidPendingHold) > 0.01 && (
                          <div className="text-[10px] text-amber-600 dark:text-amber-400 tabular-nums">
                            Flotante en tránsito: {liquidPendingHold > 0 ? `-${formatAmt(liquidPendingHold)}` : `+${formatAmt(Math.abs(liquidPendingHold))}`} · Contable: {formatAmt(liquidClearedBalance)}
                          </div>
                        )}
                      </div>
                    )}

                    {isCredit && cycleInfo && (
                      <div className="space-y-0.5 pt-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
                          <span>
                            Ciclo {cycleInfo.periodLabel}:{' '}
                            <strong className="text-[#0E0E11] dark:text-white">{formatAmt(cardCycleCharges)}</strong>
                          </span>
                          <span className="text-[10px]">
                            Corte {formatShortIsoDate(cycleInfo.cutoffDate)}
                            {cycleInfo.dueDate ? ` · Pago ${formatShortIsoDate(cycleInfo.dueDate)}` : ''}
                          </span>
                        </div>
                        {(cardPriorUnpaid > 0 || cardWindowPayments > 0) && (
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] tabular-nums">
                            <span className={cardPriorUnpaid > 0 ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-emerald-600 dark:text-emerald-400'}>
                              {cardPriorUnpaid > 0 ? `Ant. sin pagar: ${formatAmt(cardPriorUnpaid)}` : 'Ciclo ant. saldado'}
                            </span>
                            {cardWindowPayments > 0 && (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                Pagos (→ ant.): {formatAmt(cardWindowPayments)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {isCredit && softCapEval.hasSoftCap && (
                      <div className="flex items-center justify-between gap-2 text-[10px] font-medium tabular-nums pt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            softCapEval.level === 'critical'
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : softCapEval.level === 'warning'
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {softCapEval.level !== 'safe' && <AlertTriangle className="w-3 h-3" />}
                          {softCapEval.label}
                        </span>
                        <span className="text-[#6B7280] dark:text-[#8C8E96]">Tope: {formatAmt(softCapEval.softCap)}</span>
                      </div>
                    )}

                    {isCredit && goldenRule && (
                      <div className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] leading-snug pt-0.5">
                        {goldenRule.headline}
                      </div>
                    )}

                    {isCredit && installmentSummary.activeCount > 0 && (
                      <div className="text-[10px] text-[#6B7280] dark:text-[#ECC7EC] tabular-nums flex items-center justify-between gap-2">
                        <span>
                          Diferidos ({installmentSummary.activeCount}): {formatAmt(installmentSummary.monthlyQuotaTotal)}/mes
                        </span>
                        <span>Comprometido: {formatAmt(installmentSummary.remainingCommittedTotal)}</span>
                      </div>
                    )}

                    {isCredit && cardUnregisteredShortfall > 0 && (ccSummary?.openingDebt || 0) <= 0.01 ? (
                      <span className="text-[10px] text-amber-600 dark:text-amber-400 block">
                        Ciclo inicial sin cargos (+{formatAmt(cardUnregisteredShortfall)}) · ajustar en Accounts
                      </span>
                    ) : isCredit && cardUntrackedPrior > 0 ? (
                      <span className="text-[10px] text-amber-600 dark:text-amber-400 block">
                        Inicial sin fijar ({formatAmt(cardUntrackedPrior)}) · fijar en Accounts
                      </span>
                    ) : isCredit && used > 0 && cardCycleCharges === 0 ? (
                      <span className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] block">
                        {cardAllTimeChargesCount > 0 && cardAllTimeNet > 0
                          ? 'Balance carried from prior cycles'
                          : 'Opening balance · sync in Accounts'}
                      </span>
                    ) : null}

                    {(isCredit || isStandard) && limit > 0 && (
                      <div className="flex items-center justify-between text-[11px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums pt-0.5">
                        <span>
                          {isCredit ? `Disp: ${formatAmt(remainingCardLimit)}` : `Limit: ${formatAmt(limit)}`}
                        </span>
                        <span
                          className={
                            utilization > 80
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'text-[#0E0E11] dark:text-white font-medium'
                          }
                        >
                          {utilization}% used
                        </span>
                      </div>
                    )}
                  </div>

                  {(isCredit || isStandard) && limit > 0 && (
                    <div className="h-[3px] w-full bg-black/[0.08] dark:bg-white/[0.1] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${utilization}%`,
                          backgroundColor:
                            softCapEval.level === 'critical' || utilization > 80
                              ? '#F43F5E'
                              : softCapEval.level === 'warning'
                              ? '#F59E0B'
                              : isCredit
                              ? '#ECC7EC'
                              : '#B9CEE8'
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bento-card p-10 text-center space-y-3">
            <Wallet className="w-8 h-8 text-[#6B7280] dark:text-[#8C8E96] mx-auto opacity-60" />
            <h4 className="text-sm font-semibold text-[#0E0E11] dark:text-white">No Accounts or Budgets Yet</h4>
            <p className="text-xs text-[#6B7280] dark:text-[#8C8E96] max-w-md mx-auto">
              Add your bank accounts, credit cards, loans, or monthly category budgets to view live balances and utilization here.
            </p>
            {onOpenAddBudget && (
              <button
                type="button"
                onClick={onOpenAddBudget}
                className="px-4 py-2 rounded-full text-xs font-semibold bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] transition cursor-pointer"
              >
                Create First Account / Budget
              </button>
            )}
          </div>
        )}
      </section>

      {/* 3. FINANCIAL FLOW DYNAMICS */}
      <section className="bento-card p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
              Timeline Analytics
            </span>
            <h4 className="text-lg font-semibold text-[#0E0E11] dark:text-white tracking-tight">
              Financial Flow Dynamics
            </h4>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex p-1 bg-black/[0.04] dark:bg-white/[0.06] rounded-full border border-black/[0.06] dark:border-white/[0.08]">
              {(['Cashflow', 'Expense', 'Income'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setChartMode(mode)}
                  className={`px-3 py-1 text-xs font-medium rounded-full transition cursor-pointer ${
                    chartMode === mode
                      ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] font-semibold'
                      : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onOpenAddTx('expense')}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.18] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Record
            </button>
          </div>
        </div>

        <div className="h-64 w-full pt-2">
          {convertedChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={convertedChartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="periwinkleFlowGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#B9CEE8" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#B9CEE8" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="blushFlowGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ECC7EC" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#ECC7EC" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="name" stroke="#8C8E96" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#8C8E96" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip content={<CustomChartTooltip displaySymbol={displaySymbol} />} />
                {chartMode === 'Cashflow' ? (
                  <>
                    <Area
                      type="monotone"
                      dataKey="income"
                      name="Income"
                      stroke="#B9CEE8"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#periwinkleFlowGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="expense"
                      name="Expense"
                      stroke="#ECC7EC"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#blushFlowGrad)"
                    />
                  </>
                ) : chartMode === 'Expense' ? (
                  <Area
                    type="monotone"
                    dataKey="expense"
                    name="Expense"
                    stroke="#ECC7EC"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#blushFlowGrad)"
                  />
                ) : (
                  <Area
                    type="monotone"
                    dataKey="income"
                    name="Income"
                    stroke="#B9CEE8"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#periwinkleFlowGrad)"
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-[#6B7280] dark:text-[#8C8E96]">
              Record transactions to visualize your monthly cashflow dynamics.
            </div>
          )}
        </div>
      </section>

      {/* 4. GROUPED ACTIVITY FEED */}
      <section ref={feedSectionRef} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
              Recent Activity &amp; Reconciliation
            </span>
            <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white">
              Activity Feed
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Search merchant, category..."
              value={feedSearch}
              onChange={e => setFeedSearch(e.target.value)}
              className="bg-white dark:bg-[#17171A] border border-black/[0.08] dark:border-white/[0.1] rounded-full px-3.5 py-1.5 text-xs text-[#0E0E11] dark:text-white placeholder:text-[#6B7280] dark:placeholder:text-[#8C8E96] focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8] w-48"
            />

            <div className="flex p-0.5 bg-black/[0.04] dark:bg-[#17171A] rounded-full border border-black/[0.06] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setFeedStatusFilter('all')}
                className={`py-1 px-3 rounded-full text-xs font-medium transition cursor-pointer ${
                  feedStatusFilter === 'all'
                    ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] font-semibold'
                    : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setFeedStatusFilter('pending')}
                className={`py-1 px-3 rounded-full text-xs font-medium transition cursor-pointer ${
                  feedStatusFilter === 'pending'
                    ? 'bg-[#ECC7EC] text-[#0E0E11] font-semibold'
                    : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                }`}
              >
                Flotantes
              </button>
              <button
                type="button"
                onClick={() => setFeedStatusFilter('cleared')}
                className={`py-1 px-3 rounded-full text-xs font-medium transition cursor-pointer ${
                  feedStatusFilter === 'cleared'
                    ? 'bg-[#B9CEE8] text-[#0E0E11] font-semibold'
                    : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                }`}
              >
                Cleared
              </button>
            </div>
          </div>
        </div>

        <div className="bento-card overflow-hidden">
          {filteredFeed.length > 0 ? (
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
              {filteredFeed.slice(0, 30).map(t => {
                const isPending = t.status === 'pending';
                const isIncome = t.type === 'income';
                const matchedBudget = budgets.find(b => b.id === t.budgetId);
                const transferToBudget = t.transferToBudgetId
                  ? budgets.find(b => b.id === t.transferToBudgetId)
                  : undefined;
                const { displayTitle } = getCleanTransactionDisplay(t, matchedBudget, transferToBudget);
                const isDebtPay = isDebtPaymentTransfer(t, budgets);
                const isPureTransfer = isPureInternalTransfer(t, budgets);
                const displayCategory = isDebtPay
                  ? getTransactionExpenseCategory(t, budgets)
                  : t.category;

                return (
                  <div
                    key={t.id}
                    onClick={() => setSelectedTxForDetail(t)}
                    className="p-4 hover:bg-black/[0.025] dark:hover:bg-white/[0.03] transition flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08] flex items-center justify-center shrink-0">
                        {isIncome ? (
                          <ArrowUpRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        ) : isPureTransfer ? (
                          <ArrowRightLeft className="w-4 h-4 text-[#0E0E11] dark:text-[#B9CEE8]" />
                        ) : (
                          <ArrowDownRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h5 className="text-sm font-medium text-[#0E0E11] dark:text-white truncate">
                            {displayTitle}
                          </h5>
                          {isPending && (
                            <span className="text-[10px] font-semibold text-amber-600 dark:text-[#ECC7EC]">
                              · Flotante
                            </span>
                          )}
                          {isDebtPay && (
                            <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                              · {transferToBudget?.accountType === 'loan' || matchedBudget?.accountType === 'loan' ? 'Pago Préstamo' : 'Pago Tarjeta'}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#6B7280] dark:text-[#8C8E96] flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className="tabular-nums">{t.date}</span>
                          <span>·</span>
                          <span>{displayCategory}</span>
                          {t.isTransfer && matchedBudget && transferToBudget ? (
                            <>
                              <span>·</span>
                              <span className="text-[#0E0E11] dark:text-[#B9CEE8] truncate max-w-[220px] font-medium">
                                {matchedBudget.name || matchedBudget.category} → {transferToBudget.name || transferToBudget.category}
                              </span>
                            </>
                          ) : matchedBudget ? (
                            <>
                              <span>·</span>
                              <span className="truncate max-w-[140px]">
                                {matchedBudget.name || matchedBudget.category}
                              </span>
                            </>
                          ) : null}
                        </div>
                        {t.emailContext && (
                          <p className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] mt-0.5 truncate max-w-md">
                            {t.emailContext}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div
                          className={`text-sm font-semibold font-mono-num tracking-tight ${
                            isIncome
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : isPureTransfer
                              ? 'text-[#0E0E11] dark:text-[#B9CEE8]'
                              : 'text-[#0E0E11] dark:text-white'
                          }`}
                        >
                          {isPureTransfer ? '' : isIncome ? '+' : '-'} {formatAmt(t.amount)}
                        </div>
                        <div className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums flex items-center justify-end gap-1">
                          {isPending ? (
                            'Pending'
                          ) : (
                            <>
                              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" /> Cleared
                            </>
                          )}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#6B7280] dark:text-[#8C8E96]" />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-12 text-center space-y-2">
              <CreditCard className="w-8 h-8 text-[#6B7280] dark:text-[#8C8E96] mx-auto opacity-40" />
              <h5 className="text-sm font-semibold text-[#0E0E11] dark:text-white">No transactions found</h5>
              <p className="text-xs text-[#6B7280] dark:text-[#8C8E96]">
                Add a transaction, import a statement, or select another month filter to view activity.
              </p>
            </div>
          )}
        </div>
      </section>

      <TransactionDetailDrawer
        tx={selectedTxForDetail}
        onClose={() => setSelectedTxForDetail(null)}
        onEdit={onOpenEditTx}
        onDelete={onDeleteTx}
        budgets={budgets}
        currencySymbol={displaySymbol}
        fxRateUsdToDop={activeFxRate}
        onMarkCleared={onMarkCleared}
        onLinkTransfer={onOpenLinkTransfer}
      />
    </div>
  );
}
