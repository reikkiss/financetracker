import React, { useState } from 'react';
import { ShieldCheck, LogOut, Save, Sun, Moon, Trash2, AlertTriangle, Languages } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { useTranslation } from '../i18n/LanguageContext';

interface SettingsPageProps {
  currentUserProfile: any;
  setCurrentUserProfile: (profile: any) => void;
  firebaseUser: any;
  db: any;
  currencies: Record<string, string>;
  onSignOut: () => void;
  onDeleteAccount?: () => Promise<void>;
  transactionsCount?: number;
  budgetsCount?: number;
  theme?: 'light' | 'dark';
  setTheme?: (theme: 'light' | 'dark') => void;
}

export default function SettingsPage({
  currentUserProfile,
  setCurrentUserProfile,
  firebaseUser,
  db,
  currencies,
  onSignOut,
  onDeleteAccount,
  transactionsCount = 0,
  budgetsCount = 0,
  theme = 'dark',
  setTheme
}: SettingsPageProps) {
  const { t, language, setLanguage } = useTranslation();
  const [name, setName] = useState(currentUserProfile?.name || firebaseUser?.displayName || '');
  const [avatar, setAvatar] = useState(currentUserProfile?.avatar || 'BL');
  const [currency, setCurrency] = useState(currentUserProfile?.currency || 'USD');
  const [fxRateInput, setFxRateInput] = useState(String(currentUserProfile?.fxRateUsdToDop || 60.5));
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    setSuccessMsg('');
    setErrorMsg(null);
    try {
      const userRef = doc(db, 'users', firebaseUser.uid);
      const parsedFx = parseFloat(fxRateInput);
      const updated = {
        name: (name.trim() || 'Finance User').slice(0, 100),
        avatar: (avatar.trim() || 'BL').slice(0, 10),
        currency: (currency || 'USD').slice(0, 5),
        fxRateUsdToDop: !isNaN(parsedFx) && parsedFx > 0 ? Number(parsedFx.toFixed(2)) : 60.5
      };
      await updateDoc(userRef, updated);
      setCurrentUserProfile({ ...currentUserProfile, ...updated });
      setSuccessMsg(t('set_profile_saved'));
    } catch (err: any) {
      console.error('Error updating profile:', err);
      setErrorMsg(err?.message || t('set_save_err'));
    } finally {
      setSaving(false);
    }
  };

  const deleteKeyword = t('set_delete_keyword');
  const isDeleteConfirmed =
    deleteConfirmText.trim().toUpperCase() === 'DELETE' ||
    deleteConfirmText.trim().toUpperCase() === 'ELIMINAR';

  return (
    <div className="space-y-6 max-w-2xl pb-12">
      <div>
        <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
          {t('set_eyebrow')}
        </span>
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white">
          {t('set_heading')}
        </h2>
      </div>

      <div className="bento-card p-6 space-y-6">
        {successMsg && (
          <div className="bg-[#B9CEE8]/20 border border-[#B9CEE8]/45 text-[#0E0E11] dark:text-[#B9CEE8] p-3 rounded-2xl text-xs font-medium">
            {successMsg}
          </div>
        )}
        {errorMsg && (
          <div className="bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 p-3 rounded-2xl text-xs font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">{t('set_display_name')}</label>
            <input
              type="text"
              maxLength={100}
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3.5 py-2.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">{t('set_profile_badge')}</label>
              <input
                type="text"
                maxLength={4}
                value={avatar}
                onChange={e => setAvatar(e.target.value)}
                className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-2 text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8] text-center text-sm font-semibold"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">{t('set_currency')}</label>
              <select
                value={currency}
                onChange={e => setCurrency(e.target.value)}
                className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3.5 py-2.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
              >
                {Object.keys(currencies).map(cur => (
                  <option key={cur} value={cur} className="bg-white dark:bg-[#17171A] text-[#0E0E11] dark:text-white">
                    {cur} ({currencies[cur]})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">{t('set_fx_ref_label')}</label>
              <input
                type="number"
                step="0.01"
                min="1"
                value={fxRateInput}
                onChange={e => setFxRateInput(e.target.value)}
                className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3.5 py-2.5 text-xs text-[#0E0E11] dark:text-white font-mono-num focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {setTheme && (
              <div>
                <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1.5">{t('set_theme_label')}</label>
                <div className="inline-flex p-1 bg-black/[0.04] dark:bg-[#0B0B0D] rounded-full border border-black/[0.08] dark:border-white/[0.1]">
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                      theme === 'light'
                        ? 'bg-[#0E0E11] text-white font-semibold'
                        : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" /> {t('set_light_mode')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                      theme === 'dark'
                        ? 'bg-[#B9CEE8] text-[#0E0E11] font-semibold'
                        : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" /> {t('set_dark_mode')}
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1.5">{t('set_language_label')}</label>
              <div className="inline-flex p-1 bg-black/[0.04] dark:bg-[#0B0B0D] rounded-full border border-black/[0.08] dark:border-white/[0.1]">
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                    language === 'en'
                      ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] font-semibold'
                      : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" /> {t('set_lang_en')}
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('es')}
                  className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                    language === 'es'
                      ? 'bg-[#0E0E11] text-white dark:bg-[#B9CEE8] dark:text-[#0E0E11] font-semibold'
                      : 'text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white'
                  }`}
                >
                  <Languages className="w-3.5 h-3.5" /> {t('set_lang_es')}
                </button>
              </div>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="bg-[#0E0E11] dark:bg-[#B9CEE8] hover:opacity-90 disabled:opacity-50 text-white dark:text-[#0E0E11] px-5 py-2.5 rounded-full text-xs font-semibold transition flex items-center gap-2 bento-press cursor-pointer"
            >
              <Save className="w-4 h-4" /> {saving ? t('common_saving') : t('set_save_changes')}
            </button>
          </div>
        </form>

        <div className="pt-6 border-t border-black/[0.07] dark:border-white/[0.08] space-y-4">
          <h3 className="text-xs font-semibold text-[#0E0E11] dark:text-white">{t('set_security_heading')}</h3>
          <div className="bg-[#F3F4F6] dark:bg-[#0B0B0D] p-4 rounded-2xl border border-black/[0.06] dark:border-white/[0.08] text-xs space-y-1 text-[#6B7280] dark:text-[#8C8E96]">
            <p className="flex items-center gap-1.5 text-[#0E0E11] dark:text-white font-medium">
              <ShieldCheck className="w-4 h-4 text-emerald-500" /> {t('set_cloud_active')}
            </p>
            <p>
              {t('set_signed_in_as')}{' '}
              <span className="text-[#0E0E11] dark:text-white font-medium">
                {firebaseUser?.email || t('header_account_fallback')}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onSignOut}
              className="bg-black/[0.05] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-[#0E0E11] dark:text-white border border-black/[0.08] dark:border-white/[0.1] px-4 py-2 rounded-full text-xs font-semibold transition flex items-center gap-2 bento-press cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> {t('set_sign_out')}
            </button>

            {onDeleteAccount && !showDeleteConfirm && (
              <button
                type="button"
                onClick={() => {
                  setShowDeleteConfirm(true);
                  setDeleteConfirmText('');
                  setDeleteError(null);
                }}
                className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/25 px-4 py-2 rounded-full text-xs font-semibold transition flex items-center gap-2 bento-press cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> {t('set_delete_user_btn')}
              </button>
            )}
          </div>

          {onDeleteAccount && showDeleteConfirm && (
            <div className="bg-rose-500/[0.06] border border-rose-500/30 rounded-2xl p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-rose-600 dark:text-rose-400">
                    {t('set_delete_warn_title')}
                  </p>
                  <p className="text-[#6B7280] dark:text-[#8C8E96]">
                    {t('set_delete_warn_body_prefix')} <strong className="text-[#0E0E11] dark:text-white">{firebaseUser?.email || t('header_account_fallback')}</strong>
                    {t('set_delete_warn_body_mid1')}{' '}
                    <strong className="text-[#0E0E11] dark:text-white">{budgetsCount}</strong> {t('set_delete_warn_accounts')}{' '}
                    <strong className="text-[#0E0E11] dark:text-white">{transactionsCount}</strong> {t('set_delete_warn_txs')}
                  </p>
                </div>
              </div>

              {deleteError && (
                <div className="bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-300 px-3 py-2 rounded-xl text-xs">
                  {deleteError}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block">
                  {t('set_delete_type_prefix')} <strong className="text-[#0E0E11] dark:text-white">{deleteKeyword}</strong> {t('set_delete_type_suffix')}
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={e => setDeleteConfirmText(e.target.value)}
                  placeholder={deleteKeyword}
                  disabled={deletingAccount}
                  className="w-full bg-white dark:bg-[#0B0B0D] border border-rose-500/30 rounded-xl px-3.5 py-2 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingAccount || !isDeleteConfirmed}
                  onClick={async () => {
                    setDeletingAccount(true);
                    setDeleteError(null);
                    try {
                      await onDeleteAccount();
                    } catch (err: any) {
                      setDeleteError(err?.message || t('set_delete_err'));
                      setDeletingAccount(false);
                    }
                  }}
                  className="bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white px-4 py-2 rounded-full text-xs font-semibold transition flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingAccount ? t('set_deleting_all') : t('set_delete_confirm_btn')}
                </button>
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => {
                    setShowDeleteConfirm(false);
                    setDeleteConfirmText('');
                    setDeleteError(null);
                  }}
                  className="bg-black/[0.05] hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-[#0E0E11] dark:text-white px-4 py-2 rounded-full text-xs font-medium transition cursor-pointer"
                >
                  {t('common_cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
