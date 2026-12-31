import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Plus,
  KeyRound,
  Upload,
  ArrowRightLeft,
  Calendar,
  Sun,
  Moon,
  ChevronDown,
  AlertCircle,
  X
} from 'lucide-react';

import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  onAuthStateChanged,
  deleteUser,
  reauthenticateWithPopup
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  getDocs,
  getDoc,
  getDocFromServer,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  limit,
  onSnapshot,
  deleteField,
  DocumentReference
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

import DashboardPage from './components/DashboardPage';
import MonthlyStatsPage from './components/MonthlyStatsPage';
import BudgetsPage, { Budget } from './components/BudgetsPage';
import {
  LoanQuota,
  LoanCalcMethod,
  LoanRatePeriod,
  CardInstallment,
  allocateLoanPayment,
  generateLoanQuotasSchedule,
  reverseLoanPaymentOnQuotas,
  isDebtPaymentTransfer,
  isPureInternalTransfer,
  isRealExpenseTransaction,
  getTransactionExpenseCategory,
  calculateCreditCardCycleSummary,
  doesTransactionBelongToAccountDirect,
  getTodayIsoLocal,
  shouldRouteTransactionToOpeningBalance,
  isTransactionPreCardAnchor,
  isCreditCardPaymentTx,
  parseDayOfMonth,
  getActiveCreditCardCycleKey,
  getCreditCardCycleForMonth,
  normalizeEmail,
  dedupeEmails,
  isBudgetOwnedByUser,
  computeSharedEmailsForTx,
  areStringArraysEqualSet
} from './utils/financeMath';
import TransactionsPage from './components/TransactionsPage';
import SettingsPage from './components/SettingsPage';
import StatementUploadModal, { ImportedTransactionDraft } from './components/StatementUploadModal';
import AddTransactionModal from './components/AddTransactionModal';
import EditTransactionModal from './components/EditTransactionModal';
import AddBudgetModal from './components/AddBudgetModal';
import EditBudgetModal from './components/EditBudgetModal';
import TransferModal from './components/TransferModal';
import LinkTransferModal from './components/LinkTransferModal';
import AutoLinkTransfersModal from './components/AutoLinkTransfersModal';
import PayLoanQuotaModal, { PayLoanQuotaPayload } from './components/PayLoanQuotaModal';
import { useTranslation } from './i18n/LanguageContext';
import {
  Language,
  capitalizeFirst,
  getStoredLanguage,
  translate
} from './i18n/translations';

const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId || 'seashore');
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function buildFirestoreErrorInfo(error: unknown, operationType: OperationType, path: string | null): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
}

function formatReadableErrorMessage(
  error: unknown,
  fallback: string,
  lang: Language = getStoredLanguage()
): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  if (raw.includes('Missing or insufficient permissions') || raw.includes('permission-denied')) {
    return `${fallback} ${translate(lang, 'err_firestore_perms')}`;
  }
  if (raw.includes('failed-precondition') || raw.includes('requires an index')) {
    return `${fallback} ${translate(lang, 'err_firestore_index')}`;
  }
  if (raw.includes('client is offline') || raw.includes('unavailable')) {
    return `${fallback} ${translate(lang, 'err_firestore_offline')}`;
  }
  return fallback;
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function logFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
}

function stripUndefined<T extends Record<string, any>>(obj: T): T {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      clean[k] = v;
    }
  }
  return clean as T;
}

function buildTxUpdatePatch(prevTx: Transaction, nextTx: Transaction): Record<string, any> {
  const patch: Record<string, any> = {
    title: nextTx.title,
    amount: nextTx.amount,
    type: nextTx.type,
    category: nextTx.category,
    date: nextTx.date,
    isLoanPayment: Boolean(nextTx.isLoanPayment),
    isTransfer: Boolean(nextTx.isTransfer)
  };
  const optionalKeys: Array<keyof Transaction> = [
    'sharedWithEmails',
    'notes',
    'budgetId',
    'transferToBudgetId',
    'statementCycle',
    'alreadyIncludedInAnchor',
    'loanPrincipalPaid',
    'loanInterestPaid',
    'paidQuotaIds'
  ];
  for (const key of optionalKeys) {
    const val = nextTx[key];
    if (val !== undefined) {
      patch[key] = val;
    } else if (prevTx[key] !== undefined) {
      patch[key] = deleteField();
    }
  }
  return patch;
}

function buildBudgetOwnerUpdatePatch(prevBudget: Budget, nextBudget: Budget): Record<string, any> {
  const patch: Record<string, any> = {
    name: nextBudget.name,
    category: nextBudget.category,
    description: nextBudget.description ?? '',
    limit: nextBudget.limit,
    color: nextBudget.color,
    accountType: nextBudget.accountType || 'standard',
    order: nextBudget.order ?? 0,
    extraExpenses: nextBudget.extraExpenses ?? 0,
    items: nextBudget.items ?? []
  };
  const optionalKeys: Array<keyof Budget> = [
    'ownerEmail',
    'ownerName',
    'sharedWithEmails',
    'apr',
    'creditLimit',
    'overdraftPercentage',
    'actualUsedAmount',
    'softCap',
    'softCapUsd',
    'installments',
    'loanTermMonths',
    'loanStartDate',
    'loanCalcMethod',
    'loanRatePeriod',
    'monthlyQuota',
    'loanQuotas',
    'accountBalance',
    'openingBalance',
    'balanceAnchorDate',
    'cutoffDate',
    'dueDate',
    'trackingStartCycle'
  ];
  for (const key of optionalKeys) {
    const val = nextBudget[key];
    if (val !== undefined) {
      patch[key] = val;
    } else if (prevBudget[key] !== undefined) {
      patch[key] = deleteField();
    }
  }
  return patch;
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatar: string;
  currency: string;
  monthlyBudget: number;
  fxRateUsdToDop?: number;
}

export interface Transaction {
  id: string;
  userId: string;
  createdByUserId?: string;
  createdByEmail?: string;
  createdByName?: string;
  sharedWithEmails?: string[];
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
  statementCycle?: string;
  alreadyIncludedInAnchor?: boolean;
}

const CATEGORIES = [
  'Salary', 'Freelance', 'Groceries', 'Housing', 'Subscriptions',
  'Transport', 'Dining', 'Entertainment', 'Utilities', 'Business', 'Shopping', 'Other'
];

const CURRENCIES: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CAD: 'C$',
  AUD: 'A$',
  DOP: 'RD$'
};

const COLORS = ['#B9CEE8', '#ECC7EC', '#34C759', '#F59E0B', '#60A5FA', '#A78BFA', '#F87171', '#94A3B8'];

