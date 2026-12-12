import React, { useState, useMemo, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Pencil,
  Upload,
  CreditCard,
  Landmark,
  CheckCircle2,
  Building2,
  Wallet,
  ArrowRightLeft,
  Filter,
  BookmarkCheck,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Link2,
  CheckSquare,
  Square,
  X,
  GitCompareArrows
} from 'lucide-react';
import { Budget } from './BudgetsPage';
import {
  parseDayOfMonth,
  getCreditCardCycleForMonth,
  getCreditCardTransactionDisplayCycleKey,
  isCreditCardPaymentTx,
  shiftMonthKey,
  formatShortIsoDate,
  getCleanTransactionDisplay,
  isDebtPaymentTransfer,
  isPureInternalTransfer,
  isRealExpenseTransaction,
  getTransactionExpenseCategory,
  findSimilarTransferPairs,
  TransferMatchCandidate
} from '../utils/financeMath';

interface TransactionsPageProps {
  transactions: any[];
  allTransactionsCount?: number;
  budgets?: Budget[];
  currencySymbol?: string;
  selectedMonth?: string;
  onSelectMonth?: (month: string) => void;
  onOpenAddTx: (type: 'income' | 'expense') => void;
  onOpenUploadStatement: () => void;
  onOpenTransfer?: () => void;
  onOpenEditTx: (transaction: any) => void;
  onDeleteTx: (id: string) => void;
  onOpenLinkTransfer?: (primaryTx: any, partnerTx?: any) => void;
  onOpenAutoLinkTransfers?: () => void;
}

function AccountTypeIcon({ accountType }: { accountType?: Budget['accountType'] }) {
  if (accountType === 'credit_card') return <CreditCard className="w-3 h-3 text-[#ECC7EC]" />;
  if (accountType === 'loan') return <Landmark className="w-3 h-3 text-[#ECC7EC]" />;
  if (accountType === 'bank_account') return <Building2 className="w-3 h-3 text-[#B9CEE8]" />;
  if (accountType === 'debit_account') return <Wallet className="w-3 h-3 text-[#B9CEE8]" />;
  return null;
}

