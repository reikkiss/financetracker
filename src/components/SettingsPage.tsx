import React, { useState } from 'react';
import { ShieldCheck, LogOut, Save, Sun, Moon } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';

interface SettingsPageProps {
  currentUserProfile: any;
  setCurrentUserProfile: (profile: any) => void;
  firebaseUser: any;
  db: any;
  currencies: Record<string, string>;
  onSignOut: () => void;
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
  theme = 'dark',
  setTheme
}: SettingsPageProps) {
  const [name, setName] = useState(currentUserProfile?.name || firebaseUser?.displayName || '');
  const [avatar, setAvatar] = useState(currentUserProfile?.avatar || 'BL');
  const [currency, setCurrency] = useState(currentUserProfile?.currency || 'USD');
  const [fxRateInput, setFxRateInput] = useState(String(currentUserProfile?.fxRateUsdToDop || 60.5));
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    setSuccessMsg('');
    try {
      const userRef = doc(db, 'users', firebaseUser.uid);
      const parsedFx = parseFloat(fxRateInput);
      const updated = {
        name,
        avatar,
        currency,
        fxRateUsdToDop: !isNaN(parsedFx) && parsedFx > 0 ? Number(parsedFx.toFixed(2)) : 60.5
      };
      await updateDoc(userRef, updated);
      setCurrentUserProfile({ ...currentUserProfile, ...updated });
      setSuccessMsg('Profile preferences saved.');
    } catch (err) {
      console.error('Error updating profile:', err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl pb-12">
      <div>
        <span className="text-[11px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
          Account &amp; Preferences
        </span>
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#0E0E11] dark:text-white">
          Profile &amp; Settings
        </h2>
      </div>

      <div className="bento-card p-6 space-y-6">
        {successMsg && (
          <div className="bg-[#B9CEE8]/20 border border-[#B9CEE8]/45 text-[#0E0E11] dark:text-[#B9CEE8] p-3 rounded-2xl text-xs font-medium">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">Display Name</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3.5 py-2.5 text-xs text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">Profile Badge</label>
              <input
                type="text"
                maxLength={4}
                value={avatar}
                onChange={e => setAvatar(e.target.value)}
                className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-xl px-3 py-2 text-[#0E0E11] dark:text-white focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8] text-center text-sm font-semibold"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">Primary Currency</label>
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
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1">Ref. FX US$ → RD$</label>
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

          {setTheme && (
            <div>
              <label className="text-[11px] text-[#6B7280] dark:text-[#8C8E96] block mb-1.5">Appearance Theme</label>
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
                  <Sun className="w-3.5 h-3.5" /> Light Mode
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
                  <Moon className="w-3.5 h-3.5" /> Dark Mode
                </button>
              </div>
            </div>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="bg-[#0E0E11] dark:bg-[#B9CEE8] hover:opacity-90 disabled:opacity-50 text-white dark:text-[#0E0E11] px-5 py-2.5 rounded-full text-xs font-semibold transition flex items-center gap-2 bento-press cursor-pointer"
            >
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>

        <div className="pt-6 border-t border-black/[0.07] dark:border-white/[0.08] space-y-4">
          <h3 className="text-xs font-semibold text-[#0E0E11] dark:text-white">Account Security</h3>
          <div className="bg-[#F3F4F6] dark:bg-[#0B0B0D] p-4 rounded-2xl border border-black/[0.06] dark:border-white/[0.08] text-xs space-y-1 text-[#6B7280] dark:text-[#8C8E96]">
            <p className="flex items-center gap-1.5 text-[#0E0E11] dark:text-white font-medium">
              <ShieldCheck className="w-4 h-4 text-emerald-500" /> Private Cloud Ledger Active
            </p>
            <p>
              Signed in as:{' '}
              <span className="text-[#0E0E11] dark:text-white font-medium">
                {firebaseUser?.email || 'Account'}
              </span>
            </p>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/25 px-4 py-2 rounded-full text-xs font-semibold transition flex items-center gap-2 bento-press cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