export default function App() {
  const { language, setLanguage, locale, t } = useTranslation();
  const languageRef = useRef<Language>(language);
  languageRef.current = language;

  const [firebaseUser, setFirebaseUser] = useState<any>(null);
  const [currentUserProfile, setCurrentUserProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'stats' | 'budgets' | 'transactions' | 'settings'>('dashboard');

  // Data states (strictly from Firestore)
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);

  // UI Tabs & Filters
  const [chartMode, setChartMode] = useState<'Expense' | 'Income' | 'Cashflow'>('Cashflow');
  const [breakdownMode, setBreakdownMode] = useState<'Expense' | 'Income'>('Expense');
  const [statsQuarterFilter, setStatsQuarterFilter] = useState<'All' | 'Q1' | 'Q2' | 'Q3' | 'Q4'>('All');

  // Modals & Prefill Triggers
  const [isAddTxOpen, setIsAddTxOpen] = useState(false);
  const [defaultTxType, setDefaultTxType] = useState<'income' | 'expense'>('expense');
  const [newTxDate, setNewTxDate] = useState(new Date().toISOString().split('T')[0]);
  const [newTxBudgetId, setNewTxBudgetId] = useState('');
  const [newTxIsLoanPayment, setNewTxIsLoanPayment] = useState(false);
  const [newTxTitle, setNewTxTitle] = useState('');
  const [newTxCategory, setNewTxCategory] = useState('');

  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [transferInitialFromId, setTransferInitialFromId] = useState<string | undefined>(undefined);
  const [transferInitialToId, setTransferInitialToId] = useState<string | undefined>(undefined);
  const [transferInitialAmount, setTransferInitialAmount] = useState<number | undefined>(undefined);
  const [transferInitialTitle, setTransferInitialTitle] = useState<string | undefined>(undefined);
  const [payLoanQuotaState, setPayLoanQuotaState] = useState<{ loan: Budget; quota: LoanQuota } | null>(null);
  const [linkTransferState, setLinkTransferState] = useState<{ primary: Transaction; partner?: Transaction | null } | null>(null);
  const [isAutoLinkOpen, setIsAutoLinkOpen] = useState(false);

  const [isAddBudgetOpen, setIsAddBudgetOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<Budget | null>(null);

  const [isUploadStatementOpen, setIsUploadStatementOpen] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('app_theme');
    return saved === 'light' ? 'light' : 'dark';
  });

  useEffect(() => {
    localStorage.setItem('app_theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const [globalSelectedMonth, setGlobalSelectedMonth] = useState<string>(() => {
    return localStorage.getItem('global_selected_month') || new Date().toISOString().slice(0, 7);
  });

  useEffect(() => {
    localStorage.setItem('global_selected_month', globalSelectedMonth);
  }, [globalSelectedMonth]);

  const displayTransactions = useMemo(() => {
    if (globalSelectedMonth === 'All') return transactions;
    return transactions.filter(t => t.date && t.date.startsWith(globalSelectedMonth));
  }, [transactions, globalSelectedMonth]);

  const autoHealedCardsSessionRef = useRef<Set<string>>(new Set());

  const sortBudgetsForUser = useCallback((list: Budget[], userId: string): Budget[] => {
    let savedOrderIds: string[] = [];
    try {
      const rawOrder = localStorage.getItem(`seashore_budget_order_${userId}`);
      if (rawOrder) savedOrderIds = JSON.parse(rawOrder);
    } catch {
      // ignore
    }
    return [...list].sort((a, b) => {
      const aIsOwned = a.userId === userId;
      const bIsOwned = b.userId === userId;
      const aHasOrder = aIsOwned && typeof a.order === 'number' && !isNaN(a.order);
      const bHasOrder = bIsOwned && typeof b.order === 'number' && !isNaN(b.order);
      if (aHasOrder && bHasOrder && a.order !== b.order) {
        return (a.order as number) - (b.order as number);
      }
      const aIdx = savedOrderIds.indexOf(a.id);
      const bIdx = savedOrderIds.indexOf(b.id);
      if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
      if (aIdx !== -1) return -1;
      if (bIdx !== -1) return 1;
      if (aHasOrder && !bHasOrder) return -1;
      if (!aHasOrder && bHasOrder) return 1;
      return (a.name || a.category || '').localeCompare(b.name || b.category || '');
    });
  }, []);

  const reportAndThrowFirestoreError = useCallback(
    (error: unknown, operationType: OperationType, path: string | null, friendlyFallback: string): never => {
      setAppError(formatReadableErrorMessage(error, friendlyFallback, languageRef.current));
      return handleFirestoreError(error, operationType, path);
    },
    []
  );

  const reportNonFatalFirestoreError = useCallback(
    (error: unknown, operationType: OperationType, path: string | null, friendlyFallback: string) => {
      logFirestoreError(error, operationType, path);
      setAppError(formatReadableErrorMessage(error, friendlyFallback, languageRef.current));
    },
    []
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      autoHealedCardsSessionRef.current.clear();
      setAuthError(null);
      setAppError(null);
      setFirebaseUser(user);
      if (user) {
        try {
          await loadOrCreateUserProfile(user);
        } catch (err) {
          console.error('Failed to initialize user session:', err);
          setAppError(prev =>
            prev ||
            formatReadableErrorMessage(
              err,
              translate(languageRef.current, 'err_init_session'),
              languageRef.current
            )
          );
        }
      } else {
        setCurrentUserProfile(null);
        setTransactions([]);
        setBudgets([]);
      }
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const loadOrCreateUserProfile = async (user: any) => {
    try {
      const userRef = doc(db, 'users', user.uid);
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        setCurrentUserProfile(snap.data() as UserProfile);
      } else {
        const newProfile: UserProfile = {
          id: user.uid,
          name: (user.displayName || translate(languageRef.current, 'app_user_fallback')).slice(0, 100),
          email: (user.email || '').slice(0, 100),
          avatar: '💳',
          currency: 'USD',
          monthlyBudget: 5000,
          fxRateUsdToDop: 60.5
        };
        await setDoc(userRef, newProfile);
        setCurrentUserProfile(newProfile);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
    }
    await fetchUserData(user.uid, user.email, Boolean(user.emailVerified));
  };

  const reconcileInitialOwnedCards = useCallback((budgetList: Budget[], txList: Transaction[], userId: string): Budget[] => {
    const healedCards: Array<{ id: string; nextUsed: number }> = [];
    const reconciled = budgetList.map(b => {
      if (b.accountType !== 'credit_card' || b.userId !== userId) return b;
      if (autoHealedCardsSessionRef.current.has(b.id)) return b;
      const ccSum = calculateCreditCardCycleSummary(b, null, txList);
      const wasDeflatedByPriorPayment =
        ccSum.unbackedPriorPaymentsTotal > 0.01 &&
        Math.abs(ccSum.usedBalance - ccSum.flatLedgerNetDebt) <= 0.05;
      const wasInflatedByUnappliedCredits =
        ccSum.trackedCreditsTotal > 0.01 &&
        Math.abs(ccSum.usedBalance - (ccSum.allTimeLedgerNetDebt + ccSum.trackedCreditsTotal)) <= 0.05;
      const wasFrozenAtAnchorMissingPostAnchor =
        Boolean(ccSum.anchorDate) &&
        ccSum.trackedLedgerDiff > 0.01 &&
        ccSum.usedBalance < ccSum.allTimeLedgerNetDebt - 0.01;
      const preAnchorNet = Number(
        ((ccSum.allTimeCharges - ccSum.allTimePayments) - (ccSum.trackedCharges - ccSum.trackedPayments)).toFixed(2)
      );
      const wasInflatedByPreAnchorTransactions =
        Boolean(ccSum.anchorDate) &&
        ((preAnchorNet > 0.01 &&
          Math.abs(ccSum.usedBalance - (ccSum.allTimeLedgerNetDebt + preAnchorNet)) <= 0.05) ||
          (ccSum.trackedCharges <= 0.01 &&
            ccSum.trackedPayments <= 0.01 &&
            Math.abs(ccSum.usedBalance - ccSum.allTimeLedgerNetDebt) > 0.01));
      autoHealedCardsSessionRef.current.add(b.id);
      if (
        (wasDeflatedByPriorPayment ||
          wasInflatedByUnappliedCredits ||
          wasFrozenAtAnchorMissingPostAnchor ||
          wasInflatedByPreAnchorTransactions) &&
        Math.abs(ccSum.allTimeLedgerNetDebt - ccSum.usedBalance) > 0.01
      ) {
        healedCards.push({ id: b.id, nextUsed: ccSum.allTimeLedgerNetDebt });
        return { ...b, actualUsedAmount: ccSum.allTimeLedgerNetDebt };
      }
      return b;
    });
    for (const cardFix of healedCards) {
      updateDoc(doc(db, 'budgets', cardFix.id), { actualUsedAmount: cardFix.nextUsed }).catch(err =>
        console.warn(`Auto-reconcile credit card ${cardFix.id} failed:`, err)
      );
    }
    return reconciled;
  }, []);

  const fetchUserData = async (userId: string, userEmail?: string | null, emailVerified = true) => {
    const cleanEmail = normalizeEmail(userEmail);
    const hasShared = Boolean(cleanEmail && emailVerified);

    const settled = await Promise.allSettled([
      getDocs(query(collection(db, 'transactions'), where('userId', '==', userId), limit(1000))),
      getDocs(query(collection(db, 'budgets'), where('userId', '==', userId), limit(500))),
      ...(hasShared
        ? [
            getDocs(query(collection(db, 'transactions'), where('sharedWithEmails', 'array-contains', cleanEmail), limit(1000))),
            getDocs(query(collection(db, 'budgets'), where('sharedWithEmails', 'array-contains', cleanEmail), limit(500)))
          ]
        : [])
    ]);

    const ownedTxRes = settled[0];
    const ownedBudgetRes = settled[1];
    const sharedTxRes = hasShared ? settled[2] : null;
    const sharedBudgetRes = hasShared ? settled[3] : null;

    if (ownedTxRes.status === 'rejected') {
      reportNonFatalFirestoreError(ownedTxRes.reason, OperationType.LIST, 'transactions', translate(languageRef.current, 'err_load_txs'));
    }
    if (ownedBudgetRes.status === 'rejected') {
      reportNonFatalFirestoreError(ownedBudgetRes.reason, OperationType.LIST, 'budgets', translate(languageRef.current, 'err_load_budgets'));
    }
    if (sharedTxRes?.status === 'rejected') {
      reportNonFatalFirestoreError(sharedTxRes.reason, OperationType.LIST, 'transactions (shared)', translate(languageRef.current, 'err_load_shared_txs'));
    }
    if (sharedBudgetRes?.status === 'rejected') {
      reportNonFatalFirestoreError(sharedBudgetRes.reason, OperationType.LIST, 'budgets (shared)', translate(languageRef.current, 'err_load_shared_budgets'));
    }

    const txMap = new Map<string, Transaction>();
    if (ownedTxRes.status === 'fulfilled') {
      ownedTxRes.value.docs.forEach((d: any) => txMap.set(d.id, { id: d.id, ...d.data() } as Transaction));
    }
    if (sharedTxRes && sharedTxRes.status === 'fulfilled') {
      sharedTxRes.value.docs.forEach((d: any) => txMap.set(d.id, { id: d.id, ...d.data() } as Transaction));
    }
    const fetchedTxs = Array.from(txMap.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    setTransactions(fetchedTxs);

    const budgetMap = new Map<string, Budget>();
    if (ownedBudgetRes.status === 'fulfilled') {
      ownedBudgetRes.value.docs.forEach((d: any) => budgetMap.set(d.id, { id: d.id, ...d.data() } as Budget));
    }
    if (sharedBudgetRes && sharedBudgetRes.status === 'fulfilled') {
      sharedBudgetRes.value.docs.forEach((d: any) => budgetMap.set(d.id, { id: d.id, ...d.data() } as Budget));
    }
    const sortedBudgets = sortBudgetsForUser(Array.from(budgetMap.values()), userId);
    const reconciledBudgets = reconcileInitialOwnedCards(sortedBudgets, fetchedTxs, userId);
    setBudgets(reconciledBudgets);
  };

  // Real-time synchronization across shared accounts and shared transactions
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    const cleanEmail = normalizeEmail(firebaseUser?.email);
    const canListenShared = Boolean(cleanEmail && firebaseUser?.emailVerified);

    let ownedTxs: Transaction[] = [];
    let sharedTxs: Transaction[] = [];
    let ownedBudgets: Budget[] = [];
    let sharedBudgets: Budget[] = [];
    let gotOwnedTxs = false;
    let gotOwnedBudgets = false;

    const flushTxs = () => {
      const merged = new Map<string, Transaction>();
      ownedTxs.forEach(t => merged.set(t.id, t));
      sharedTxs.forEach(t => merged.set(t.id, t));
      const list = Array.from(merged.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      setTransactions(list);
    };

    const flushBudgets = () => {
      const merged = new Map<string, Budget>();
      ownedBudgets.forEach(b => merged.set(b.id, b));
      sharedBudgets.forEach(b => merged.set(b.id, b));
      const sorted = sortBudgetsForUser(Array.from(merged.values()), uid);
      setBudgets(sorted);
    };

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(collection(db, 'transactions'), where('userId', '==', uid), limit(1000)),
        snap => {
          ownedTxs = snap.docs.map(d => ({ id: d.id, ...d.data() } as Transaction));
          gotOwnedTxs = true;
          flushTxs();
        },
        err => {
          reportNonFatalFirestoreError(err, OperationType.LIST, 'transactions (listener)', translate(languageRef.current, 'err_sync_txs'));
        }
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'budgets'), where('userId', '==', uid), limit(500)),
        snap => {
          ownedBudgets = snap.docs.map(d => ({ id: d.id, ...d.data() } as Budget));
          gotOwnedBudgets = true;
          flushBudgets();
        },
        err => {
          reportNonFatalFirestoreError(err, OperationType.LIST, 'budgets (listener)', translate(languageRef.current, 'err_sync_budgets'));
        }
      )
    );

    if (canListenShared) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'transactions'), where('sharedWithEmails', 'array-contains', cleanEmail), limit(1000)),
          snap => {
            sharedTxs = snap.docs.map(d => ({ id: d.id, ...d.data() } as Transaction));
            if (gotOwnedTxs || snap.docs.length > 0) {
              flushTxs();
            }
          },
          err => {
            reportNonFatalFirestoreError(err, OperationType.LIST, 'transactions (shared listener)', translate(languageRef.current, 'err_sync_shared_txs'));
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'budgets'), where('sharedWithEmails', 'array-contains', cleanEmail), limit(500)),
          snap => {
            sharedBudgets = snap.docs.map(d => ({ id: d.id, ...d.data() } as Budget));
            if (gotOwnedBudgets || snap.docs.length > 0) {
              flushBudgets();
            }
          },
          err => {
            reportNonFatalFirestoreError(err, OperationType.LIST, 'budgets (shared listener)', translate(languageRef.current, 'err_sync_shared_budgets'));
          }
        )
      );
    }

    return () => {
      unsubs.forEach(u => u());
    };
  }, [firebaseUser?.uid, firebaseUser?.email, firebaseUser?.emailVerified, sortBudgetsForUser, reportNonFatalFirestoreError]);

  const handleGoogleSignIn = async () => {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      if (err.code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'your-domain';
        setAuthError(t('err_unauthorized_domain', { host }));
      } else if (err.code !== 'auth/cancelled-popup-request' && err.code !== 'auth/popup-closed-by-user') {
        console.error('Sign-in error:', err);
        setAuthError(err.message || t('err_signin_generic'));
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const handleDeleteAccountAndData = async () => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error(t('err_no_user_signed_in'));
    }

    const uid = user.uid;
    const email = (user.email || '').trim();
    const emailLower = normalizeEmail(email);
    const refsToDelete = new Map<string, DocumentReference>();

    // Only delete transactions & budgets actually owned by this user (never delete another owner's shared accounts)
    transactionsRef.current.forEach(tx => {
      if (tx?.id && (tx.userId === uid || (email && tx.userId === email))) {
        const ref = doc(db, 'transactions', tx.id);
        refsToDelete.set(ref.path, ref);
      }
    });
    budgetsRef.current.forEach(b => {
      if (b?.id && (b.userId === uid || (email && b.userId === email))) {
        const ref = doc(db, 'budgets', b.id);
        refsToDelete.set(ref.path, ref);
      }
    });

    // Remove this user's email from shared accounts & transactions owned by others
    if (emailLower) {
      const sharedTxsToLeave = transactionsRef.current.filter(
        t => t.userId !== uid && (!email || t.userId !== email) && (t.sharedWithEmails || []).includes(emailLower)
      );
      const sharedBudgetsToLeave = budgetsRef.current.filter(
        b => b.userId !== uid && (!email || b.userId !== email) && (b.sharedWithEmails || []).includes(emailLower)
      );
      for (let i = 0; i < sharedTxsToLeave.length; i += 400) {
        const slice = sharedTxsToLeave.slice(i, i + 400);
        const batch = writeBatch(db);
        slice.forEach(t => {
          batch.update(doc(db, 'transactions', t.id), {
            sharedWithEmails: (t.sharedWithEmails || []).filter(e => e !== emailLower)
          });
        });
        try {
          await batch.commit();
        } catch (err) {
          console.warn('Shared transaction leave during account delete skipped:', err);
        }
      }
      for (let i = 0; i < sharedBudgetsToLeave.length; i += 400) {
        const slice = sharedBudgetsToLeave.slice(i, i + 400);
        const batch = writeBatch(db);
        slice.forEach(b => {
          batch.update(doc(db, 'budgets', b.id), {
            sharedWithEmails: (b.sharedWithEmails || []).filter(e => e !== emailLower)
          });
        });
        try {
          await batch.commit();
        } catch (err) {
          console.warn('Shared budget leave during account delete skipped:', err);
        }
      }
    }

    // Query primary user-owned collections by UID
    for (const colName of ['transactions', 'budgets'] as const) {
      try {
        const uidSnap = await getDocs(query(collection(db, colName), where('userId', '==', uid)));
        uidSnap.docs.forEach(d => refsToDelete.set(d.ref.path, d.ref));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, colName);
      }
    }

    // Query optional secondary collections (goals, investments) safely without blocking core cleanup
    for (const colName of ['goals', 'investments'] as const) {
      try {
        const uidSnap = await getDocs(query(collection(db, colName), where('userId', '==', uid)));
        uidSnap.docs.forEach(d => refsToDelete.set(d.ref.path, d.ref));
      } catch (err) {
        console.warn(`Optional collection cleanup skipped for ${colName}:`, err);
      }
    }

    // User profile document
    const uidUserRef = doc(db, 'users', uid);
    refsToDelete.set(uidUserRef.path, uidUserRef);

    // Commit batch deletes, falling back to individual deleteDoc calls if a batch hits a snag
    const allRefs = Array.from(refsToDelete.values());
    const BATCH_LIMIT = 400;
    for (let i = 0; i < allRefs.length; i += BATCH_LIMIT) {
      const slice = allRefs.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      slice.forEach(ref => batch.delete(ref));
      try {
        await batch.commit();
      } catch (batchErr) {
        console.warn('Batch delete failed, falling back to individual deletes:', batchErr);
        let deletedAny = false;
        let lastErr: unknown = batchErr;
        for (const ref of slice) {
          try {
            await deleteDoc(ref);
            deletedAny = true;
          } catch (singleErr) {
            lastErr = singleErr;
            console.warn(`Failed deleting ${ref.path}:`, singleErr);
          }
        }
        if (!deletedAny && slice.length > 0) {
          handleFirestoreError(lastErr, OperationType.DELETE, `user_cleanup_batch_${i}`);
        }
      }
    }

    // Clear all local persisted state & in-memory ledgers immediately
    transactionsRef.current = [];
    budgetsRef.current = [];
    setTransactions([]);
    setBudgets([]);
    setCurrentUserProfile(null);
    setActiveTab('dashboard');

    try {
      localStorage.removeItem(`seashore_budget_order_${uid}`);
      localStorage.removeItem('global_selected_month');
      localStorage.removeItem('saved_tx_filter_month');
      localStorage.removeItem('saved_tx_filter_budget');
      localStorage.removeItem('saved_tx_filter_cat');
      localStorage.removeItem('saved_tx_filter_type');
      localStorage.removeItem('saved_tx_filter_status');
    } catch {
      // Ignore storage errors
    }

    // Delete Firebase Auth user (re-authenticating only if Firebase requires a fresh login)
    try {
      await deleteUser(user);
    } catch (err: any) {
      if (err?.code === 'auth/requires-recent-login') {
        try {
          await reauthenticateWithPopup(user, googleProvider);
          await deleteUser(user);
        } catch (reauthErr) {
          console.warn('Re-authentication for Auth deletion was not completed; signing out after database wipe:', reauthErr);
          await signOut(auth);
        }
      } else {
        console.warn('Auth deleteUser failed after database wipe; signing out:', err);
        await signOut(auth);
      }
    }
  };

  const currencySymbol = currentUserProfile ? (CURRENCIES[currentUserProfile.currency] || '$') : '$';
  const baseCurrencyCode = currentUserProfile?.currency || 'USD';
  const fxRateUsdToDop = currentUserProfile?.fxRateUsdToDop && currentUserProfile.fxRateUsdToDop > 0 ? currentUserProfile.fxRateUsdToDop : 60.5;

  const totalIncome = useMemo(
    () =>
      displayTransactions
        .filter(t => t.type === 'income' && !t.isTransfer)
        .reduce((s, t) => s + t.amount, 0),
    [displayTransactions]
  );
  const totalExpense = useMemo(
    () =>
      displayTransactions
        .filter(t => isRealExpenseTransaction(t, budgets))
        .reduce((s, t) => s + t.amount, 0),
    [displayTransactions, budgets]
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>(CATEGORIES);
    transactions.forEach(t => {
      if (t.category && t.category.trim()) set.add(t.category.trim());
    });
    budgets.forEach(b => {
      if (b.category && b.category.trim()) set.add(b.category.trim());
      if (b.name && b.name.trim()) set.add(b.name.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [transactions, budgets]);

  const breakdownData = useMemo(() => {
    const map: Record<string, number> = {};
    displayTransactions.forEach(t => {
      if (breakdownMode === 'Expense') {
        if (isRealExpenseTransaction(t, budgets)) {
          const cat = getTransactionExpenseCategory(t, budgets);
          map[cat] = (map[cat] || 0) + t.amount;
        }
      } else {
        if (t.type === 'income' && !t.isTransfer) {
          const cat = t.category || 'Other';
          map[cat] = (map[cat] || 0) + t.amount;
        }
      }
    });
    return Object.entries(map).map(([name, value]) => ({ name, value }));
  }, [displayTransactions, breakdownMode, budgets]);

  const monthlyChartData = useMemo(() => {
    if (transactions.length === 0) return [];
    const map: Record<string, { income: number; expense: number }> = {};
    transactions.forEach(t => {
      if (isPureInternalTransfer(t, budgets)) return;
      const monthKey = t.date ? t.date.slice(0, 7) : 'Unknown';
      if (!map[monthKey]) {
        map[monthKey] = { income: 0, expense: 0 };
      }
      if (t.type === 'income' && !t.isTransfer) {
        map[monthKey].income += Number(t.amount) || 0;
      } else if (isRealExpenseTransaction(t, budgets)) {
        map[monthKey].expense += Number(t.amount) || 0;
      }
    });

    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([monthKey, totals]) => {
        const income = Number(totals.income.toFixed(2));
        const expense = Number(totals.expense.toFixed(2));
        return {
          name: monthKey,
          date: monthKey,
          income,
          expense,
          cashflow: Number((income - expense).toFixed(2))
        };
      });
  }, [transactions, budgets]);

  const currentMonthKey = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const selectedMonthName = useMemo(() => {
    if (globalSelectedMonth === 'All') return t('header_all_months');
    const [y, m] = globalSelectedMonth.split('-').map(Number);
    if (!y || !m) return globalSelectedMonth;
    return capitalizeFirst(new Date(y, m - 1, 1).toLocaleString(locale, { month: 'long', year: 'numeric' }));
  }, [globalSelectedMonth, locale, t]);

  const selectedMonthStats = useMemo(() => {
    const income = displayTransactions
      .filter(t => t.type === 'income' && !t.isTransfer)
      .reduce((s, t) => s + t.amount, 0);
    const expense = displayTransactions
      .filter(t => isRealExpenseTransaction(t, budgets))
      .reduce((s, t) => s + t.amount, 0);
    return { income, expense, cashflow: income - expense };
  }, [displayTransactions, budgets]);

  // 18 months list with current actual month first
  const allMonthsList = useMemo(() => {
    const months = [];
    const now = new Date();
    for (let i = 0; i < 18; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const year = d.getFullYear();
      const monthNum = String(d.getMonth() + 1).padStart(2, '0');
      const key = `${year}-${monthNum}`;
      const name = capitalizeFirst(d.toLocaleString(locale, { month: 'long', year: 'numeric' }));
      const m = d.getMonth() + 1;
      let q: 'Q1' | 'Q2' | 'Q3' | 'Q4' = 'Q4';
      if (m >= 1 && m <= 3) q = 'Q1';
      else if (m >= 4 && m <= 6) q = 'Q2';
      else if (m >= 7 && m <= 9) q = 'Q3';
      months.push({ name, key, q, isCurrentMonth: i === 0 });
    }
    return months;
  }, [locale]);

  const filteredMonthsStats = useMemo(() => {
    const listWithStats = allMonthsList.map(m => {
      const monthTxs = transactions.filter(
        t => t.date && t.date.startsWith(m.key)
      );
      const income = monthTxs
        .filter(t => t.type === 'income' && !t.isTransfer)
        .reduce((s, t) => s + t.amount, 0);
      const expense = monthTxs
        .filter(t => isRealExpenseTransaction(t, budgets))
        .reduce((s, t) => s + t.amount, 0);
      const cashflowVal = income - expense;
      const ratio = income > 0 ? Math.min(Math.round((expense / income) * 100), 100) : 0;
      return { ...m, income, expense, cashflow: cashflowVal, ratio };
    });

    if (statsQuarterFilter === 'All') return listWithStats;
    return listWithStats.filter(m => m.q === statsQuarterFilter);
  }, [transactions, allMonthsList, statsQuarterFilter, budgets]);

  const applySingleTxInMemory = (
    tx: Transaction,
    budgetList: Budget[],
    currentLedgerTxs?: Transaction[]
  ): { enrichedTx: Transaction; nextBudgets: Budget[]; touchedIds: string[] } => {
    const amt = Math.abs(Number(tx.amount) || 0);
    if (amt <= 0) return { enrichedTx: tx, nextBudgets: budgetList, touchedIds: [] };

    const working = budgetList.map(b => ({ ...b }));
    const touchedIds = new Set<string>();
    let enrichedTx: Transaction = { ...tx };
    const ledgerBefore = currentLedgerTxs ?? transactionsRef.current;
    const ledgerAfter = [tx, ...ledgerBefore.filter(t => t.id !== tx.id)];

    const isLiquid = (b?: Budget) => b?.accountType === 'bank_account' || b?.accountType === 'debit_account';
    const isCreditCard = (b?: Budget) => b?.accountType === 'credit_card';
    const isLoan = (b?: Budget) => b?.accountType === 'loan';

    const applyCreditCardTxDelta = (card: Budget) => {
      if (!isCreditCardPaymentTx(tx, card) && isTransactionPreCardAnchor(tx, card)) return;
      const baseSum = calculateCreditCardCycleSummary(card, null, ledgerBefore);
      const cardWithOpening: Budget =
        baseSum.openingDebt > 0 && (Number(card.openingBalance) || 0) <= 0
          ? { ...card, openingBalance: baseSum.openingDebt }
          : card;
      const beforeDebt = calculateCreditCardCycleSummary(cardWithOpening, null, ledgerBefore).allTimeLedgerNetDebt;
      const afterDebt = calculateCreditCardCycleSummary(cardWithOpening, null, ledgerAfter).allTimeLedgerNetDebt;
      const delta = Number((afterDebt - beforeDebt).toFixed(2));
      if (Math.abs(delta) > 0.001) {
        card.actualUsedAmount = Math.max(0, Number(((card.actualUsedAmount || 0) + delta).toFixed(2)));
        touchedIds.add(card.id);
      }
    };

    const applyLoanPaymentToTarget = (loanBudget: Budget) => {
      const remPrin = Number(loanBudget.actualUsedAmount ?? loanBudget.creditLimit ?? 0);
      const loanPrincipal = Number(loanBudget.creditLimit || loanBudget.limit || remPrin);
      const split = allocateLoanPayment({
        amount: amt,
        principal: loanPrincipal,
        remainingPrincipal: remPrin,
        apr: Number(loanBudget.apr || 0),
        ratePeriod: loanBudget.loanRatePeriod || 'annual',
        calcMethod: loanBudget.loanCalcMethod || 'amortized',
        quotas: loanBudget.loanQuotas,
        paymentDate: tx.date,
        paymentTxId: tx.id
      });
      loanBudget.actualUsedAmount = Math.max(0, Number((remPrin - split.principalPaid).toFixed(2)));
      if (split.updatedQuotas) {
        loanBudget.loanQuotas = split.updatedQuotas;
      }
      touchedIds.add(loanBudget.id);
      enrichedTx = {
        ...enrichedTx,
        loanPrincipalPaid: split.principalPaid,
        loanInterestPaid: split.interestPaid,
        ...(split.paidQuotaIds.length > 0 ? { paidQuotaIds: split.paidQuotaIds } : {})
      };
    };

    const applyLiquidDelta = (acc: Budget, delta: number) => {
      if (shouldRouteTransactionToOpeningBalance(tx, acc)) {
        acc.openingBalance = Number(((acc.openingBalance || 0) - delta).toFixed(2));
      } else {
        acc.accountBalance = Number(((acc.accountBalance || 0) + delta).toFixed(2));
      }
      touchedIds.add(acc.id);
    };

    if (tx.isTransfer && tx.budgetId && tx.transferToBudgetId && tx.budgetId !== tx.transferToBudgetId) {
      const src = working.find(b => b.id === tx.budgetId);
      const dst = working.find(b => b.id === tx.transferToBudgetId);
      if (src) {
        if (isLiquid(src)) {
          applyLiquidDelta(src, -amt);
        } else if (isCreditCard(src)) {
          applyCreditCardTxDelta(src);
        } else if (isLoan(src)) {
          src.actualUsedAmount = Math.max(0, Number(((src.actualUsedAmount || 0) + amt).toFixed(2)));
          touchedIds.add(src.id);
        }
      }
      if (dst) {
        if (isLiquid(dst)) {
          applyLiquidDelta(dst, amt);
        } else if (isCreditCard(dst)) {
          applyCreditCardTxDelta(dst);
        } else if (isLoan(dst)) {
          applyLoanPaymentToTarget(dst);
        }
      }
      return { enrichedTx, nextBudgets: working, touchedIds: Array.from(touchedIds) };
    }

    const b = tx.budgetId
      ? working.find(item => item.id === tx.budgetId)
      : working.find(
          item =>
            (isLiquid(item) || isCreditCard(item) || isLoan(item)) &&
            doesTransactionBelongToAccountDirect(tx, item)
        );
    if (!b) return { enrichedTx, nextBudgets: budgetList, touchedIds: [] };

    if (isLiquid(b)) {
      const delta = tx.type === 'income' ? amt : -amt;
      applyLiquidDelta(b, delta);
    } else if (isCreditCard(b)) {
      applyCreditCardTxDelta(b);
    } else if (isLoan(b)) {
      if (tx.isLoanPayment || tx.type === 'income') {
        applyLoanPaymentToTarget(b);
      } else {
        b.actualUsedAmount = Math.max(0, Number(((b.actualUsedAmount || 0) + amt).toFixed(2)));
        touchedIds.add(b.id);
      }
    }

    return { enrichedTx, nextBudgets: working, touchedIds: Array.from(touchedIds) };
  };

  const revertSingleTxInMemory = (
    tx: Transaction,
    budgetList: Budget[],
    currentLedgerTxs?: Transaction[]
  ): { nextBudgets: Budget[]; touchedIds: string[] } => {
    const amt = Math.abs(Number(tx.amount) || 0);
    if (amt <= 0) return { nextBudgets: budgetList, touchedIds: [] };

    const working = budgetList.map(b => ({ ...b }));
    const touchedIds = new Set<string>();
    const ledgerBefore = currentLedgerTxs ?? transactionsRef.current;
    const ledgerAfter = ledgerBefore.filter(t => t.id !== tx.id);

    const isLiquid = (b?: Budget) => b?.accountType === 'bank_account' || b?.accountType === 'debit_account';
    const isCreditCard = (b?: Budget) => b?.accountType === 'credit_card';
    const isLoan = (b?: Budget) => b?.accountType === 'loan';

    const revertCreditCardTxDelta = (card: Budget) => {
      if (!isCreditCardPaymentTx(tx, card) && isTransactionPreCardAnchor(tx, card)) return;
      const baseSum = calculateCreditCardCycleSummary(card, null, ledgerBefore);
      const cardWithOpening: Budget =
        baseSum.openingDebt > 0 && (Number(card.openingBalance) || 0) <= 0
          ? { ...card, openingBalance: baseSum.openingDebt }
          : card;
      const beforeDebt = calculateCreditCardCycleSummary(cardWithOpening, null, ledgerBefore).allTimeLedgerNetDebt;
      const afterDebt = calculateCreditCardCycleSummary(cardWithOpening, null, ledgerAfter).allTimeLedgerNetDebt;
      const delta = Number((afterDebt - beforeDebt).toFixed(2));
      if (Math.abs(delta) > 0.001) {
        card.actualUsedAmount = Math.max(0, Number(((card.actualUsedAmount || 0) + delta).toFixed(2)));
        touchedIds.add(card.id);
      }
    };

    const revertLiquidDelta = (acc: Budget, originalDelta: number) => {
      if (shouldRouteTransactionToOpeningBalance(tx, acc)) {
        acc.openingBalance = Number(((acc.openingBalance || 0) + originalDelta).toFixed(2));
      } else {
        acc.accountBalance = Number(((acc.accountBalance || 0) - originalDelta).toFixed(2));
      }
      touchedIds.add(acc.id);
    };

    const revertLoanPaymentOnTarget = (loanBudget: Budget) => {
      const principalToRestore =
        tx.loanPrincipalPaid !== undefined ? Number(tx.loanPrincipalPaid) || 0 : amt;
      const maxPrin = Number(loanBudget.creditLimit || loanBudget.limit || 0);
      const currentUsed = Number(loanBudget.actualUsedAmount || 0);
      const restored = Number((currentUsed + principalToRestore).toFixed(2));
      loanBudget.actualUsedAmount = maxPrin > 0 ? Math.min(maxPrin, restored) : restored;
      if (loanBudget.loanQuotas && loanBudget.loanQuotas.length > 0) {
        loanBudget.loanQuotas = reverseLoanPaymentOnQuotas(loanBudget.loanQuotas, tx.paidQuotaIds, tx.id);
      }
      touchedIds.add(loanBudget.id);
    };

    if (tx.isTransfer && tx.budgetId && tx.transferToBudgetId && tx.budgetId !== tx.transferToBudgetId) {
      const src = working.find(b => b.id === tx.budgetId);
      const dst = working.find(b => b.id === tx.transferToBudgetId);
      if (src) {
        if (isLiquid(src)) {
          revertLiquidDelta(src, -amt);
        } else if (isCreditCard(src)) {
          revertCreditCardTxDelta(src);
        } else if (isLoan(src)) {
          src.actualUsedAmount = Math.max(0, Number(((src.actualUsedAmount || 0) - amt).toFixed(2)));
          touchedIds.add(src.id);
        }
      }
      if (dst) {
        if (isLiquid(dst)) {
          revertLiquidDelta(dst, amt);
        } else if (isCreditCard(dst)) {
          revertCreditCardTxDelta(dst);
        } else if (isLoan(dst)) {
          revertLoanPaymentOnTarget(dst);
        }
      }
      return { nextBudgets: working, touchedIds: Array.from(touchedIds) };
    }

    const b = tx.budgetId
      ? working.find(item => item.id === tx.budgetId)
      : working.find(
          item =>
            (isLiquid(item) || isCreditCard(item) || isLoan(item)) &&
            doesTransactionBelongToAccountDirect(tx, item)
        );
    if (!b) return { nextBudgets: budgetList, touchedIds: [] };

    if (isLiquid(b)) {
      const originalDelta = tx.type === 'income' ? amt : -amt;
      revertLiquidDelta(b, originalDelta);
    } else if (isCreditCard(b)) {
      revertCreditCardTxDelta(b);
    } else if (isLoan(b)) {
      if (tx.isLoanPayment || tx.type === 'income') {
        revertLoanPaymentOnTarget(b);
      } else {
        b.actualUsedAmount = Math.max(0, Number(((b.actualUsedAmount || 0) - amt).toFixed(2)));
        touchedIds.add(b.id);
      }
    }

    return { nextBudgets: working, touchedIds: Array.from(touchedIds) };
  };

  const attachTxSharingMeta = (
    tx: Transaction,
    budgetList: Budget[],
    isNewCreation: boolean,
    hadPreviousSharing = false
  ): Transaction => {
    const myEmail = normalizeEmail(currentUserProfile?.email || firebaseUser?.email);
    const myName = (currentUserProfile?.name || firebaseUser?.displayName || myEmail || t('app_member_fallback')).slice(0, 100);
    const nextShared = computeSharedEmailsForTx(tx, budgetList, myEmail);
    const out: Transaction = {
      ...tx,
      ...(isNewCreation && firebaseUser
        ? {
            createdByUserId: firebaseUser.uid,
            ...(myEmail ? { createdByEmail: myEmail } : {}),
            createdByName: myName
          }
        : {}),
      ...(nextShared.length > 0
        ? { sharedWithEmails: nextShared }
        : hadPreviousSharing || (tx.sharedWithEmails && tx.sharedWithEmails.length > 0)
        ? { sharedWithEmails: [] }
        : {})
    };
    return stripUndefined(out);
  };

  const syncTransactionsForBudgetSharing = async (budgetId: string, nextBudgetsSnapshot: Budget[]) => {
    const myEmail = normalizeEmail(currentUserProfile?.email || firebaseUser?.email);
    const affectedTxs = transactionsRef.current.filter(
      t => t.budgetId === budgetId || t.transferToBudgetId === budgetId
    );
    if (affectedTxs.length === 0) return;

    const updates: Array<{ tx: Transaction; nextShared: string[] }> = [];
    for (const tx of affectedTxs) {
      const nextShared = computeSharedEmailsForTx(tx, nextBudgetsSnapshot, myEmail);
      if (!areStringArraysEqualSet(tx.sharedWithEmails, nextShared)) {
        updates.push({ tx, nextShared });
      }
    }
    if (updates.length === 0) return;

    const BATCH_LIMIT = 400;
    for (let i = 0; i < updates.length; i += BATCH_LIMIT) {
      const slice = updates.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      slice.forEach(({ tx, nextShared }) => {
        batch.update(doc(db, 'transactions', tx.id), { sharedWithEmails: nextShared });
      });
      try {
        await batch.commit();
      } catch (err) {
        reportAndThrowFirestoreError(err, OperationType.UPDATE, `transactions/sync_sharing_${budgetId}`, t('err_sync_sharing_txs'));
      }
    }

    const updatedMap = new Map<string, string[]>(updates.map(u => [u.tx.id, u.nextShared]));
    setTransactions(prev =>
      prev.map(t => (updatedMap.has(t.id) ? { ...t, sharedWithEmails: updatedMap.get(t.id) } : t))
    );
  };

  const handleLeaveSharedBudget = async (budgetId: string) => {
    if (!firebaseUser) return;
    const myEmail = normalizeEmail(currentUserProfile?.email || firebaseUser.email);
    if (!myEmail) return;
    const target = budgetsRef.current.find(b => b.id === budgetId);
    if (!target || isBudgetOwnedByUser(target, firebaseUser.uid, myEmail)) return;

    const nextShared = (target.sharedWithEmails || []).filter(e => normalizeEmail(e) !== myEmail);
    const affectedTxs = transactionsRef.current.filter(
      t =>
        (t.budgetId === budgetId || t.transferToBudgetId === budgetId) &&
        (t.sharedWithEmails || []).some(e => normalizeEmail(e) === myEmail)
    );

    const BATCH_LIMIT = 400;
    for (let i = 0; i < affectedTxs.length; i += BATCH_LIMIT) {
      const slice = affectedTxs.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      slice.forEach(t => {
        const filtered = (t.sharedWithEmails || []).filter(e => normalizeEmail(e) !== myEmail);
        batch.update(doc(db, 'transactions', t.id), { sharedWithEmails: filtered });
      });
      try {
        await batch.commit();
      } catch (err) {
        reportNonFatalFirestoreError(err, OperationType.UPDATE, `transactions/leave_${budgetId}`, t('err_leave_shared_txs'));
        return;
      }
    }

    try {
      await updateDoc(doc(db, 'budgets', budgetId), { sharedWithEmails: nextShared });
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_leave_shared_account'));
      return;
    }

    setBudgets(prev => prev.filter(b => b.id !== budgetId));
    setTransactions(prev =>
      prev.filter(t => {
        if (t.userId === firebaseUser.uid) return true;
        if (t.budgetId === budgetId || t.transferToBudgetId === budgetId) {
          const remainingEmails = (t.sharedWithEmails || []).filter(e => normalizeEmail(e) !== myEmail);
          return remainingEmails.includes(myEmail);
        }
        return true;
      })
    );
    if (editingBudget?.id === budgetId) {
      setEditingBudget(null);
    }
  };

  const persistTouchedBudgets = async (touchedIds: string[], updatedBudgets: Budget[]) => {
    const uniqueIds = Array.from(new Set(touchedIds));
    if (uniqueIds.length === 0) return updatedBudgets;
    for (const budgetId of uniqueIds) {
      const target = updatedBudgets.find(b => b.id === budgetId);
      if (!target) continue;
      const patch = stripUndefined({
        actualUsedAmount: target.actualUsedAmount,
        accountBalance: target.accountBalance,
        openingBalance: target.openingBalance,
        loanQuotas: target.loanQuotas
      });
      if (Object.keys(patch).length === 0) continue;
      try {
        await updateDoc(doc(db, 'budgets', budgetId), patch);
      } catch (err) {
        reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_update_account_balance'));
      }
    }
    setBudgets(updatedBudgets);
    return updatedBudgets;
  };

  const ensureBudgetsForCategories = async (
    categoryExpenseTotals: Record<string, number>,
    currentBudgets: Budget[]
  ): Promise<Budget[]> => {
    if (!firebaseUser) return currentBudgets;
    const existingKeys = new Set(
      currentBudgets
        .flatMap(b => [(b.name || '').trim().toLowerCase(), (b.category || '').trim().toLowerCase()])
        .filter(Boolean)
    );

    const newBudgets: Budget[] = [];
    const baseTs = Date.now();
    let idx = 0;

    for (const [rawCat, suggestedLimit] of Object.entries(categoryExpenseTotals)) {
      const cat = rawCat.trim().slice(0, 50);
      if (!cat) continue;
      const key = cat.toLowerCase();
      if (existingKeys.has(key)) continue;

      existingKeys.add(key);
      const maxOrder = currentBudgets.reduce((m, b) => Math.max(m, typeof b.order === 'number' ? b.order : -1), -1);
      const id = `b_${baseTs}_${idx}`;
      const created: Budget = {
        id,
        userId: firebaseUser.uid,
        name: cat,
        category: cat,
        description: t('default_auto_budget_desc', { category: cat }),
        limit: Math.max(0, Number(suggestedLimit.toFixed(2))),
        color: COLORS[(currentBudgets.length + idx) % COLORS.length],
        accountType: 'standard',
        extraExpenses: 0,
        items: [],
        order: maxOrder + 1 + idx
      };
      idx++;

      try {
        await setDoc(doc(db, 'budgets', id), created);
        newBudgets.push(created);
      } catch (err) {
        reportAndThrowFirestoreError(err, OperationType.CREATE, `budgets/${id}`, t('err_auto_create_budget'));
      }
    }

    if (newBudgets.length === 0) return currentBudgets;
    const merged = [...currentBudgets, ...newBudgets];
    setBudgets(merged);
    return merged;
  };

  const handleDeleteTx = async (id: string) => {
    const targetTx = transactions.find(t => t.id === id);

    // Optimistically remove from state immediately
    setTransactions(prev => prev.filter(t => t.id !== id));
    if (editingTx?.id === id) {
      setEditingTx(null);
    }

    // Revert account balances/quotas in memory and persist
    if (targetTx) {
      const { nextBudgets, touchedIds } = revertSingleTxInMemory(targetTx, budgets);
      if (touchedIds.length > 0) {
        setBudgets(nextBudgets);
        try {
          await persistTouchedBudgets(touchedIds, nextBudgets);
        } catch (err) {
          console.error('Failed to update accounts on transaction deletion:', err);
        }
      }
    }

    // Delete document from Firestore
    try {
      await deleteDoc(doc(db, 'transactions', id));
    } catch (err: any) {
      if (err?.code !== 'not-found') {
        reportNonFatalFirestoreError(err, OperationType.DELETE, `transactions/${id}`, t('err_delete_tx_db'));
      }
    }
  };

  const handleOpenEditTx = (t: Transaction) => {
    setEditingTx(t);
  };

  const handleOpenTransfer = (
    fromBudget?: Budget,
    toBudgetId?: string,
    initialAmount?: number,
    initialTitle?: string
  ) => {
    if (budgets.length < 2) return;
    setTransferInitialFromId(fromBudget?.id);
    setTransferInitialToId(toBudgetId);
    setTransferInitialAmount(initialAmount);
    setTransferInitialTitle(initialTitle);
    setIsTransferOpen(true);
  };

  const handleCreateTransfer = async ({
    fromBudgetId,
    toBudgetId,
    amount,
    date,
    title,
    notes,
    alreadyIncludedInAnchor
  }: {
    fromBudgetId: string;
    toBudgetId: string;
    amount: number;
    date: string;
    title?: string;
    notes?: string;
    alreadyIncludedInAnchor?: boolean;
  }) => {
    if (!firebaseUser || !fromBudgetId || !toBudgetId || fromBudgetId === toBudgetId) return;
    const toAcc = budgets.find(b => b.id === toBudgetId);
    const isPayingDebt = toAcc?.accountType === 'credit_card' || toAcc?.accountType === 'loan';
    const defaultLabel = isPayingDebt
      ? toAcc?.accountType === 'loan'
        ? t('default_loan_payment_title')
        : t('default_card_payment_title')
      : t('default_self_transfer_title');
    const id = `tx_tr_${Date.now()}`;

    const newTx: Transaction = attachTxSharingMeta(
      {
        id,
        userId: firebaseUser.uid,
        title: (title || defaultLabel).slice(0, 200),
        amount: Math.abs(Number(amount) || 0),
        type: 'expense',
        category: isPayingDebt ? 'Debt Payment' : 'Transfer',
        date: (date || new Date().toISOString().split('T')[0]).slice(0, 20),
        notes: (notes || '').trim().slice(0, 500),
        budgetId: fromBudgetId.slice(0, 50),
        transferToBudgetId: toBudgetId.slice(0, 50),
        isTransfer: true,
        isLoanPayment: isPayingDebt,
        ...(alreadyIncludedInAnchor ? { alreadyIncludedInAnchor: true } : {})
      },
      budgets,
      true
    );

    const { enrichedTx, nextBudgets, touchedIds } = applySingleTxInMemory(newTx, budgets);
    try {
      await setDoc(doc(db, 'transactions', id), stripUndefined(enrichedTx));
    } catch (err) {
      reportAndThrowFirestoreError(err, OperationType.CREATE, `transactions/${id}`, t('err_create_transfer'));
    }
    if (touchedIds.length > 0) {
      await persistTouchedBudgets(touchedIds, nextBudgets);
    }
    setTransactions(prev => [enrichedTx, ...prev].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
  };

  const handleConfirmLinkTransfer = async ({
    primaryTx,
    partnerTx,
    fromBudgetId,
    toBudgetId,
    amount,
    date,
    title,
    notes
  }: {
    primaryTx: Transaction;
    partnerTx?: Transaction | null;
    fromBudgetId: string;
    toBudgetId: string;
    amount: number;
    date: string;
    title: string;
    notes?: string;
  }) => {
    if (!firebaseUser || !fromBudgetId || !toBudgetId || fromBudgetId === toBudgetId) return;

    const initialLedger = transactionsRef.current;
    const step1 = revertSingleTxInMemory(primaryTx, budgets, initialLedger);
    const ledgerAfter1 = initialLedger.filter(t => t.id !== primaryTx.id);
    const step2 = partnerTx
      ? revertSingleTxInMemory(partnerTx, step1.nextBudgets, ledgerAfter1)
      : { nextBudgets: step1.nextBudgets, touchedIds: [] as string[] };
    const ledgerAfter2 = partnerTx
      ? ledgerAfter1.filter(t => t.id !== partnerTx.id)
      : ledgerAfter1;

    const toAcc = step2.nextBudgets.find(b => b.id === toBudgetId);
    const toIsDebt = toAcc?.accountType === 'credit_card' || toAcc?.accountType === 'loan';

    const combinedNotes = (() => {
      const base = (notes || '').trim();
      if (partnerTx && partnerTx.title && !base.toLowerCase().includes(partnerTx.title.toLowerCase())) {
        const pairInfo = t('default_linked_entry_note', { title: partnerTx.title });
        return (base ? `${base} • ${pairInfo}` : pairInfo).slice(0, 500);
      }
      return base.slice(0, 500);
    })();

    const preservedStatementCycle = (primaryTx.statementCycle || partnerTx?.statementCycle || '').slice(0, 20);

    const mergedTx: Transaction = attachTxSharingMeta(
      {
        ...primaryTx,
        id: primaryTx.id,
        userId: primaryTx.userId || firebaseUser.uid,
        title: (title || primaryTx.title || t('default_bank_transfer_title')).trim().slice(0, 200),
        amount: Math.abs(Number(amount) || 0),
        type: 'expense' as const,
        category: (toIsDebt ? 'Debt Payment' : 'Transfer').slice(0, 50),
        date: (date || primaryTx.date || new Date().toISOString().split('T')[0]).slice(0, 20),
        notes: combinedNotes || undefined,
        budgetId: fromBudgetId.slice(0, 50),
        transferToBudgetId: toBudgetId.slice(0, 50),
        isTransfer: true,
        isLoanPayment: toIsDebt,
        ...(preservedStatementCycle ? { statementCycle: preservedStatementCycle } : {}),
        ...(toAcc?.accountType !== 'loan'
          ? { loanPrincipalPaid: undefined, loanInterestPaid: undefined, paidQuotaIds: undefined }
          : {})
      },
      step2.nextBudgets,
      false,
      Boolean(primaryTx.sharedWithEmails?.length || partnerTx?.sharedWithEmails?.length)
    );

    const applied = applySingleTxInMemory(mergedTx, step2.nextBudgets, ledgerAfter2);

    try {
      await updateDoc(doc(db, 'transactions', mergedTx.id), buildTxUpdatePatch(primaryTx, applied.enrichedTx));
    } catch (err) {
      reportAndThrowFirestoreError(err, OperationType.UPDATE, `transactions/${mergedTx.id}`, t('err_link_transfer'));
    }

    if (partnerTx && partnerTx.id !== primaryTx.id) {
      try {
        await deleteDoc(doc(db, 'transactions', partnerTx.id));
      } catch (err: any) {
        if (err?.code !== 'not-found') {
          reportAndThrowFirestoreError(err, OperationType.DELETE, `transactions/${partnerTx.id}`, t('err_remove_paired_tx'));
        }
      }
    }

    const allTouched = Array.from(new Set([...step1.touchedIds, ...step2.touchedIds, ...applied.touchedIds]));
    if (allTouched.length > 0) {
      await persistTouchedBudgets(allTouched, applied.nextBudgets);
    }

    setTransactions(prev =>
      prev
        .filter(t => !partnerTx || t.id !== partnerTx.id)
        .map(t => (t.id === primaryTx.id ? applied.enrichedTx : t))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    );
  };

  const handleBatchLinkTransfers = async (
    pairs: Array<{
      primaryTx: Transaction;
      partnerTx: Transaction;
      fromBudgetId: string;
      toBudgetId: string;
      amount: number;
      date: string;
      title: string;
      notes?: string;
    }>
  ) => {
    if (!firebaseUser || pairs.length === 0) return;

    let workingBudgets = budgetsRef.current.map(b => ({ ...b }));
    const workingTxMap = new Map<string, Transaction>(transactionsRef.current.map(t => [t.id, t]));
    const allTouchedBudgets = new Set<string>();
    const txsToUpdate: Array<{ prev: Transaction; next: Transaction }> = [];
    const txIdsToDelete: string[] = [];

    for (const pair of pairs) {
      if (!pair.fromBudgetId || !pair.toBudgetId || pair.fromBudgetId === pair.toBudgetId) continue;
      const latestPrimary = workingTxMap.get(pair.primaryTx.id);
      const latestPartner = workingTxMap.get(pair.partnerTx.id);
      if (!latestPrimary || !latestPartner || latestPrimary.id === latestPartner.id) continue;

      const ledgerBefore1 = Array.from(workingTxMap.values());
      const step1 = revertSingleTxInMemory(latestPrimary, workingBudgets, ledgerBefore1);
      workingTxMap.delete(latestPrimary.id);
      const ledgerBefore2 = Array.from(workingTxMap.values());
      const step2 = revertSingleTxInMemory(latestPartner, step1.nextBudgets, ledgerBefore2);
      workingTxMap.delete(latestPartner.id);
      const ledgerBeforeApply = Array.from(workingTxMap.values());

      const toAcc = step2.nextBudgets.find(b => b.id === pair.toBudgetId);
      const toIsDebt = toAcc?.accountType === 'credit_card' || toAcc?.accountType === 'loan';

      const combinedNotes = (() => {
        const base = (pair.notes || '').trim();
        if (latestPartner.title && !base.toLowerCase().includes(latestPartner.title.toLowerCase())) {
          const pairInfo = t('default_linked_entry_note', { title: latestPartner.title });
          return (base ? `${base} • ${pairInfo}` : pairInfo).slice(0, 500);
        }
        return base.slice(0, 500);
      })();

      const preservedStatementCycle = (latestPrimary.statementCycle || latestPartner.statementCycle || '').slice(0, 20);

      const mergedTx: Transaction = attachTxSharingMeta(
        {
          ...latestPrimary,
          id: latestPrimary.id,
          userId: latestPrimary.userId || firebaseUser.uid,
          title: (pair.title || latestPrimary.title || t('default_bank_transfer_title')).trim().slice(0, 200),
          amount: Math.abs(Number(pair.amount) || 0),
          type: 'expense' as const,
          category: (toIsDebt ? 'Debt Payment' : 'Transfer').slice(0, 50),
          date: (pair.date || latestPrimary.date || new Date().toISOString().split('T')[0]).slice(0, 20),
          notes: combinedNotes || undefined,
          budgetId: pair.fromBudgetId.slice(0, 50),
          transferToBudgetId: pair.toBudgetId.slice(0, 50),
          isTransfer: true,
          isLoanPayment: toIsDebt,
          ...(preservedStatementCycle ? { statementCycle: preservedStatementCycle } : {}),
          ...(toAcc?.accountType !== 'loan'
            ? { loanPrincipalPaid: undefined, loanInterestPaid: undefined, paidQuotaIds: undefined }
            : {})
        },
        step2.nextBudgets,
        false,
        Boolean(latestPrimary.sharedWithEmails?.length || latestPartner.sharedWithEmails?.length)
      );

      const applied = applySingleTxInMemory(mergedTx, step2.nextBudgets, ledgerBeforeApply);
      workingBudgets = applied.nextBudgets;
      step1.touchedIds.forEach(id => allTouchedBudgets.add(id));
      step2.touchedIds.forEach(id => allTouchedBudgets.add(id));
      applied.touchedIds.forEach(id => allTouchedBudgets.add(id));

      workingTxMap.set(mergedTx.id, applied.enrichedTx);
      txsToUpdate.push({ prev: latestPrimary, next: applied.enrichedTx });
      txIdsToDelete.push(latestPartner.id);
    }

    for (const { prev, next } of txsToUpdate) {
      try {
        await updateDoc(doc(db, 'transactions', next.id), buildTxUpdatePatch(prev, next));
      } catch (err) {
        reportAndThrowFirestoreError(err, OperationType.UPDATE, `transactions/${next.id}`, t('err_update_batch_link'));
      }
    }

    for (const delId of txIdsToDelete) {
      try {
        await deleteDoc(doc(db, 'transactions', delId));
      } catch (err: any) {
        if (err?.code !== 'not-found') {
          reportAndThrowFirestoreError(err, OperationType.DELETE, `transactions/${delId}`, t('err_delete_dup_tx'));
        }
      }
    }

    if (allTouchedBudgets.size > 0) {
      await persistTouchedBudgets(Array.from(allTouchedBudgets), workingBudgets);
    }

    const updatedList = Array.from(workingTxMap.values()).sort((a, b) =>
      (b.date || '').localeCompare(a.date || '')
    );
    setTransactions(updatedList);
  };

  const budgetsRef = useRef(budgets);
  budgetsRef.current = budgets;
  const transactionsRef = useRef(transactions);
  transactionsRef.current = transactions;

  const handleImportStatementTransactions = async (rows: ImportedTransactionDraft[]) => {
    if (!firebaseUser || rows.length === 0) return;

    const baseTs = Date.now();
    const createdTxs: Transaction[] = [];
    const categoryTotals: Record<string, number> = {};

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.isTransfer) continue;
      const cat = (r.category || 'Other').trim().slice(0, 50);
      const amt = Math.abs(Number(r.amount) || 0);
      categoryTotals[cat] = (categoryTotals[cat] || 0) + (r.type === 'expense' ? amt : 0);
    }

    let workingBudgets = await ensureBudgetsForCategories(categoryTotals, budgets);
    let workingTxs = [...transactionsRef.current];
    const allTouchedIds = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const stmtAmt = Math.abs(Number(r.amount) || 0);
      if (stmtAmt <= 0) continue;

      const isTransferTx = Boolean(r.isTransfer && r.budgetId && r.transferToBudgetId && r.budgetId !== r.transferToBudgetId);
      const incomingType: 'income' | 'expense' = isTransferTx ? 'expense' : r.type === 'income' ? 'income' : 'expense';

      const id = `tx_${baseTs}_${i}`;
      const targetBudget = isTransferTx && r.transferToBudgetId ? workingBudgets.find(b => b.id === r.transferToBudgetId) : undefined;
      const isDebtPay = Boolean(
        r.isLoanPayment ||
        (isTransferTx && targetBudget && (targetBudget.accountType === 'loan' || targetBudget.accountType === 'credit_card'))
      );
      const newTx: Transaction = attachTxSharingMeta(
        {
          id,
          userId: firebaseUser.uid,
          title: (r.title || t('default_tx_title')).trim().slice(0, 200),
          amount: stmtAmt,
          type: incomingType,
          category: (isTransferTx ? (isDebtPay ? 'Debt Payment' : (r.category || 'Transfer')) : r.category || 'Other').trim().slice(0, 50),
          date: (r.date || new Date().toISOString().split('T')[0]).slice(0, 20),
          notes: (r.notes || '').trim().slice(0, 500),
          ...(r.budgetId ? { budgetId: r.budgetId.slice(0, 50) } : {}),
          isLoanPayment: isDebtPay,
          isTransfer: isTransferTx,
          ...(isTransferTx && r.transferToBudgetId ? { transferToBudgetId: r.transferToBudgetId.slice(0, 50) } : {}),
          ...(r.statementCycle ? { statementCycle: r.statementCycle.slice(0, 20) } : {})
        },
        workingBudgets,
        true
      );

      const { enrichedTx, nextBudgets, touchedIds } = applySingleTxInMemory(newTx, workingBudgets, workingTxs);
      workingBudgets = nextBudgets;
      workingTxs = [enrichedTx, ...workingTxs];
      touchedIds.forEach(tid => allTouchedIds.add(tid));

      createdTxs.push(stripUndefined(enrichedTx));
    }

    const BATCH_LIMIT = 400;
    for (let start = 0; start < createdTxs.length; start += BATCH_LIMIT) {
      const slice = createdTxs.slice(start, start + BATCH_LIMIT);
      const batch = writeBatch(db);
      for (const txDoc of slice) {
        batch.set(doc(db, 'transactions', txDoc.id), txDoc);
      }
      try {
        await batch.commit();
      } catch (err) {
        reportAndThrowFirestoreError(err, OperationType.CREATE, `transactions/batch_${start}`, t('err_import_txs'));
      }
    }

    if (allTouchedIds.size > 0) {
      await persistTouchedBudgets(Array.from(allTouchedIds), workingBudgets);
    }

    setTransactions(prev => {
      return [...createdTxs, ...prev.filter(t => !createdTxs.some(c => c.id === t.id))].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    });
  };

  const handleToggleBudgetItemPaid = async (budgetId: string, itemId: string) => {
    const target = budgets.find(b => b.id === budgetId);
    if (!target || !target.items || (target.accountType || 'standard') !== 'standard') return;
    const updatedItems = target.items.map(item =>
      item.id === itemId ? { ...item, isPaid: !item.isPaid } : item
    );
    const updatedBudget: Budget = stripUndefined({ ...target, items: updatedItems });
    try {
      await updateDoc(doc(db, 'budgets', budgetId), { items: updatedItems });
      setBudgets(prev => prev.map(b => (b.id === budgetId ? updatedBudget : b)));
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_update_checklist'));
    }
  };

  const getUnlinkedLoanPayments = (target: Budget, txList: Transaction[]): Transaction[] => {
    const targetName = (target.name || target.category || '').trim().toLowerCase();
    const quotas = target.loanQuotas || [];
    const linkedTxIds = new Set(
      quotas.filter(q => q.isPaid && q.paymentTxId).map(q => q.paymentTxId as string)
    );
    return txList
      .filter(
        t =>
          ((t.budgetId === target.id || (t.category || '').trim().toLowerCase() === targetName) &&
            t.isLoanPayment &&
            !t.isTransfer) ||
          (t.isTransfer && t.transferToBudgetId === target.id)
      )
      .filter(t => {
        if (linkedTxIds.has(t.id)) return false;
        if (t.paidQuotaIds && t.paidQuotaIds.length > 0) {
          const stillPaid = t.paidQuotaIds.some(qid => quotas.some(q => q.id === qid && q.isPaid));
          if (stillPaid) return false;
        }
        return true;
      })
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  };

  const reconcileUnlinkedPaymentsForLoan = async (
    target: Budget,
    unlinked: Transaction[]
  ): Promise<{ updatedBudget: Budget; updatedTxMap: Record<string, Transaction> } | null> => {
    if (!target.loanQuotas || unlinked.length === 0) return null;

    const loanPrincipal = Number(target.creditLimit || target.limit || 0);
    let remPrin = Number(target.actualUsedAmount ?? loanPrincipal);
    for (const ut of unlinked) {
      const prevPrin =
        typeof ut.loanPrincipalPaid === 'number'
          ? Math.max(0, Number(ut.loanPrincipalPaid) || 0)
          : Math.abs(Number(ut.amount) || 0);
      remPrin = Number((remPrin + prevPrin).toFixed(2));
    }
    if (loanPrincipal > 0) remPrin = Math.min(loanPrincipal, remPrin);

    let workingQuotas: LoanQuota[] = target.loanQuotas.map(q => ({ ...q }));
    const updatedTxMap: Record<string, Transaction> = {};
    let partialTxIds: string[] = [];
    let partialPoolAmt = 0;

    for (const ut of unlinked) {
      const split = allocateLoanPayment({
        amount: Math.abs(Number(ut.amount) || 0),
        principal: loanPrincipal,
        remainingPrincipal: remPrin,
        apr: Number(target.apr || 0),
        ratePeriod: target.loanRatePeriod || 'annual',
        calcMethod: target.loanCalcMethod || 'amortized',
        quotas: workingQuotas,
        paymentDate: ut.date,
        paymentTxId: ut.id
      });

      remPrin = Math.max(0, Number((remPrin - split.principalPaid).toFixed(2)));
      if (split.updatedQuotas) workingQuotas = split.updatedQuotas;

      let paidIdsForUt = [...split.paidQuotaIds];
      if (paidIdsForUt.length > 0) {
        partialTxIds = [];
        partialPoolAmt = 0;
      } else {
        partialTxIds.push(ut.id);
        partialPoolAmt = Number((partialPoolAmt + Math.abs(Number(ut.amount) || 0)).toFixed(2));
        const nextUnpaid = workingQuotas.find(q => !q.isPaid);
        if (nextUnpaid && partialPoolAmt >= nextUnpaid.amount - 1.0) {
          paidIdsForUt = [nextUnpaid.id];
          workingQuotas = workingQuotas.map(q =>
            q.id === nextUnpaid.id
              ? { ...q, isPaid: true, paidDate: ut.date || new Date().toISOString().split('T')[0], paymentTxId: ut.id }
              : q
          );
          for (const prevId of partialTxIds) {
            if (prevId !== ut.id && updatedTxMap[prevId]) {
              updatedTxMap[prevId] = { ...updatedTxMap[prevId], paidQuotaIds: [nextUnpaid.id] };
            }
          }
          partialTxIds = [];
          partialPoolAmt = 0;
        }
      }

      updatedTxMap[ut.id] = stripUndefined({
        ...ut,
        loanPrincipalPaid: split.principalPaid,
        loanInterestPaid: split.interestPaid,
        ...(paidIdsForUt.length > 0 ? { paidQuotaIds: paidIdsForUt } : {})
      });
    }

    const updatedBudget: Budget = stripUndefined({
      ...target,
      actualUsedAmount: remPrin,
      loanQuotas: workingQuotas
    });

    for (const updatedTx of Object.values(updatedTxMap)) {
      try {
        await updateDoc(
          doc(db, 'transactions', updatedTx.id),
          stripUndefined({
            loanPrincipalPaid: updatedTx.loanPrincipalPaid,
            loanInterestPaid: updatedTx.loanInterestPaid,
            ...(updatedTx.paidQuotaIds ? { paidQuotaIds: updatedTx.paidQuotaIds } : {})
          })
        );
      } catch (err) {
        reportNonFatalFirestoreError(err, OperationType.UPDATE, `transactions/${updatedTx.id}`, t('err_update_loan_split'));
        return null;
      }
    }

    try {
      await updateDoc(doc(db, 'budgets', target.id), {
        actualUsedAmount: remPrin,
        loanQuotas: workingQuotas
      });
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${target.id}`, t('err_update_loan_quotas'));
      return null;
    }

    setTransactions(prev => prev.map(t => updatedTxMap[t.id] || t));
    setBudgets(prev => prev.map(b => (b.id === target.id ? updatedBudget : b)));

    return { updatedBudget, updatedTxMap };
  };

  const handleReconcileLoanPayments = async (budgetId: string) => {
    if (!firebaseUser) return;
    const target = budgets.find(b => b.id === budgetId);
    if (!target || target.accountType !== 'loan' || !target.loanQuotas) return;
    const unlinked = getUnlinkedLoanPayments(target, transactions);
    if (unlinked.length === 0) return;
    await reconcileUnlinkedPaymentsForLoan(target, unlinked);
  };

  const handleToggleLoanQuotaPaid = async (budgetId: string, quotaId: string) => {
    if (!firebaseUser) return;
    const target = budgets.find(b => b.id === budgetId);
    if (!target || target.accountType !== 'loan' || !target.loanQuotas) return;

    const quota = target.loanQuotas.find(q => q.id === quotaId);
    if (!quota) return;

    const today = new Date().toISOString().split('T')[0];
    const nextIsPaid = !quota.isPaid;
    const balanceStep = quota.principalAmount > 0 ? quota.principalAmount : quota.amount;
    const currentUsed = Number(target.actualUsedAmount ?? target.creditLimit ?? 0);
    const maxCap = Number(target.creditLimit || target.limit || currentUsed);

    if (!nextIsPaid) {
      const linkedTx = quota.paymentTxId ? transactions.find(t => t.id === quota.paymentTxId) : undefined;
      const txsReferencingQuota = transactions.filter(
        t => t.paidQuotaIds && t.paidQuotaIds.includes(quotaId)
      );

      let nextUsed = currentUsed;

      if (linkedTx && !linkedTx.isTransfer && (!linkedTx.paidQuotaIds || linkedTx.paidQuotaIds.length <= 1)) {
        const prinRestore =
          typeof linkedTx.loanPrincipalPaid === 'number'
            ? Math.max(0, Number(linkedTx.loanPrincipalPaid) || 0)
            : balanceStep;
        try {
          await deleteDoc(doc(db, 'transactions', linkedTx.id));
          setTransactions(prev => prev.filter(t => t.id !== linkedTx.id));
        } catch (err: any) {
          if (err?.code !== 'not-found') {
            reportNonFatalFirestoreError(err, OperationType.DELETE, `transactions/${linkedTx.id}`, t('err_remove_linked_quota'));
            return;
          }
        }
        nextUsed = Math.min(maxCap > 0 ? maxCap : currentUsed + prinRestore, Number((currentUsed + prinRestore).toFixed(2)));
      } else if (!linkedTx && quota.paymentTxId) {
        try {
          await deleteDoc(doc(db, 'transactions', quota.paymentTxId));
          setTransactions(prev => prev.filter(t => t.id !== quota.paymentTxId));
        } catch (err: any) {
          if (err?.code !== 'not-found') {
            reportNonFatalFirestoreError(err, OperationType.DELETE, `transactions/${quota.paymentTxId}`, t('err_remove_linked_quota'));
            return;
          }
        }
        nextUsed = Math.min(maxCap > 0 ? maxCap : currentUsed + balanceStep, Number((currentUsed + balanceStep).toFixed(2)));
      } else if (!quota.paymentTxId) {
        nextUsed = Math.min(maxCap > 0 ? maxCap : currentUsed + balanceStep, Number((currentUsed + balanceStep).toFixed(2)));
      }

      for (const refTx of txsReferencingQuota) {
        if (linkedTx && !linkedTx.isTransfer && refTx.id === linkedTx.id && (!linkedTx.paidQuotaIds || linkedTx.paidQuotaIds.length <= 1)) {
          continue;
        }
        const remainingIds = (refTx.paidQuotaIds || []).filter(id => id !== quotaId);
        const cleanedTx: Transaction = { ...refTx };
        if (remainingIds.length > 0) {
          cleanedTx.paidQuotaIds = remainingIds;
        } else {
          delete cleanedTx.paidQuotaIds;
        }
        try {
          await updateDoc(doc(db, 'transactions', refTx.id), {
            paidQuotaIds: remainingIds.length > 0 ? remainingIds : deleteField()
          });
          setTransactions(prev => prev.map(t => (t.id === refTx.id ? cleanedTx : t)));
        } catch (err) {
          reportNonFatalFirestoreError(err, OperationType.UPDATE, `transactions/${refTx.id}`, t('err_unlink_quota_ref'));
          return;
        }
      }

      const updatedQuotas: LoanQuota[] = target.loanQuotas.map(q => {
        if (q.id !== quotaId) return q;
        return {
          id: q.id,
          quotaNumber: q.quotaNumber,
          dueDate: q.dueDate,
          amount: q.amount,
          principalAmount: q.principalAmount,
          interestAmount: q.interestAmount,
          remainingBalance: q.remainingBalance,
          paidAmount: 0,
          paidPrincipalAmount: 0,
          paidInterestAmount: 0,
          isPaid: false
        };
      });

      const updatedBudget: Budget = stripUndefined({ ...target, actualUsedAmount: nextUsed, loanQuotas: updatedQuotas });
      try {
        await updateDoc(doc(db, 'budgets', budgetId), {
          actualUsedAmount: nextUsed,
          loanQuotas: updatedQuotas
        });
        setBudgets(prev => prev.map(b => (b.id === budgetId ? updatedBudget : b)));
      } catch (err) {
        reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_update_loan_quota_status'));
      }
      return;
    }

    const unlinked = getUnlinkedLoanPayments(target, transactions);
    const unlinkedTotal = Number(
      unlinked.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0).toFixed(2)
    );

    if (unlinkedTotal >= quota.amount - 1.0) {
      await reconcileUnlinkedPaymentsForLoan(target, unlinked);
      return;
    }

    // Open PayLoanQuotaModal to allow user to select exact amount (full or partial) and source account
    setPayLoanQuotaState({ loan: target, quota });
  };

  const handlePayLoanQuota = async ({
    loanId,
    quotaId,
    amount,
    sourceBudgetId,
    date,
    notes
  }: PayLoanQuotaPayload) => {
    if (!firebaseUser) return;
    const targetLoan = budgets.find(b => b.id === loanId);
    if (!targetLoan || targetLoan.accountType !== 'loan' || !targetLoan.loanQuotas) return;
    const targetQuota = targetLoan.loanQuotas.find(q => q.id === quotaId);
    if (!targetQuota) return;

    const amt = Math.abs(Number(amount) || 0);
    if (amt <= 0) return;

    const todayIso = (date || getTodayIsoLocal()).slice(0, 20);
    const txId = `tx_q_${Date.now()}`;

    // Split for this quota
    const existingPaid = Number(targetQuota.paidAmount || 0);
    const existingInterest = Number(targetQuota.paidInterestAmount || 0);
    const existingPrincipal = Number(targetQuota.paidPrincipalAmount || 0);

    const remainingInterest = Math.max(0, Number(((targetQuota.interestAmount || 0) - existingInterest).toFixed(2)));
    const remainingOnQuota = Math.max(0, Number(((targetQuota.amount || 0) - existingPaid).toFixed(2)));

    const interestPaid = Math.min(amt, remainingInterest);
    const principalPaid = Math.max(0, Number((amt - interestPaid).toFixed(2)));

    const newTotalPaidOnQuota = Number((existingPaid + amt).toFixed(2));
    const isFullyPaid = amt >= remainingOnQuota - 0.50 || newTotalPaidOnQuota >= targetQuota.amount - 0.50;

    const excessAmount = Math.max(0, Number((amt - remainingOnQuota).toFixed(2)));
    const currentUsed = Number(targetLoan.actualUsedAmount ?? targetLoan.creditLimit ?? 0);
    const newLoanUsed = Math.max(0, Number((currentUsed - principalPaid).toFixed(2)));

    const updatedQuotas: LoanQuota[] = targetLoan.loanQuotas.map(q => {
      if (q.id !== quotaId) return q;
      return {
        ...q,
        paidAmount: newTotalPaidOnQuota,
        paidInterestAmount: Number((existingInterest + interestPaid).toFixed(2)),
        paidPrincipalAmount: Number((existingPrincipal + principalPaid).toFixed(2)),
        isPaid: isFullyPaid,
        paidDate: isFullyPaid ? todayIso : q.paidDate || todayIso,
        paymentTxId: txId
      };
    });

    const isTransfer = Boolean(sourceBudgetId && sourceBudgetId !== loanId);
    const sourceAcc = isTransfer ? budgets.find(b => b.id === sourceBudgetId) : null;

    const noteDetails = [
      notes?.trim(),
      t('default_quota_label', { num: targetQuota.quotaNumber }),
      t('default_quota_principal', { amount: principalPaid.toFixed(2) }),
      t('default_quota_interest', { amount: interestPaid.toFixed(2) }),
      excessAmount > 0 ? t('default_quota_excess', { amount: excessAmount.toFixed(2) }) : null
    ]
      .filter(Boolean)
      .join(' • ');

    const newTx: Transaction = attachTxSharingMeta(
      {
        id: txId,
        userId: firebaseUser.uid,
        title: t('default_quota_title', {
          num: targetQuota.quotaNumber,
          name: targetLoan.name || targetLoan.category
        }).slice(0, 200),
        amount: amt,
        type: 'expense',
        category: (targetLoan.category || targetLoan.name || 'Debt Payment').slice(0, 50),
        date: todayIso,
        notes: noteDetails.slice(0, 500),
        budgetId: isTransfer && sourceBudgetId ? sourceBudgetId.slice(0, 50) : targetLoan.id.slice(0, 50),
        ...(isTransfer ? { transferToBudgetId: targetLoan.id.slice(0, 50) } : {}),
        isTransfer,
        isLoanPayment: true,
        loanPrincipalPaid: principalPaid,
        loanInterestPaid: interestPaid,
        paidQuotaIds: [quotaId]
      },
      budgets,
      true
    );

    const updatedLoan: Budget = stripUndefined({
      ...targetLoan,
      actualUsedAmount: newLoanUsed,
      loanQuotas: updatedQuotas
    });

    const touchedBudgets: Budget[] = [updatedLoan];
    if (isTransfer && sourceAcc) {
      const updatedSource = { ...sourceAcc };
      if (shouldRouteTransactionToOpeningBalance(newTx, updatedSource)) {
        updatedSource.openingBalance = Number(((updatedSource.openingBalance || 0) + amt).toFixed(2));
      } else {
        updatedSource.accountBalance = Number(((updatedSource.accountBalance || 0) - amt).toFixed(2));
      }
      touchedBudgets.push(stripUndefined(updatedSource));
    }

    try {
      await setDoc(doc(db, 'transactions', txId), stripUndefined(newTx));
      for (const tb of touchedBudgets) {
        await updateDoc(
          doc(db, 'budgets', tb.id),
          stripUndefined({
            actualUsedAmount: tb.actualUsedAmount,
            accountBalance: tb.accountBalance,
            openingBalance: tb.openingBalance,
            loanQuotas: tb.loanQuotas
          })
        );
      }
    } catch (err) {
      reportAndThrowFirestoreError(err, OperationType.WRITE, `transactions/${txId}`, t('err_process_loan_payment'));
    }

    setBudgets(prev =>
      prev.map(b => {
        const match = touchedBudgets.find(tb => tb.id === b.id);
        return match || b;
      })
    );
    setTransactions(prev => [newTx, ...prev].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
    setPayLoanQuotaState(null);
  };

  const handleAddLoanQuota = async (
    budgetId: string,
    quotaInput: { dueDate: string; amount: number; principalAmount: number; interestAmount: number }
  ) => {
    const target = budgets.find(b => b.id === budgetId);
    if (!target || target.accountType !== 'loan') return;
    const existing = target.loanQuotas || [];
    const lastBalance =
      existing.length > 0
        ? existing[existing.length - 1].remainingBalance
        : Number(target.actualUsedAmount ?? target.creditLimit ?? 0);
    const nextRemaining = Math.max(0, Number((lastBalance - quotaInput.principalAmount).toFixed(2)));
    const newQuota: LoanQuota = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      quotaNumber: existing.length + 1,
      dueDate: (quotaInput.dueDate || new Date().toISOString().split('T')[0]).slice(0, 20),
      amount: quotaInput.amount,
      principalAmount: quotaInput.principalAmount,
      interestAmount: quotaInput.interestAmount,
      remainingBalance: nextRemaining,
      isPaid: false
    };
    const nextQuotas = [...existing, newQuota].slice(0, 600);
    const nextMonthlyQuota = target.monthlyQuota && target.monthlyQuota > 0 ? target.monthlyQuota : quotaInput.amount;
    const updatedBudget: Budget = stripUndefined({
      ...target,
      loanQuotas: nextQuotas,
      loanTermMonths: nextQuotas.length,
      monthlyQuota: nextMonthlyQuota,
      limit: nextMonthlyQuota > 0 ? nextMonthlyQuota : target.limit
    });
    try {
      await updateDoc(doc(db, 'budgets', budgetId), {
        loanQuotas: nextQuotas,
        loanTermMonths: nextQuotas.length,
        monthlyQuota: nextMonthlyQuota,
        limit: nextMonthlyQuota > 0 ? nextMonthlyQuota : target.limit
      });
      setBudgets(prev => prev.map(b => (b.id === budgetId ? updatedBudget : b)));
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_add_loan_quota'));
    }
  };

  const handleDeleteLoanQuota = async (budgetId: string, quotaId: string) => {
    const target = budgets.find(b => b.id === budgetId);
    if (!target || target.accountType !== 'loan' || !target.loanQuotas) return;
    const filtered = target.loanQuotas
      .filter(q => q.id !== quotaId)
      .map((q, idx) => ({ ...q, quotaNumber: idx + 1 }));
    const updatedBudget: Budget = stripUndefined({
      ...target,
      loanQuotas: filtered,
      loanTermMonths: filtered.length
    });
    try {
      await updateDoc(doc(db, 'budgets', budgetId), {
        loanQuotas: filtered,
        loanTermMonths: filtered.length
      });
      setBudgets(prev => prev.map(b => (b.id === budgetId ? updatedBudget : b)));
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_delete_loan_quota'));
    }
  };

  const handleGenerateLoanQuotas = async (budgetId: string) => {
    const target = budgets.find(b => b.id === budgetId);
    if (!target || target.accountType !== 'loan') return;
    const principal = Number(target.creditLimit || target.actualUsedAmount || target.limit || 0);
    const term = Number(target.loanTermMonths || 12);
    if (principal <= 0 || term <= 0) return;

    const generated = generateLoanQuotasSchedule({
      principal,
      annualApr: Number(target.apr || 0),
      termMonths: term,
      startDate: target.loanStartDate || new Date().toISOString().split('T')[0],
      ratePeriod: target.loanRatePeriod || 'annual',
      calcMethod: target.loanCalcMethod || 'amortized',
      customMonthlyQuota: target.monthlyQuota,
      existingQuotas: target.loanQuotas
    });

    const resolvedStartDate = (target.loanStartDate || new Date().toISOString().split('T')[0]).slice(0, 20);
    const resolvedLimit = generated.monthlyQuota > 0 ? generated.monthlyQuota : target.limit;
    const updatedBudget: Budget = stripUndefined({
      ...target,
      loanTermMonths: term,
      loanStartDate: resolvedStartDate,
      monthlyQuota: generated.monthlyQuota,
      limit: resolvedLimit,
      loanQuotas: generated.quotas
    });
    try {
      await updateDoc(doc(db, 'budgets', budgetId), {
        loanTermMonths: term,
        loanStartDate: resolvedStartDate,
        monthlyQuota: generated.monthlyQuota,
        limit: resolvedLimit,
        loanQuotas: generated.quotas
      });
      setBudgets(prev => prev.map(b => (b.id === budgetId ? updatedBudget : b)));
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_generate_loan_quotas'));
    }
  };

  const handleOpenRecordPayment = (b: Budget) => {
    if (b.accountType === 'credit_card') {
      handleOpenTransfer(undefined, b.id, undefined, t('default_pay_card_title', { name: b.name || b.category }));
      return;
    }
    if (b.accountType === 'loan') {
      if (b.loanQuotas && b.loanQuotas.length > 0) {
        const nextDue = b.loanQuotas.find(q => !q.isPaid) || b.loanQuotas[0];
        setPayLoanQuotaState({ loan: b, quota: nextDue });
        return;
      }
      handleOpenTransfer(undefined, b.id, undefined, t('default_pay_loan_principal_title', { name: b.name || b.category }));
      return;
    }
    const name = b.name || b.category;
    setDefaultTxType('expense');
    setNewTxTitle(t('default_payment_prefix', { name }));
    setNewTxCategory(b.category || 'Expense');
    setNewTxBudgetId(b.id);
    setNewTxIsLoanPayment(false);
    setNewTxDate(new Date().toISOString().split('T')[0]);
    setIsAddTxOpen(true);
  };

  const handleRecordCardOverdraftCharge = async (
    budgetId: string,
    amount: number,
    cycleKey?: string,
    clearOpeningBalance?: boolean
  ) => {
    if (!firebaseUser) return;
    const target = budgetsRef.current.find(b => b.id === budgetId);
    const cleanAmount = Math.max(0, Number((Number(amount) || 0).toFixed(2)));
    if (!target || target.accountType !== 'credit_card' || cleanAmount <= 0) return;

    const cutoffDay = parseDayOfMonth(target.cutoffDate);
    const dueDay = parseDayOfMonth(target.dueDate);
    const resolvedCycleKey =
      cycleKey && /^\d{4}-\d{2}$/.test(cycleKey)
        ? cycleKey
        : cutoffDay
        ? getActiveCreditCardCycleKey(cutoffDay)
        : getTodayIsoLocal().slice(0, 7);

    let txDate = getTodayIsoLocal();
    if (cutoffDay) {
      const ci = getCreditCardCycleForMonth(cutoffDay, dueDay, resolvedCycleKey);
      if (txDate < ci.startDate || txDate > ci.cutoffDate) {
        txDate = ci.cutoffDate;
      }
    }
    if (target.balanceAnchorDate && txDate < target.balanceAnchorDate) {
      txDate = target.balanceAnchorDate;
    }

    const id = `tx_od_${Date.now()}`;
    const newTx: Transaction = attachTxSharingMeta(
      {
        id,
        userId: firebaseUser.uid,
        title: t('default_card_overdraft_title', { card: target.name || target.category }),
        amount: cleanAmount,
        type: 'expense',
        category: 'Bank Fees',
        date: txDate.slice(0, 20),
        notes: t('default_card_overdraft_notes'),
        budgetId: target.id.slice(0, 50),
        statementCycle: resolvedCycleKey.slice(0, 20)
      },
      budgetsRef.current,
      true
    );

    try {
      await setDoc(doc(db, 'transactions', id), newTx);
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.CREATE, `transactions/${id}`, t('err_record_overdraft_failed'));
      return;
    }

    if (clearOpeningBalance) {
      try {
        await updateDoc(doc(db, 'budgets', target.id), { openingBalance: 0 });
        setBudgets(prev => prev.map(b => (b.id === target.id ? { ...b, openingBalance: 0 } : b)));
      } catch (err) {
        reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${target.id}`, t('err_clear_card_opening'));
      }
    }

    // Do NOT add cleanAmount to actualUsedAmount because the overdraft charge is already counted in usedBalance.
    setTransactions(prev => [newTx, ...prev].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
  };

  const handleDeleteBudget = async (id: string) => {
    if (!firebaseUser) return;
    const target = budgetsRef.current.find(b => b.id === id);
    if (target && !isBudgetOwnedByUser(target, firebaseUser.uid, firebaseUser.email)) {
      await handleLeaveSharedBudget(id);
      return;
    }
    try {
      await deleteDoc(doc(db, 'budgets', id));
      const remaining = budgetsRef.current
        .filter(b => b.id !== id)
        .map((b, idx) => ({ ...b, order: idx }));
      budgetsRef.current = remaining;
      setBudgets(remaining);
      if (remaining.length > 0) {
        await persistBudgetsOrder(remaining);
      }
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.DELETE, `budgets/${id}`, t('err_delete_budget_db'));
    }
  };

  const persistBudgetsOrder = async (orderedBudgets: Budget[]) => {
    if (firebaseUser) {
      try {
        localStorage.setItem(
          `seashore_budget_order_${firebaseUser.uid}`,
          JSON.stringify(orderedBudgets.map(b => b.id))
        );
      } catch {
        // ignore
      }
    }
    const ownedWithOrder = orderedBudgets
      .map((b, idx) => ({ b, idx }))
      .filter(({ b }) => isBudgetOwnedByUser(b, firebaseUser?.uid, firebaseUser?.email));
    if (ownedWithOrder.length === 0) return;

    try {
      const batch = writeBatch(db);
      ownedWithOrder.forEach(({ b, idx }) => {
        batch.update(doc(db, 'budgets', b.id), { order: idx });
      });
      await batch.commit();
    } catch (err) {
      console.warn('Batch budget order update failed, falling back to individual updates:', err);
      for (const { b, idx } of ownedWithOrder) {
        try {
          await updateDoc(doc(db, 'budgets', b.id), { order: idx });
        } catch (innerErr) {
          console.error('Failed to update budget order for', b.id, innerErr);
        }
      }
    }
  };

  const handleMoveBudgetToIndex = async (budgetId: string, targetIndex: number) => {
    const current = [...budgetsRef.current];
    const fromIndex = current.findIndex(b => b.id === budgetId);
    if (fromIndex === -1) return;
    const clampedTarget = Math.max(0, Math.min(current.length - 1, targetIndex));
    if (fromIndex === clampedTarget) return;

    const [moved] = current.splice(fromIndex, 1);
    current.splice(clampedTarget, 0, moved);

    const updatedWithOrder = current.map((b, idx) => ({ ...b, order: idx }));
    budgetsRef.current = updatedWithOrder;
    setBudgets(updatedWithOrder);

    await persistBudgetsOrder(updatedWithOrder);
  };

  const handleReorderBudget = async (budgetId: string, direction: 'up' | 'down') => {
    const current = budgetsRef.current;
    const index = current.findIndex(b => b.id === budgetId);
    if (index === -1) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= current.length) return;
    await handleMoveBudgetToIndex(budgetId, targetIndex);
  };

  // Credit Card Installments (Cuotas / Diferidos) inline update
  const handleUpdateCardInstallments = async (budgetId: string, nextInstallments: CardInstallment[]) => {
    const target = budgetsRef.current.find(b => b.id === budgetId);
    if (!target) return;
    const updatedBudget: Budget = stripUndefined({
      ...target,
      installments: nextInstallments
    });
    try {
      await updateDoc(doc(db, 'budgets', budgetId), { installments: nextInstallments });
      setBudgets(prev => prev.map(b => (b.id === budgetId ? updatedBudget : b)));
    } catch (err) {
      reportNonFatalFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_update_installments'));
    }
  };

  if (authLoading) {
    return (
      <div className="flex h-screen bg-[#F3F4F6] dark:bg-[#0B0B0D] text-[#0E0E11] dark:text-[#F4F4F6] items-center justify-center antialiased">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-[3px] border-[#B9CEE8] border-t-transparent rounded-full animate-spin" />
          <span className="text-xs text-[#6B7280] dark:text-[#8C8E96] font-medium">{t('app_loading_ledger')}</span>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="flex min-h-screen bg-[#F3F4F6] dark:bg-[#0B0B0D] text-[#0E0E11] dark:text-[#F4F4F6] antialiased items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-[#17171A] border border-black/[0.08] dark:border-white/[0.08] rounded-[24px] p-8 sm:p-10 text-center space-y-6 relative">
          {/* Quick EN | ES Language Switcher on Sign-In */}
          <div className="flex justify-end">
            <div
              className="inline-flex items-center p-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] text-[11px] font-semibold"
              role="group"
              aria-label={t('set_language_label')}
            >
              {(['en', 'es'] as const).map(lang => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLanguage(lang)}
                  className={`px-2.5 py-0.5 rounded-full transition cursor-pointer ${
                    language === lang
                      ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11]'
                      : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                  }`}
                >
                  {lang.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {/* Clean geometric architectural emblem (no AI / Google icons) */}
          <div className="mx-auto flex items-center justify-center">
            <svg width="56" height="40" viewBox="0 0 56 40" fill="none" aria-hidden="true">
              <circle cx="20" cy="20" r="15" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.75" />
              <circle cx="35" cy="20" r="15" fill="#B9CEE8" />
              <circle cx="35" cy="20" r="5" fill="#0E0E11" />
            </svg>
          </div>

          <div className="space-y-2">
            <span className="text-[11px] uppercase tracking-[0.12em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
              {t('app_signin_eyebrow')}
            </span>
            <h1 className="text-3xl font-semibold tracking-[-0.03em] text-[#0E0E11] dark:text-white">
              Balance &amp; Ledger
            </h1>
            <p className="text-xs text-[#6B7280] dark:text-[#8C8E96] leading-relaxed max-w-xs mx-auto">
              {t('app_signin_desc')}
            </p>
          </div>

          {authError && (
            <div className="bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 rounded-2xl p-3.5 text-[11px] text-left leading-relaxed">
              {authError}
            </div>
          )}

          <button
            onClick={handleGoogleSignIn}
            disabled={isLoggingIn}
            className="w-full bg-[#0E0E11] hover:bg-black dark:bg-[#B9CEE8] dark:hover:bg-[#CADCF2] disabled:opacity-50 text-white dark:text-[#0E0E11] font-semibold py-3 rounded-full text-xs transition flex items-center justify-center gap-2 bento-press cursor-pointer"
          >
            {isLoggingIn ? (
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : (
              <KeyRound className="w-4 h-4" />
            )}
            <span>{isLoggingIn ? t('app_signing_in') : t('app_signin_cta')}</span>
          </button>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: 'dashboard' | 'stats' | 'budgets' | 'transactions' | 'settings'; label: string }> = [
    { id: 'dashboard', label: t('nav_overview') },
    { id: 'stats', label: t('nav_monthly_stats') },
    { id: 'budgets', label: t('nav_accounts') },
    { id: 'transactions', label: t('nav_transactions') },
    { id: 'settings', label: t('nav_settings') }
  ];

  const openNewTransaction = (type: 'income' | 'expense') => {
    setDefaultTxType(type);
    setNewTxBudgetId('');
    setNewTxIsLoanPayment(false);
    setNewTxTitle('');
    setNewTxCategory('');
    setNewTxDate(new Date().toISOString().split('T')[0]);
    setIsAddTxOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#F3F4F6] dark:bg-[#0B0B0D] text-[#0E0E11] dark:text-[#F4F4F6] antialiased flex flex-col">
      {/* SINGLE-LINE TOP NAVIGATION BAR */}
      <header className="sticky top-0 z-30 bg-[#F3F4F6]/95 dark:bg-[#0B0B0D]/95 backdrop-blur-md border-b border-black/[0.07] dark:border-white/[0.08]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Geometric Dual-Ring Logo + Horizontal Text Nav */}
          <div className="flex items-center gap-8 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="flex items-center gap-2.5 shrink-0 group cursor-pointer"
              title={t('header_logo_title')}
            >
              <svg width="34" height="24" viewBox="0 0 34 24" fill="none" aria-hidden="true">
                <circle
                  cx="11"
                  cy="12"
                  r="9.25"
                  className="stroke-[#0E0E11]/45 dark:stroke-white/45"
                  strokeWidth="1.5"
                />
                <circle cx="22" cy="12" r="9.5" fill="#B9CEE8" />
                <circle cx="22" cy="12" r="3" fill="#0E0E11" />
              </svg>
              <span className="text-sm font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white hidden sm:inline">
                {t('header_brand_short')}
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-6">
              {navItems.map(item => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`text-[13px] whitespace-nowrap transition cursor-pointer relative py-1 ${
                      isActive
                        ? 'text-[#0E0E11] dark:text-white font-semibold'
                        : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white font-medium'
                    }`}
                  >
                    {item.label}
                    {isActive && (
                      <span className="absolute left-0 right-0 -bottom-[19px] h-[2px] bg-[#0E0E11] dark:bg-[#B9CEE8] rounded-full" />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Month Scope, Language Toggle, Theme Toggle, Profile */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex items-center gap-1.5 bg-white dark:bg-[#17171A] border border-black/[0.08] dark:border-white/[0.1] rounded-full px-3 py-1.5 text-xs whitespace-nowrap">
              <Calendar className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#8C8E96] shrink-0" />
              <select
                value={globalSelectedMonth}
                onChange={e => setGlobalSelectedMonth(e.target.value)}
                aria-label={t('header_filter_month')}
                className="bg-transparent text-[#0E0E11] dark:text-white focus:outline-none cursor-pointer font-medium tabular-nums text-xs"
              >
                <option value="All" className="bg-white dark:bg-[#17171A] text-[#0E0E11] dark:text-white">{t('header_all_months')}</option>
                {allMonthsList.map(m => (
                  <option key={m.key} value={m.key} className="bg-white dark:bg-[#17171A] text-[#0E0E11] dark:text-white">
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              className="flex items-center p-0.5 rounded-full bg-white dark:bg-[#17171A] border border-black/[0.08] dark:border-white/[0.1] text-[10px] font-semibold shrink-0"
              role="group"
              aria-label={t('set_language_label')}
            >
              {(['en', 'es'] as const).map(lang => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLanguage(lang)}
                  title={lang === 'en' ? t('common_switch_to_en') : t('common_switch_to_es')}
                  className={`px-2 py-1 rounded-full transition cursor-pointer ${
                    language === lang
                      ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11]'
                      : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                  }`}
                >
                  {lang.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setTheme(prev => (prev === 'light' ? 'dark' : 'light'))}
              title={theme === 'light' ? t('header_switch_dark') : t('header_switch_light')}
              aria-label={theme === 'light' ? t('header_switch_dark') : t('header_switch_light')}
              className="w-8 h-8 rounded-full bg-white hover:bg-black/[0.04] dark:bg-[#17171A] dark:hover:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.1] flex items-center justify-center text-[#0E0E11] dark:text-white transition bento-press cursor-pointer shrink-0"
            >
              {theme === 'light' ? (
                <Moon className="w-3.5 h-3.5 text-[#4B5563]" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-[#B9CEE8]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer"
              title={t('nav_settings')}
            >
              <span className="w-7 h-7 rounded-full bg-[#0E0E11] text-white dark:bg-white dark:text-[#0E0E11] flex items-center justify-center text-xs font-bold shrink-0">
                {(currentUserProfile?.name || firebaseUser?.displayName || 'U').slice(0, 1).toUpperCase()}
              </span>
              <span className="text-xs font-medium text-[#0E0E11] dark:text-[#F4F4F6] hidden sm:inline max-w-[110px] truncate">
                {currentUserProfile?.name || firebaseUser?.displayName || t('header_account_fallback')}
              </span>
              <ChevronDown className="w-3 h-3 text-[#6B7280] dark:text-[#8C8E96] hidden sm:inline" />
            </button>
          </div>
        </div>

        {/* Mobile Compact Nav */}
        <div className="flex md:hidden items-center gap-1.5 overflow-x-auto px-4 pb-2.5 scrollbar-thin">
          {navItems.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1 rounded-full text-xs font-medium shrink-0 transition ${
                activeTab === item.id
                  ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11]'
                  : 'text-[#6B7280] dark:text-[#8C8E96] border border-black/[0.08] dark:border-white/[0.08]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* NON-FATAL ERROR BANNER */}
      {appError && (
        <div
          role="alert"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] max-w-lg w-[calc(100%-2rem)] bg-rose-600 text-white px-4 py-3 rounded-2xl shadow-xl flex items-start justify-between gap-3 text-xs"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="leading-relaxed break-words">{appError}</span>
          </div>
          <button
            type="button"
            onClick={() => setAppError(null)}
            aria-label={t('header_dismiss_error')}
            className="p-0.5 rounded-full hover:bg-white/20 transition shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* MAIN CONTENT SHELL */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
        {/* EDITORIAL SUB-HEADER ROW */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-[32px] font-semibold tracking-[-0.03em] text-[#0E0E11] dark:text-white leading-tight">
              {activeTab === 'dashboard' && t('page_title_dashboard')}
              {activeTab === 'stats' && t('page_title_stats')}
              {activeTab === 'budgets' && t('page_title_budgets')}
              {activeTab === 'transactions' && t('page_title_transactions')}
              {activeTab === 'settings' && t('page_title_settings')}
            </h1>
            <p className="text-xs text-[#6B7280] dark:text-[#8C8E96] tabular-nums">
              {selectedMonthName}
              {' · '}{t('header_inflows')} {currencySymbol}{selectedMonthStats.income.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              {' · '}{t('header_outflows')} {currencySymbol}{selectedMonthStats.expense.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </p>
          </div>

          {/* Crisp Outline Action Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openNewTransaction('expense')}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 bento-press cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> {t('common_expense')}
            </button>

            <button
              type="button"
              onClick={() => openNewTransaction('income')}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 bento-press cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> {t('common_income')}
            </button>

            {budgets.length >= 2 && (
              <button
                type="button"
                onClick={() => handleOpenTransfer()}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 bento-press cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" /> {t('common_transfer')}
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsUploadStatementOpen(true)}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/[0.14] dark:border-white/[0.16] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition flex items-center gap-1.5 bento-press cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" /> {t('header_import_statement_btn')}
            </button>
          </div>
        </div>

        {/* ROUTED PAGES */}
        <div>
          {activeTab === 'dashboard' && (
            <DashboardPage
              transactions={displayTransactions}
              allTransactions={transactions}
              budgets={budgets}
              chartMode={chartMode}
              setChartMode={setChartMode}
              breakdownMode={breakdownMode}
              setBreakdownMode={setBreakdownMode}
              monthlyChartData={monthlyChartData}
              breakdownData={breakdownData}
              totalIncome={totalIncome}
              totalExpense={totalExpense}
              currencySymbol={currencySymbol}
              currencyCode={baseCurrencyCode}
              fxRateUsdToDop={fxRateUsdToDop}
              colors={COLORS}
              selectedMonth={globalSelectedMonth}
              onOpenAddTx={(type, datePrefill) => {
                setDefaultTxType(type);
                setNewTxBudgetId('');
                setNewTxIsLoanPayment(false);
                setNewTxTitle('');
                setNewTxCategory('');
                setNewTxDate(datePrefill || new Date().toISOString().split('T')[0]);
                setIsAddTxOpen(true);
              }}
              onOpenEditTx={handleOpenEditTx}
              onDeleteTx={handleDeleteTx}
              onOpenAddBudget={() => setIsAddBudgetOpen(true)}
              onNavigateBudgets={() => setActiveTab('budgets')}
              onNavigateTransactions={() => setActiveTab('transactions')}
              onOpenLinkTransfer={(tx) => setLinkTransferState({ primary: tx, partner: null })}
            />
          )}

          {activeTab === 'stats' && (
            <MonthlyStatsPage
              statsQuarterFilter={statsQuarterFilter}
              setStatsQuarterFilter={setStatsQuarterFilter}
              filteredMonthsStats={filteredMonthsStats}
              currencySymbol={currencySymbol}
              selectedMonth={globalSelectedMonth}
              onSelectMonth={setGlobalSelectedMonth}
            />
          )}

          {activeTab === 'budgets' && (
            <BudgetsPage
              budgets={budgets}
              transactions={displayTransactions}
              allTransactions={transactions}
              currencySymbol={currencySymbol}
              selectedMonth={globalSelectedMonth}
              currentUserUid={firebaseUser?.uid}
              currentUserEmail={currentUserProfile?.email || firebaseUser?.email || ''}
              onOpenAddBudget={() => setIsAddBudgetOpen(true)}
              onOpenEditBudget={setEditingBudget}
              onDeleteBudget={handleDeleteBudget}
              onLeaveSharedBudget={handleLeaveSharedBudget}
              onToggleItemPaid={handleToggleBudgetItemPaid}
              onOpenRecordPayment={handleOpenRecordPayment}
              onOpenTransfer={handleOpenTransfer}
              onOpenPayLoanQuota={(loan, quota) => setPayLoanQuotaState({ loan, quota })}
              onToggleLoanQuotaPaid={handleToggleLoanQuotaPaid}
              onReconcileLoanPayments={handleReconcileLoanPayments}
              onAddLoanQuota={handleAddLoanQuota}
              onDeleteLoanQuota={handleDeleteLoanQuota}
              onGenerateLoanQuotas={handleGenerateLoanQuotas}
              onReorderBudget={handleReorderBudget}
              onReorderBudgetToIndex={handleMoveBudgetToIndex}
              onUpdateCardInstallments={handleUpdateCardInstallments}
              onRecordCardOverdraftCharge={handleRecordCardOverdraftCharge}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsPage
              transactions={transactions}
              budgets={budgets}
              currencySymbol={currencySymbol}
              selectedMonth={globalSelectedMonth}
              onSelectMonth={setGlobalSelectedMonth}
              onOpenAddTx={(type) => {
                setDefaultTxType(type);
                setNewTxBudgetId('');
                setNewTxIsLoanPayment(false);
                setNewTxTitle('');
                setNewTxCategory('');
                setNewTxDate(new Date().toISOString().split('T')[0]);
                setIsAddTxOpen(true);
              }}
              onOpenUploadStatement={() => setIsUploadStatementOpen(true)}
              onOpenTransfer={() => handleOpenTransfer()}
              onOpenEditTx={handleOpenEditTx}
              onDeleteTx={handleDeleteTx}
              onOpenLinkTransfer={(primary, partner) => setLinkTransferState({ primary, partner: partner || null })}
              onOpenAutoLinkTransfers={() => setIsAutoLinkOpen(true)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsPage
              currentUserProfile={currentUserProfile}
              setCurrentUserProfile={setCurrentUserProfile}
              firebaseUser={firebaseUser}
              db={db}
              currencies={CURRENCIES}
              onSignOut={handleSignOut}
              onDeleteAccount={handleDeleteAccountAndData}
              transactionsCount={transactions.length}
              budgetsCount={budgets.length}
              theme={theme}
              setTheme={setTheme}
            />
          )}
        </div>
      </main>

      {/* MODALS */}
      <AddTransactionModal
        isOpen={isAddTxOpen}
        onClose={() => setIsAddTxOpen(false)}
        defaultType={defaultTxType}
        budgets={budgets}
        availableCategories={availableCategories}
        currencySymbol={currencySymbol}
        prefillDate={newTxDate}
        prefillBudgetId={newTxBudgetId}
        prefillIsLoanPayment={newTxIsLoanPayment}
        prefillTitle={newTxTitle}
        prefillCategory={newTxCategory}
        onSave={async (txData) => {
          if (!firebaseUser) return;
          const id = 'tx_' + Date.now();
          const latestBudgets = await ensureBudgetsForCategories(
            { [(txData.category || 'Other').slice(0, 50)]: txData.type === 'expense' ? Math.abs(Number(txData.amount) || 0) : 0 },
            budgets
          );
          const newTx: Transaction = attachTxSharingMeta(
            {
              id,
              userId: firebaseUser.uid,
              title: txData.title.slice(0, 200),
              amount: Math.abs(Number(txData.amount) || 0),
              type: txData.type,
              category: (txData.category || 'Other').slice(0, 50),
              date: (txData.date || new Date().toISOString().split('T')[0]).slice(0, 20),
              notes: (txData.notes || '').slice(0, 500),
              ...(txData.budgetId ? { budgetId: txData.budgetId.slice(0, 50) } : {}),
              ...(txData.statementCycle ? { statementCycle: txData.statementCycle.slice(0, 20) } : {}),
              ...(txData.alreadyIncludedInAnchor ? { alreadyIncludedInAnchor: true } : {}),
              isLoanPayment: Boolean(txData.isLoanPayment)
            },
            latestBudgets,
            true
          );
          const { enrichedTx, nextBudgets, touchedIds } = applySingleTxInMemory(newTx, latestBudgets);
          try {
            await setDoc(doc(db, 'transactions', id), stripUndefined(enrichedTx));
          } catch (err) {
            reportAndThrowFirestoreError(err, OperationType.CREATE, `transactions/${id}`, t('err_save_tx'));
          }
          if (touchedIds.length > 0) {
            await persistTouchedBudgets(touchedIds, nextBudgets);
          }
          setTransactions(prev => [enrichedTx, ...prev].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
        }}
        onSaveTransfer={handleCreateTransfer}
      />

      <EditTransactionModal
        tx={editingTx}
        onClose={() => setEditingTx(null)}
        budgets={budgets}
        availableCategories={availableCategories}
        currencySymbol={currencySymbol}
        onOpenLinkTransfer={(tx) => setLinkTransferState({ primary: tx, partner: null })}
        onDelete={handleDeleteTx}
        onSave={async (txId, updated) => {
          if (!firebaseUser || !editingTx) return;
          const isTransferTx = Boolean(
            updated.isTransfer && updated.budgetId && updated.transferToBudgetId && updated.budgetId !== updated.transferToBudgetId
          );
          const targetBudget = isTransferTx && updated.transferToBudgetId ? budgets.find(b => b.id === updated.transferToBudgetId) : undefined;
          const isDebtPay = Boolean(
            updated.isLoanPayment ||
            (isTransferTx && targetBudget && (targetBudget.accountType === 'loan' || targetBudget.accountType === 'credit_card'))
          );
          const nextCat = (updated.category || (isTransferTx ? (isDebtPay ? 'Debt Payment' : 'Transfer') : editingTx.category)).slice(0, 50);
          const nextAmt = updated.amount !== undefined ? Math.abs(Number(updated.amount) || 0) : editingTx.amount;
          const nextType = isTransferTx ? 'expense' : (updated.type || editingTx.type);
          const latestBudgets = isTransferTx
            ? budgets
            : await ensureBudgetsForCategories(
                { [nextCat]: nextType === 'expense' ? nextAmt : 0 },
                budgets
              );
          const updatedTx: Transaction = attachTxSharingMeta(
            {
              ...editingTx,
              ...updated,
              id: txId,
              userId: editingTx.userId || firebaseUser.uid,
              title: (updated.title || editingTx.title).slice(0, 200),
              amount: nextAmt,
              type: nextType,
              category: nextCat,
              date: (updated.date || editingTx.date).slice(0, 20),
              notes: (updated.notes !== undefined ? updated.notes : editingTx.notes || '').slice(0, 500),
              budgetId: updated.budgetId ? updated.budgetId.slice(0, 50) : undefined,
              isLoanPayment: isDebtPay,
              isTransfer: isTransferTx,
              transferToBudgetId: isTransferTx && updated.transferToBudgetId ? updated.transferToBudgetId.slice(0, 50) : undefined,
              statementCycle:
                updated.statementCycle !== undefined
                  ? updated.statementCycle
                    ? updated.statementCycle.slice(0, 20)
                    : undefined
                  : editingTx.statementCycle,
              alreadyIncludedInAnchor:
                updated.alreadyIncludedInAnchor !== undefined
                  ? Boolean(updated.alreadyIncludedInAnchor)
                  : editingTx.alreadyIncludedInAnchor
            },
            latestBudgets,
            false,
            Boolean(editingTx.sharedWithEmails && editingTx.sharedWithEmails.length > 0)
          );
          const reverted = revertSingleTxInMemory(editingTx, latestBudgets, transactionsRef.current);
          const txsWithoutEditing = transactionsRef.current.filter(t => t.id !== editingTx.id);
          const applied = applySingleTxInMemory(updatedTx, reverted.nextBudgets, txsWithoutEditing);
          const allTouched = Array.from(new Set([...reverted.touchedIds, ...applied.touchedIds]));
          try {
            await updateDoc(doc(db, 'transactions', txId), buildTxUpdatePatch(editingTx, applied.enrichedTx));
          } catch (err) {
            reportAndThrowFirestoreError(err, OperationType.UPDATE, `transactions/${txId}`, t('err_update_tx_failed'));
          }
          if (allTouched.length > 0) {
            await persistTouchedBudgets(allTouched, applied.nextBudgets);
          }
          setTransactions(prev =>
            prev.map(t => (t.id === txId ? applied.enrichedTx : t)).sort((a, b) => (b.date || '').localeCompare(a.date || ''))
          );
          setEditingTx(null);
        }}
      />

      <AddBudgetModal
        isOpen={isAddBudgetOpen}
        onClose={() => setIsAddBudgetOpen(false)}
        availableCategories={availableCategories}
        currencySymbol={currencySymbol}
        colors={COLORS}
        currentUserEmail={currentUserProfile?.email || firebaseUser?.email || ''}
        onSave={async (data) => {
          if (!firebaseUser) return;
          const id = 'b_' + Date.now();
          const catVal = data.category.trim().slice(0, 50);
          const myEmail = normalizeEmail(currentUserProfile?.email || firebaseUser.email);
          const myName = (currentUserProfile?.name || firebaseUser.displayName || myEmail || '').slice(0, 100);
          const cleanSharedEmails = dedupeEmails(data.sharedWithEmails || [], 15).filter(e => e !== myEmail);
          const newBudget: Budget = stripUndefined({
            id,
            userId: firebaseUser.uid,
            ...(myEmail ? { ownerEmail: myEmail } : {}),
            ...(myName ? { ownerName: myName } : {}),
            ...(cleanSharedEmails.length > 0 ? { sharedWithEmails: cleanSharedEmails } : {}),
            name: catVal,
            category: catVal,
            description: (data.description || '').trim().slice(0, 500),
            limit: Number(data.limit) || 0,
            color: data.color || COLORS[0],
            accountType: data.accountType,
            creditLimit: data.creditLimit,
            actualUsedAmount:
              data.accountType === 'loan'
                ? Number(data.creditLimit || data.limit || 0)
                : data.actualUsedAmount,
            accountBalance: data.accountBalance,
            openingBalance: data.openingBalance,
            ...(data.accountType === 'bank_account' || data.accountType === 'debit_account'
              ? { balanceAnchorDate: getTodayIsoLocal() }
              : {}),
            apr: data.apr,
            overdraftPercentage: data.overdraftPercentage,
            loanTermMonths: data.loanTermMonths,
            loanStartDate: data.loanStartDate,
            loanCalcMethod: data.loanCalcMethod,
            loanRatePeriod: data.loanRatePeriod,
            monthlyQuota: data.accountType === 'loan' ? data.limit : undefined,
            loanQuotas: data.loanQuotas,
            items: data.accountType === 'standard' ? (data.items || []) : [],
            extraExpenses: data.accountType === 'standard' ? (data.extraExpenses || 0) : 0,
            order:
              budgetsRef.current.reduce((m, b) => Math.max(m, typeof b.order === 'number' ? b.order : -1), -1) + 1,
            ...(data.accountType === 'credit_card'
              ? {
                  ...(data.balanceAnchorDate && /^\d{4}-\d{2}-\d{2}$/.test(data.balanceAnchorDate.trim().slice(0, 10))
                    ? { balanceAnchorDate: data.balanceAnchorDate.trim().slice(0, 20) }
                    : {}),
                  ...(data.cutoffDate ? { cutoffDate: data.cutoffDate.trim().slice(0, 40) } : {}),
                  ...(data.dueDate ? { dueDate: data.dueDate.trim().slice(0, 40) } : {}),
                  ...(data.softCap && data.softCap > 0 ? { softCap: Number(data.softCap) } : {}),
                  ...(data.softCapUsd && data.softCapUsd > 0 ? { softCapUsd: Number(data.softCapUsd) } : {}),
                  ...(data.installments && data.installments.length > 0 ? { installments: data.installments } : {})
                }
              : {})
          });
          try {
            await setDoc(doc(db, 'budgets', id), newBudget);
            setBudgets(prev => [
              ...prev.filter(
                b => !(isBudgetOwnedByUser(b, firebaseUser.uid, myEmail) && (b.category || b.name || '').toLowerCase() === catVal.toLowerCase())
              ),
              newBudget
            ]);
          } catch (err) {
            reportAndThrowFirestoreError(err, OperationType.CREATE, `budgets/${id}`, t('err_create_budget'));
          }
        }}
      />

      <EditBudgetModal
        budget={editingBudget}
        transactions={transactions}
        onClose={() => setEditingBudget(null)}
        availableCategories={availableCategories}
        currencySymbol={currencySymbol}
        colors={COLORS}
        currentUserUid={firebaseUser?.uid}
        currentUserEmail={currentUserProfile?.email || firebaseUser?.email || ''}
        onLeaveSharedBudget={handleLeaveSharedBudget}
        onSave={async (budgetId, updated) => {
          if (!firebaseUser || !editingBudget) return;
          const myEmail = normalizeEmail(currentUserProfile?.email || firebaseUser.email);
          const isOwner = isBudgetOwnedByUser(editingBudget, firebaseUser.uid, myEmail);

          if (!isOwner) {
            // Collaborators may update balances, checklist items, loan quotas, or installments only
            const nextType = editingBudget.accountType || 'standard';
            const patch = stripUndefined({
              ...(nextType === 'bank_account' || nextType === 'debit_account'
                ? {
                    accountBalance: updated.accountBalance ?? editingBudget.accountBalance ?? 0,
                    openingBalance: updated.openingBalance ?? editingBudget.openingBalance ?? 0
                  }
                : {}),
              ...(nextType === 'credit_card'
                ? {
                    actualUsedAmount: updated.actualUsedAmount ?? editingBudget.actualUsedAmount ?? 0,
                    ...(updated.openingBalance !== undefined ? { openingBalance: updated.openingBalance } : {}),
                    ...(updated.installments !== undefined ? { installments: updated.installments } : {})
                  }
                : {}),
              ...(nextType === 'loan'
                ? {
                    actualUsedAmount: updated.actualUsedAmount ?? editingBudget.actualUsedAmount ?? 0,
                    ...(updated.loanTermMonths !== undefined ? { loanTermMonths: updated.loanTermMonths } : {}),
                    ...(updated.loanStartDate !== undefined ? { loanStartDate: updated.loanStartDate } : {}),
                    ...(updated.monthlyQuota !== undefined ? { monthlyQuota: updated.monthlyQuota } : {}),
                    ...(updated.limit !== undefined ? { limit: updated.limit } : {}),
                    ...(updated.loanQuotas !== undefined ? { loanQuotas: updated.loanQuotas } : {})
                  }
                : {}),
              ...(nextType === 'standard'
                ? {
                    items: updated.items ?? editingBudget.items ?? []
                  }
                : {})
            });
            const mergedCollabBudget: Budget = stripUndefined({ ...editingBudget, ...patch });
            try {
              if (Object.keys(patch).length > 0) {
                await updateDoc(doc(db, 'budgets', budgetId), patch);
              }
              setBudgets(prev => prev.map(b => (b.id === budgetId ? mergedCollabBudget : b)));
              setEditingBudget(null);
            } catch (err) {
              reportAndThrowFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_save_shared_budget'));
            }
            return;
          }

          const nextAccountType = updated.accountType || editingBudget.accountType || 'standard';
          const catVal = (updated.category || editingBudget.category).trim().slice(0, 50);
          const isLiquid = nextAccountType === 'bank_account' || nextAccountType === 'debit_account';
          const isCredit = nextAccountType === 'credit_card';
          const isLoan = nextAccountType === 'loan';
          const isStandard = !isLiquid && !isCredit && !isLoan;
          const myName = (currentUserProfile?.name || firebaseUser.displayName || myEmail || '').slice(0, 100);
          const nextSharedEmails =
            updated.sharedWithEmails !== undefined
              ? dedupeEmails(updated.sharedWithEmails, 15).filter(e => e !== myEmail)
              : dedupeEmails(editingBudget.sharedWithEmails || [], 15).filter(e => e !== myEmail);
          const hadPrevSharing = Boolean(editingBudget.sharedWithEmails && editingBudget.sharedWithEmails.length > 0);
          const sharingChanged = !areStringArraysEqualSet(editingBudget.sharedWithEmails, nextSharedEmails);

          const updatedBudget: Budget = stripUndefined({
            id: budgetId,
            userId: editingBudget.userId,
            ...(myEmail ? { ownerEmail: editingBudget.ownerEmail || myEmail } : {}),
            ...(myName ? { ownerName: editingBudget.ownerName || myName } : {}),
            ...(nextSharedEmails.length > 0
              ? { sharedWithEmails: nextSharedEmails }
              : hadPrevSharing
              ? { sharedWithEmails: [] }
              : {}),
            name: catVal,
            category: catVal,
            description: (updated.description !== undefined ? updated.description : editingBudget.description || '').slice(0, 500),
            limit: updated.limit !== undefined ? updated.limit : editingBudget.limit,
            color: updated.color || editingBudget.color || COLORS[0],
            accountType: nextAccountType,
            order:
              typeof editingBudget.order === 'number'
                ? editingBudget.order
                : Math.max(0, budgetsRef.current.findIndex(b => b.id === budgetId)),
            extraExpenses: isStandard ? (updated.extraExpenses || 0) : 0,
            items: isStandard ? (updated.items || []) : [],
            ...(isLiquid
              ? {
                  accountBalance: updated.accountBalance ?? 0,
                  openingBalance: updated.openingBalance ?? 0,
                  balanceAnchorDate:
                    updated.balanceAnchorDate && /^\d{4}-\d{2}-\d{2}$/.test(updated.balanceAnchorDate.trim().slice(0, 10))
                      ? updated.balanceAnchorDate.trim().slice(0, 10)
                      : editingBudget.balanceAnchorDate || getTodayIsoLocal(),
                  ...(nextAccountType === 'bank_account' && updated.apr !== undefined ? { apr: updated.apr } : {})
                }
              : {}),
            ...(isCredit
              ? {
                  apr: updated.apr ?? 0,
                  creditLimit: updated.creditLimit ?? 0,
                  overdraftPercentage: updated.overdraftPercentage ?? 0,
                  actualUsedAmount: updated.actualUsedAmount ?? editingBudget.actualUsedAmount ?? 0,
                  ...(updated.openingBalance !== undefined ? { openingBalance: updated.openingBalance } : {}),
                  ...(updated.balanceAnchorDate && /^\d{4}-\d{2}-\d{2}$/.test(updated.balanceAnchorDate.trim().slice(0, 10))
                    ? { balanceAnchorDate: updated.balanceAnchorDate.trim().slice(0, 20) }
                    : {}),
                  ...(updated.cutoffDate ? { cutoffDate: updated.cutoffDate.trim().slice(0, 40) } : {}),
                  ...(updated.dueDate ? { dueDate: updated.dueDate.trim().slice(0, 40) } : {}),
                  ...(updated.trackingStartCycle && /^\d{4}-\d{2}$/.test(updated.trackingStartCycle.trim())
                    ? { trackingStartCycle: updated.trackingStartCycle.trim().slice(0, 20) }
                    : {}),
                  ...(updated.softCap !== undefined && updated.softCap > 0 ? { softCap: Number(updated.softCap) } : {}),
                  ...(updated.softCapUsd !== undefined && updated.softCapUsd > 0 ? { softCapUsd: Number(updated.softCapUsd) } : {}),
                  ...(updated.installments !== undefined
                    ? { installments: updated.installments }
                    : editingBudget.installments
                    ? { installments: editingBudget.installments }
                    : {})
                }
              : {}),
            ...(isLoan
              ? {
                  apr: updated.apr ?? 0,
                  creditLimit: updated.creditLimit ?? 0,
                  overdraftPercentage: 0,
                  actualUsedAmount: updated.actualUsedAmount ?? editingBudget.actualUsedAmount ?? updated.creditLimit ?? 0,
                  loanTermMonths: updated.loanTermMonths,
                  loanStartDate: updated.loanStartDate,
                  loanCalcMethod: updated.loanCalcMethod,
                  loanRatePeriod: updated.loanRatePeriod,
                  monthlyQuota: updated.monthlyQuota,
                  loanQuotas: updated.loanQuotas
                }
              : {})
          });

          try {
            await updateDoc(doc(db, 'budgets', budgetId), buildBudgetOwnerUpdatePatch(editingBudget, updatedBudget));
            const nextBudgetsList = budgetsRef.current.map(b => (b.id === budgetId ? updatedBudget : b));
            setBudgets(nextBudgetsList);
            if (sharingChanged || nextSharedEmails.length > 0) {
              await syncTransactionsForBudgetSharing(budgetId, nextBudgetsList);
            }
            setEditingBudget(null);
          } catch (err) {
            reportAndThrowFirestoreError(err, OperationType.UPDATE, `budgets/${budgetId}`, t('err_save_budget'));
          }
        }}
      />

      <TransferModal
        isOpen={isTransferOpen}
        onClose={() => {
          setIsTransferOpen(false);
          setTransferInitialFromId(undefined);
          setTransferInitialToId(undefined);
          setTransferInitialAmount(undefined);
          setTransferInitialTitle(undefined);
        }}
        budgets={budgets}
        currencySymbol={currencySymbol}
        initialFromId={transferInitialFromId}
        initialToId={transferInitialToId}
        initialAmount={transferInitialAmount}
        initialTitle={transferInitialTitle}
        onSave={handleCreateTransfer}
      />

      <PayLoanQuotaModal
        isOpen={Boolean(payLoanQuotaState)}
        onClose={() => setPayLoanQuotaState(null)}
        loan={payLoanQuotaState?.loan || null}
        quota={payLoanQuotaState?.quota || null}
        budgets={budgets}
        currencySymbol={currencySymbol}
        onConfirmPay={handlePayLoanQuota}
      />

      <LinkTransferModal
        isOpen={Boolean(linkTransferState)}
        primaryTx={linkTransferState?.primary || null}
        initialPartnerTx={linkTransferState?.partner || null}
        onClose={() => setLinkTransferState(null)}
        budgets={budgets}
        transactions={transactions}
        currencySymbol={currencySymbol}
        onConfirmLink={handleConfirmLinkTransfer}
      />

      <AutoLinkTransfersModal
        isOpen={isAutoLinkOpen}
        onClose={() => setIsAutoLinkOpen(false)}
        budgets={budgets}
        transactions={transactions}
        currencySymbol={currencySymbol}
        onAttachPairs={handleBatchLinkTransfers}
      />

      <StatementUploadModal
        isOpen={isUploadStatementOpen}
        onClose={() => setIsUploadStatementOpen(false)}
        budgets={budgets}
        existingTransactions={transactions}
        availableCategories={availableCategories}
        currencyCode={baseCurrencyCode}
        currencySymbol={currencySymbol}
        fxRateUsdToDop={fxRateUsdToDop}
        onImportTransactions={handleImportStatementTransactions}
        onOpenCreateBudget={() => setIsAddBudgetOpen(true)}
      />
    </div>
  );
}