export default function TransactionsPage({
  transactions,
  budgets = [],
  currencySymbol = '$',
  selectedMonth,
  onSelectMonth,
  onOpenAddTx,
  onOpenUploadStatement,
  onOpenTransfer,
  onOpenEditTx,
  onDeleteTx,
  onOpenLinkTransfer,
  onOpenAutoLinkTransfers
}: TransactionsPageProps) {
  const currentActualMonth = new Date().toISOString().slice(0, 7);
  const [filterMonth, setFilterMonth] = useState<string>(() => selectedMonth || localStorage.getItem('saved_tx_filter_month') || currentActualMonth);
  const [filterBudgetId, setFilterBudgetId] = useState<string>(() => localStorage.getItem('saved_tx_filter_budget') || 'All');
  const [useCycleFilter, setUseCycleFilter] = useState<boolean>(true);
  const [filterCategory, setFilterCategory] = useState<string>(() => localStorage.getItem('saved_tx_filter_cat') || 'All');
  const [filterType, setFilterType] = useState<string>(() => localStorage.getItem('saved_tx_filter_type') || 'All');
  const [filterStatus, setFilterStatus] = useState<string>(() => localStorage.getItem('saved_tx_filter_status') || 'All');
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [selectedIdsForLink, setSelectedIdsForLink] = useState<string[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedMonth && selectedMonth !== filterMonth) {
      setFilterMonth(selectedMonth);
    }
  }, [selectedMonth]);

  useEffect(() => {
    setSelectedIdsForLink(prev => prev.filter(id => transactions.some(t => t.id === id)));
  }, [transactions]);

  const handleMonthChange = (nextMonth: string) => {
    setFilterMonth(nextMonth);
    if (onSelectMonth) {
      onSelectMonth(nextMonth);
    }
  };

  const budgetById = useMemo(() => {
    const map: Record<string, Budget> = {};
    budgets.forEach(b => {
      map[b.id] = b;
    });
    return map;
  }, [budgets]);

  const selectedFilterBudget = useMemo(
    () => (filterBudgetId !== 'All' ? budgetById[filterBudgetId] : undefined),
    [filterBudgetId, budgetById]
  );

  const selectedCardCutoffDay = useMemo(
    () => (selectedFilterBudget?.accountType === 'credit_card' ? parseDayOfMonth(selectedFilterBudget.cutoffDate) : null),
    [selectedFilterBudget]
  );

  const selectedCardDueDay = useMemo(
    () => (selectedFilterBudget?.accountType === 'credit_card' ? parseDayOfMonth(selectedFilterBudget.dueDate) : null),
    [selectedFilterBudget]
  );

  const activeCycleInfo = useMemo(() => {
    if (!selectedCardCutoffDay || !useCycleFilter || filterMonth === 'All') return null;
    return getCreditCardCycleForMonth(selectedCardCutoffDay, selectedCardDueDay, filterMonth);
  }, [selectedCardCutoffDay, selectedCardDueDay, useCycleFilter, filterMonth]);

  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach(t => {
      if (t.category) set.add(t.category);
    });
    return Array.from(set).sort();
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter(t => {
      if (filterBudgetId !== 'All') {
        if (t.budgetId !== filterBudgetId && t.transferToBudgetId !== filterBudgetId) return false;
      }
      if (filterMonth !== 'All') {
        if (selectedFilterBudget && selectedCardCutoffDay && useCycleFilter) {
          const txCycle = getCreditCardTransactionDisplayCycleKey(
            t,
            selectedFilterBudget,
            selectedCardCutoffDay
          );
          if (txCycle !== filterMonth) return false;
        } else if (t.date && !t.date.startsWith(filterMonth)) {
          return false;
        }
      }
      if (filterCategory !== 'All' && t.category !== filterCategory) return false;
      if (filterType !== 'All') {
        if (filterType === 'transfer') {
          if (!t.isTransfer) return false;
        } else if (filterType === 'expense') {
          if (!isRealExpenseTransaction(t, budgets || [])) return false;
        } else if (filterType === 'income') {
          if (t.type !== 'income' || t.isTransfer) return false;
        }
      }
      if (filterStatus !== 'All') {
        const st = t.status || 'cleared';
        if (filterStatus === 'pending' && st !== 'pending') return false;
        if (filterStatus === 'cleared' && st !== 'cleared') return false;
      }
      return true;
    });
  }, [transactions, budgets, filterBudgetId, filterMonth, selectedFilterBudget, selectedCardCutoffDay, useCycleFilter, filterCategory, filterType, filterStatus]);

  const handleSaveFilters = () => {
    localStorage.setItem('saved_tx_filter_month', filterMonth);
    localStorage.setItem('saved_tx_filter_budget', filterBudgetId);
    localStorage.setItem('saved_tx_filter_cat', filterCategory);
    localStorage.setItem('saved_tx_filter_type', filterType);
    localStorage.setItem('saved_tx_filter_status', filterStatus);
    if (onSelectMonth) {
      onSelectMonth(filterMonth);
    }
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2000);
  };

  const handleResetFilters = () => {
    handleMonthChange(currentActualMonth);
    setFilterBudgetId('All');
    setUseCycleFilter(true);
    setFilterCategory('All');
    setFilterType('All');
    setFilterStatus('All');
    localStorage.removeItem('saved_tx_filter_month');
    localStorage.removeItem('saved_tx_filter_budget');
    localStorage.removeItem('saved_tx_filter_cat');
    localStorage.removeItem('saved_tx_filter_type');
    localStorage.removeItem('saved_tx_filter_status');
  };

  const canLinkTransfers = Boolean(onOpenLinkTransfer && budgets.length >= 2);

  const toggleSelectForLink = (txId: string) => {
    setSelectedIdsForLink(prev => {
      if (prev.includes(txId)) return prev.filter(id => id !== txId);
      if (prev.length >= 2) return [prev[1], txId];
      return [...prev, txId];
    });
  };

  const selectedTxsForLink = useMemo(
    () => selectedIdsForLink.map(id => transactions.find(t => t.id === id)).filter(Boolean),
    [selectedIdsForLink, transactions]
  );

  const hasAlreadyTransferInSelection = selectedTxsForLink.some(t => Boolean(t?.isTransfer));

  const detectedTransferPairs = useMemo(
    () => findSimilarTransferPairs(transactions, budgets),
    [transactions, budgets]
  );

  const pairByTxId = useMemo(() => {
    const map = new Map<string, { pair: TransferMatchCandidate; counterpart: any }>();
    detectedTransferPairs.forEach(pair => {
      map.set(pair.primaryTx.id, { pair, counterpart: pair.partnerTx });
      map.set(pair.partnerTx.id, { pair, counterpart: pair.primaryTx });
    });
    return map;
  }, [detectedTransferPairs]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
            Ledger &amp; Reconciliation
          </span>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white">
            Transactions Database
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenAutoLinkTransfers && budgets.length >= 2 && (
            <button
              type="button"
              onClick={onOpenAutoLinkTransfers}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition flex items-center gap-1.5 border cursor-pointer ${
                detectedTransferPairs.length > 0
                  ? 'bg-[#B9CEE8]/20 text-[#0E0E11] dark:text-[#B9CEE8] border-[#B9CEE8]/50'
                  : 'border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07]'
              }`}
              title="Automatically find similar transfer pairs across accounts and attach them"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              Auto-Match Transfers
              {detectedTransferPairs.length > 0 && (
                <span className="font-mono-num font-bold">({detectedTransferPairs.length})</span>
              )}
            </button>
          )}
          {onOpenTransfer && budgets.length >= 2 && (
            <button
              type="button"
              onClick={onOpenTransfer}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" /> Transfer
            </button>
          )}
          <button
            type="button"
            onClick={onOpenUploadStatement}
            className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import Statement
          </button>
          <button
            type="button"
            onClick={() => onOpenAddTx('expense')}
            className="bg-[#0E0E11] dark:bg-[#B9CEE8] text-white dark:text-[#0E0E11] hover:opacity-90 px-4 py-1.5 rounded-full text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Transaction
          </button>
        </div>
      </div>

      {/* Detected Similar Transfers Banner */}
      {onOpenAutoLinkTransfers && detectedTransferPairs.length > 0 && (
        <div className="bento-card border-[#B9CEE8]/45 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <GitCompareArrows className="w-4 h-4 text-[#0E0E11] dark:text-[#B9CEE8] shrink-0" />
            <div>
              <span className="font-semibold text-[#0E0E11] dark:text-white">
                {detectedTransferPairs.length} similar {detectedTransferPairs.length === 1 ? 'transfer pair' : 'transfer pairs'} detected across accounts
              </span>
              <span className="text-[#6B7280] dark:text-[#8C8E96] text-[11px] block">
                Review matching outflows/inflows or duplicate mirror entries and attach them cleanly.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenAutoLinkTransfers}
            className="bg-[#0E0E11] dark:bg-[#B9CEE8] text-white dark:text-[#0E0E11] hover:opacity-90 px-4 py-1.5 rounded-full text-xs font-semibold transition flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" /> Review &amp; Attach ({detectedTransferPairs.length})
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bento-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#0E0E11] dark:text-white flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#B9CEE8]" /> Ledger Filters
          </span>
          <div className="flex items-center gap-2">
            {saveSuccess && <span className="text-[11px] text-emerald-600 dark:text-[#B9CEE8] font-semibold">Filters Saved</span>}
            <button
              type="button"
              onClick={handleSaveFilters}
              className="px-3 py-1 rounded-full text-[11px] font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1 cursor-pointer"
            >
              <BookmarkCheck className="w-3.5 h-3.5" /> Save Filters
            </button>
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-1 rounded-full text-[11px] font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white transition flex items-center gap-1 cursor-pointer"
              title="Reset to current month and clear filters"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] uppercase tracking-wider font-semibold block mb-1">
              {selectedCardCutoffDay && useCycleFilter && filterMonth !== 'All' ? 'Billing Cycle' : 'Month'}
            </label>
            <input
              type="month"
              value={filterMonth === 'All' ? currentActualMonth : filterMonth}
              onChange={e => handleMonthChange(e.target.value || 'All')}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-1.5 text-xs text-[#0E0E11] dark:text-white font-mono-num focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            />
            <button
              type="button"
              onClick={() => handleMonthChange(filterMonth === 'All' ? currentActualMonth : 'All')}
              className="text-[10px] text-[#0E0E11] dark:text-[#B9CEE8] hover:underline mt-1 block font-medium cursor-pointer"
            >
              {filterMonth === 'All' ? 'Switch to Current Month' : 'View All Months'}
            </button>
          </div>

          <div>
            <label className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] uppercase tracking-wider font-semibold block mb-1">
              Account / Card
            </label>
            <select
              value={filterBudgetId}
              onChange={e => setFilterBudgetId(e.target.value)}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-1.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            >
              <option value="All" className="bg-white dark:bg-[#17171A]">All Accounts &amp; Cards</option>
              {budgets.map(b => (
                <option key={b.id} value={b.id} className="bg-white dark:bg-[#17171A]">
                  {b.name || b.category}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] uppercase tracking-wider font-semibold block mb-1">
              Category
            </label>
            <select
              value={filterCategory}
              onChange={e => setFilterCategory(e.target.value)}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-1.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            >
              <option value="All" className="bg-white dark:bg-[#17171A]">All Categories</option>
              {categoriesList.map(c => (
                <option key={c} value={c} className="bg-white dark:bg-[#17171A]">{c}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] uppercase tracking-wider font-semibold block mb-1">
              Type
            </label>
            <select
              value={filterType}
              onChange={e => setFilterType(e.target.value)}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-1.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            >
              <option value="All" className="bg-white dark:bg-[#17171A]">All Types</option>
              <option value="expense" className="bg-white dark:bg-[#17171A]">Expense</option>
              <option value="income" className="bg-white dark:bg-[#17171A]">Income</option>
              <option value="transfer" className="bg-white dark:bg-[#17171A]">Transfer</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] uppercase tracking-wider font-semibold block mb-1">
              Reconciliation
            </label>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-1.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            >
              <option value="All" className="bg-white dark:bg-[#17171A]">All Statuses</option>
              <option value="pending" className="bg-white dark:bg-[#17171A]">Pending (Flotante)</option>
              <option value="cleared" className="bg-white dark:bg-[#17171A]">Cleared</option>
            </select>
          </div>
        </div>

        {selectedCardCutoffDay && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-[11px]">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setUseCycleFilter(v => !v)}
                className={`px-3 py-1 rounded-full font-medium transition border cursor-pointer ${
                  useCycleFilter
                    ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] border-transparent font-semibold'
                    : 'border-black/[0.14] dark:border-white/[0.16] text-[#6B7280] dark:text-[#8C8E96]'
                }`}
              >
                {useCycleFilter ? 'Filtrando por Ciclo de Corte' : 'Mes Calendario (Click para Ciclo)'}
              </button>
              {activeCycleInfo && (
                <span className="text-[#0E0E11] dark:text-[#F4F4F6] font-medium tabular-nums">
                  Ciclo <strong className="dark:text-[#B9CEE8]">{activeCycleInfo.label}</strong>: {activeCycleInfo.periodLabel}
                  {' · '}Corte {formatShortIsoDate(activeCycleInfo.cutoffDate)}
                  {activeCycleInfo.dueDate ? ` · Pago ${formatShortIsoDate(activeCycleInfo.dueDate)}` : ''}
                </span>
              )}
            </div>
            {useCycleFilter && filterMonth !== 'All' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleMonthChange(shiftMonthKey(filterMonth, -1))}
                  className="p-1.5 rounded-full border border-black/[0.1] dark:border-white/[0.12] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition cursor-pointer"
                  title="Ciclo anterior"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMonthChange(shiftMonthKey(filterMonth, 1))}
                  className="p-1.5 rounded-full border border-black/[0.1] dark:border-white/[0.12] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition cursor-pointer"
                  title="Siguiente ciclo"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Link Transfer Selection Bar */}
      {canLinkTransfers && selectedTxsForLink.length > 0 && (
        <div className="bento-card border-[#B9CEE8]/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0E0E11] dark:text-[#B9CEE8]">
              <Link2 className="w-4 h-4" />
              {selectedTxsForLink.length === 1 ? '1 transaction selected' : '2 transactions selected'}
            </span>
            <span className="text-[#6B7280] dark:text-[#8C8E96] text-[11px] truncate max-w-md">
              {selectedTxsForLink
                .map(t => `${t.title} (${currencySymbol}${Number(t.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })})`)
                .join('  ↔  ')}
            </span>
            {selectedTxsForLink.length === 2 && hasAlreadyTransferInSelection && (
              <span className="text-[11px] text-amber-600 dark:text-[#ECC7EC] font-medium">
                (One entry is already a transfer — select 2 unlinked entries to merge, or edit individually)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {selectedTxsForLink.length === 1 && onOpenLinkTransfer && (
              <button
                type="button"
                onClick={() => {
                  onOpenLinkTransfer(selectedTxsForLink[0]);
                  setSelectedIdsForLink([]);
                }}
                className="bg-[#0E0E11] dark:bg-[#B9CEE8] text-white dark:text-[#0E0E11] px-3.5 py-1.5 rounded-full text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                {selectedTxsForLink[0].isTransfer ? 'Re-link Transfer' : 'Attach / Link Transfer'}
              </button>
            )}
            {selectedTxsForLink.length === 2 && !hasAlreadyTransferInSelection && onOpenLinkTransfer && (
              <button
                type="button"
                onClick={() => {
                  onOpenLinkTransfer(selectedTxsForLink[0], selectedTxsForLink[1]);
                  setSelectedIdsForLink([]);
                }}
                className="bg-[#0E0E11] dark:bg-[#B9CEE8] text-white dark:text-[#0E0E11] px-3.5 py-1.5 rounded-full text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                Link 2 Selected as Bank Transfer
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIdsForLink([])}
              className="px-3 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white transition flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>
      )}

      {/* Ledger Table */}
      <div className="bento-card overflow-hidden overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-black/[0.03] dark:bg-white/[0.03] border-b border-black/[0.06] dark:border-white/[0.08] text-[#6B7280] dark:text-[#8C8E96]">
            <tr>
              {canLinkTransfers && (
                <th className="p-4 w-10 text-center font-semibold" title="Select 1 or 2 entries to link as a bank transfer">
                  Pair
                </th>
              )}
              <th className="p-4 font-semibold">Merchant / Title</th>
              <th className="p-4 font-semibold">Category</th>
              <th className="p-4 font-semibold">Account</th>
              <th className="p-4 font-semibold">Type</th>
              <th className="p-4 font-semibold">Date</th>
              <th className="p-4 font-semibold text-right">Amount</th>
              <th className="p-4 font-semibold text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
            {filteredTransactions.length === 0 ? (
              <tr>
                <td colSpan={canLinkTransfers ? 8 : 7} className="py-12 text-center text-[#6B7280] dark:text-[#8C8E96]">
                  No transactions match the selected filters.
                </td>
              </tr>
            ) : (
              filteredTransactions.map(t => {
                const isSelectedForLink = selectedIdsForLink.includes(t.id);
                const linkedBudget = t.budgetId ? budgetById[t.budgetId] : undefined;
                const transferToBudget = t.transferToBudgetId ? budgetById[t.transferToBudgetId] : undefined;
                const isTransfer = Boolean(t.isTransfer);
                const cardBudget =
                  linkedBudget?.accountType === 'credit_card'
                    ? linkedBudget
                    : transferToBudget?.accountType === 'credit_card'
                    ? transferToBudget
                    : undefined;
                const cardCutoffDay = cardBudget ? parseDayOfMonth(cardBudget.cutoffDate) : null;
                const isCardPay = Boolean(cardBudget && isCreditCardPaymentTx(t, cardBudget));
                const txCycleKey = cardBudget
                  ? getCreditCardTransactionDisplayCycleKey(t, cardBudget, cardCutoffDay)
                  : null;
                const { displayTitle, displayNotes } = getCleanTransactionDisplay(
                  t,
                  linkedBudget,
                  transferToBudget
                );
                const isDebtPay = isDebtPaymentTransfer(t, budgets || []);
                const isPureTransfer = isPureInternalTransfer(t, budgets || []);
                const displayCategory = isDebtPay
                  ? getTransactionExpenseCategory(t, budgets || [])
                  : t.category;

                return (
                  <tr
                    key={t.id}
                    className={`hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition group ${
                      isSelectedForLink ? 'bg-[#B9CEE8]/10' : ''
                    }`}
                  >
                    {canLinkTransfers && (
                      <td className="p-4 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSelectForLink(t.id)}
                          className="text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-[#B9CEE8] transition p-0.5 rounded cursor-pointer"
                          title={isSelectedForLink ? 'Unselect' : 'Select to link/pair bank transfer'}
                        >
                          {isSelectedForLink ? (
                            <CheckSquare className="w-4 h-4 text-[#0E0E11] dark:text-[#B9CEE8]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                    )}
                    <td className="p-4 font-medium text-[#0E0E11] dark:text-white">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span>{displayTitle}</span>
                        {isPureTransfer && (
                          <span className="text-[10px] font-semibold text-[#0E0E11] dark:text-[#B9CEE8]">
                            · Transfer
                          </span>
                        )}
                        {(t.isLoanPayment || isDebtPay) && (
                          <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                            · {transferToBudget?.accountType === 'loan' || linkedBudget?.accountType === 'loan' ? 'Pago Préstamo' : 'Pago Tarjeta'}
                          </span>
                        )}
                        {txCycleKey && (
                          <span className="text-[10px] text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
                            · {isCardPay ? `Aplica Ciclo ${txCycleKey}` : `Ciclo ${txCycleKey}`}
                          </span>
                        )}
                        {t.status === 'pending' && (
                          <span className="text-[10px] font-semibold text-amber-600 dark:text-[#ECC7EC]">
                            · Flotante
                          </span>
                        )}
                        {(!t.status || t.status === 'cleared') && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3 h-3" /> Cleared
                          </span>
                        )}
                        {t.emailOutcome === 'reversed' && (
                          <span className="text-[10px] font-semibold text-purple-600 dark:text-[#ECC7EC]">
                            · Reversed
                          </span>
                        )}
                        {t.emailOutcome === 'declined' && (
                          <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                            · Declined
                          </span>
                        )}
                        {onOpenLinkTransfer && pairByTxId.has(t.id) && (
                          <button
                            type="button"
                            onClick={() => {
                              const match = pairByTxId.get(t.id)!;
                              onOpenLinkTransfer(match.pair.primaryTx, match.pair.partnerTx);
                            }}
                            className="inline-flex items-center gap-1 border border-[#B9CEE8]/50 text-[#0E0E11] dark:text-[#B9CEE8] hover:bg-[#B9CEE8]/15 px-2 py-0.5 rounded-full text-[10px] font-semibold transition cursor-pointer"
                            title={`Similar entry found: ${pairByTxId.get(t.id)!.counterpart.title}`}
                          >
                            <Link2 className="w-2.5 h-2.5" /> Similar Match
                          </button>
                        )}
                      </div>
                      {(t.emailContext || displayNotes) && (
                        <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mt-0.5 line-clamp-2 max-w-md leading-snug">
                          {t.emailContext || displayNotes}
                        </span>
                      )}
                      {(typeof t.loanPrincipalPaid === 'number' || typeof t.loanInterestPaid === 'number') && (
                        <span className="text-[10px] text-[#6B7280] dark:text-[#ECC7EC] block mt-0.5 font-mono-num">
                          Principal: {currencySymbol}{(Number(t.loanPrincipalPaid) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          {' · '}
                          Interest: {currencySymbol}{(Number(t.loanInterestPaid) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-[#0E0E11] dark:text-[#F4F4F6] text-[11px] font-medium">
                      {displayCategory}
                    </td>
                    <td className="p-4">
                      {isTransfer && linkedBudget && transferToBudget ? (
                        <div className="inline-flex items-center gap-1.5 flex-wrap text-[11px]">
                          <span className="inline-flex items-center gap-1 text-[#0E0E11] dark:text-[#F4F4F6]">
                            <AccountTypeIcon accountType={linkedBudget.accountType} />
                            {linkedBudget.name || linkedBudget.category}
                          </span>
                          <span className="text-[#6B7280] dark:text-[#B9CEE8] font-bold">→</span>
                          <span className="inline-flex items-center gap-1 text-[#0E0E11] dark:text-[#B9CEE8] font-medium">
                            <AccountTypeIcon accountType={transferToBudget.accountType} />
                            {transferToBudget.name || transferToBudget.category}
                          </span>
                        </div>
                      ) : linkedBudget ? (
                        <span className="inline-flex items-center gap-1 text-[#0E0E11] dark:text-[#F4F4F6] text-[11px]">
                          <AccountTypeIcon accountType={linkedBudget.accountType} />
                          {linkedBudget.name || linkedBudget.category}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96]">—</span>
                      )}
                    </td>
                    <td className="p-4 uppercase font-semibold text-[10px]">
                      {isDebtPay ? (
                        <span className="text-rose-600 dark:text-rose-400">EXPENSE (DEBT)</span>
                      ) : isPureTransfer ? (
                        <span className="text-[#0E0E11] dark:text-[#B9CEE8]">TRANSFER</span>
                      ) : (
                        <span className={t.type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          {t.type}
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-[#6B7280] dark:text-[#8C8E96] font-mono-num">{t.date}</td>
                    <td
                      className={`p-4 text-right font-semibold font-mono-num ${
                        isPureTransfer
                          ? 'text-[#0E0E11] dark:text-[#B9CEE8]'
                          : t.type === 'income'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[#0E0E11] dark:text-white'
                      }`}
                    >
                      {isPureTransfer ? '' : t.type === 'income' ? '+' : '-'}
                      {currencySymbol}{t.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="p-4 text-center">
                      <div className="flex items-center justify-center gap-1">
                        {canLinkTransfers && onOpenLinkTransfer && (
                          <button
                            type="button"
                            onClick={() => onOpenLinkTransfer(t)}
                            className={`p-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer ${
                              t.isTransfer
                                ? 'text-[#0E0E11] dark:text-[#B9CEE8]'
                                : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                            }`}
                            title={t.isTransfer ? 'Re-link / Edit transfer accounts' : 'Attach / Link bank transfer'}
                          >
                            <Link2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenEditTx(t)}
                          className="text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white p-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                          title="Edit transaction"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === t.id ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                onDeleteTx(t.id);
                              }}
                              className="text-[10px] bg-[#FF3B30] hover:bg-rose-600 text-white px-2 py-1 rounded-full font-semibold transition cursor-pointer"
                              title="Confirm Delete"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[10px] bg-[#F2F2F7] dark:bg-white/10 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white px-1.5 py-1 rounded-full font-semibold transition cursor-pointer"
                              title="Cancel"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(t.id)}
                            className="text-[#6B7280] dark:text-[#8C8E96] hover:text-rose-500 p-1.5 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                            title="Delete transaction"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
