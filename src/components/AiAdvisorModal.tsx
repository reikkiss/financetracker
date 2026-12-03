import React, { useState } from 'react';
import { X, BarChart3, Loader2, AlertCircle, Copy, Check, RefreshCw, UserCheck, Compass } from 'lucide-react';

interface AiAdvisorModalProps {
  isOpen: boolean;
  onClose: () => void;
  userName?: string;
  currencySymbol?: string;
  aiPrompt: string;
  setAiPrompt: (prompt: string) => void;
  aiResult: string | null;
  aiError?: string | null;
  aiLoading: boolean;
  onAskAi: (overridePrompt?: string) => void;
}

const QUICK_PROMPTS = [
  'Resumen de mi salud financiera este mes',
  '¿Cómo optimizar el corte y límites de mis tarjetas?',
  '¿En qué categorías estoy gastando más y cómo recortar?',
  'Plan de pago para mis préstamos y diferidos',
  'Analyze my cashflow & credit utilization'
];

export default function AiAdvisorModal({
  isOpen,
  onClose,
  userName = 'User',
  currencySymbol = '$',
  aiPrompt,
  setAiPrompt,
  aiResult,
  aiError,
  aiLoading,
  onAskAi
}: AiAdvisorModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopy = () => {
    if (!aiResult) return;
    navigator.clipboard.writeText(aiResult);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 bg-black/50 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#17171A] border border-black/[0.08] dark:border-white/[0.1] rounded-[24px] p-6 w-full max-w-2xl space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto text-[#0E0E11] dark:text-[#F4F4F6]">
        {/* Header */}
        <div className="flex justify-between items-start gap-3 pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-lg font-semibold tracking-tight text-[#0E0E11] dark:text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#0E0E11] dark:text-[#B9CEE8]" /> Financial Review &amp; Analysis
              </h3>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] dark:text-[#B9CEE8]">
                <UserCheck className="w-3 h-3" /> {userName}
              </span>
            </div>
            <p className="text-xs text-[#6B7280] dark:text-[#8C8E96] mt-0.5">
              Multi-account summary reviewing your live balances ({currencySymbol}), credit card cycles, loans, and cashflow.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] flex items-center justify-center text-[#6B7280] dark:text-[#8C8E96] hover:text-[#0E0E11] dark:hover:text-white transition shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Topic Presets */}
        <div className="space-y-1.5">
          <span className="text-[10px] uppercase tracking-[0.08em] font-semibold text-[#6B7280] dark:text-[#8C8E96] block">
            Suggested Topics
          </span>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map(suggestion => (
              <button
                key={suggestion}
                type="button"
                disabled={aiLoading}
                onClick={() => {
                  setAiPrompt(suggestion);
                  onAskAi(suggestion);
                }}
                className="px-3 py-1 rounded-full text-[11px] font-medium border border-black/[0.12] dark:border-white/[0.14] text-[#0E0E11] dark:text-[#F4F4F6] hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition disabled:opacity-50 text-left cursor-pointer"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>

        {/* Input & Action */}
        <div className="space-y-3">
          <textarea
            rows={3}
            placeholder={`Enter a financial question, ${userName}... (e.g. ¿Cómo pagar mis tarjetas antes del corte?)`}
            value={aiPrompt}
            onChange={e => setAiPrompt(e.target.value)}
            onKeyDown={e => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && aiPrompt.trim() && !aiLoading) {
                e.preventDefault();
                onAskAi();
              }
            }}
            className="w-full bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.08] dark:border-white/[0.1] rounded-2xl p-3.5 text-xs text-[#0E0E11] dark:text-white placeholder:text-[#6B7280] dark:placeholder:text-[#8C8E96] focus:outline-none focus:border-black/30 dark:focus:border-[#B9CEE8] transition"
          />

          <div className="flex justify-between items-center gap-3">
            <span className="text-[11px] text-[#6B7280] dark:text-[#8C8E96]">
              Press <kbd className="px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/10 font-mono text-[10px]">Ctrl/Cmd + Enter</kbd> to run
            </span>
            <button
              type="button"
              onClick={() => onAskAi()}
              disabled={aiLoading || !aiPrompt.trim()}
              className="bg-[#0E0E11] dark:bg-[#B9CEE8] hover:opacity-90 text-white dark:text-[#0E0E11] px-5 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-50 shrink-0 whitespace-nowrap bento-press cursor-pointer"
            >
              {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Compass className="w-3.5 h-3.5" />}
              {aiLoading ? 'Analyzing...' : 'Run Summary'}
            </button>
          </div>

          {aiError && (
            <div className="p-3.5 bg-rose-500/10 border border-rose-500/25 rounded-2xl text-xs text-rose-600 dark:text-rose-400 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-snug">{aiError}</span>
              </div>
              <button
                type="button"
                onClick={() => onAskAi()}
                disabled={aiLoading}
                className="px-3 py-1 rounded-full bg-rose-600 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 hover:bg-rose-500 transition cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Retry
              </button>
            </div>
          )}

          {aiResult && (
            <div className="mt-3 bg-[#F3F4F6] dark:bg-[#0B0B0D] border border-black/[0.06] dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-black/[0.06] dark:border-white/[0.08]">
                <span className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#6B7280] dark:text-[#8C8E96] flex items-center gap-1.5">
                  <BarChart3 className="w-3 h-3 text-[#0E0E11] dark:text-[#B9CEE8]" /> Summary Report
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-black/[0.12] dark:border-white/[0.14] text-[#0E0E11] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy Report'}
                </button>
              </div>

              <div className="text-xs text-[#0E0E11] dark:text-[#F4F4F6] leading-relaxed max-h-96 overflow-y-auto whitespace-pre-wrap space-y-2 select-text font-normal">
                {aiResult}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
