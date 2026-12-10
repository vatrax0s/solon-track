/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Scale, ExternalLink, Bell, Smartphone, RefreshCw, ArrowLeft } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export type AppSection = 'home' | 'civil' | 'criminal';

interface HeaderProps {
  section: AppSection;
  onGoHome: () => void;
  onStepBack?: () => void;
  onOpenInfo: () => void;
  onOpenAutoCheck: () => void;
  onOpenInstall: () => void;
  isAutoCheckEnabled: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  section,
  onGoHome,
  onStepBack,
  onOpenAutoCheck,
  onOpenInstall,
  isAutoCheckEnabled,
}) => {
  const { isInstallable, install } = usePWAInstall();

  const subtitle =
    section === 'criminal'
      ? 'Εκθέματα Ποινικών Δικαστηρίων'
      : section === 'civil'
      ? 'Πορεία Πολιτικών Υποθέσεων'
      : 'Πύλη Δικαστικών Υποθέσεων · Υπ. Δικαιοσύνης';

  const officialPortalUrl =
    section === 'criminal'
      ? 'https://extapps.solon.gov.gr/mojcmwp/faces/displayDockets'
      : 'https://extapps.solon.gov.gr/mojwp/faces/TrackLdoPublic';

  return (
    <header className="sticky top-0 z-40 bg-slate-900/95 backdrop-blur-md border-b border-slate-800 px-4 py-3">
      <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
        {/* Brand / Back */}
        <div className="flex items-center gap-2.5 min-w-0">
          {section !== 'home' && (
            <button
              type="button"
              onClick={onStepBack || onGoHome}
              title="Επιστροφή ένα επίπεδο πίσω"
              aria-label="Επιστροφή"
              className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700/80 flex items-center justify-center text-slate-200 hover:text-white transition-colors shrink-0 active:scale-95"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2.5 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xl"
          >
            {section === 'home' && (
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 p-0.5 shadow-md shadow-blue-900/20 flex items-center justify-center text-white shrink-0">
                <Scale className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-white truncate whitespace-nowrap">
                ΣΟΛΩΝ Track
              </h1>
              <p className="text-[11px] text-slate-400 leading-tight truncate">
                {subtitle}
              </p>
            </div>
          </button>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Auto-check & Notification trigger (Civil section & Home only) */}
          {section !== 'criminal' && (
            <button
              type="button"
              onClick={onOpenAutoCheck}
              title="Ρυθμίσεις Αυτόματου Ελέγχου & Ειδοποιήσεων"
              className={`min-h-[40px] px-2.5 py-2 rounded-lg border text-xs flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                isAutoCheckEnabled
                  ? 'bg-amber-500/15 border-amber-500/30 text-amber-300 font-medium'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
              }`}
            >
              <Bell className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline text-xs">
                {isAutoCheckEnabled ? 'Αυτόματος Έλεγχος' : 'Ειδοποιήσεις'}
              </span>
            </button>
          )}

          {/* Install Button */}
          <button
            type="button"
            onClick={isInstallable ? install : onOpenInstall}
            title="Εγκατάσταση εφαρμογής στο κινητό"
            className="min-h-[40px] flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg shadow-sm shadow-blue-500/20 transition-all active:scale-95 whitespace-nowrap shrink-0"
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xs:inline sm:inline">Εγκατάσταση</span>
          </button>

          {/* Quick Refresh / Force Update Button */}
          <button
            type="button"
            onClick={() => {
              if (typeof (window as any).forceReloadLatestVersion === 'function') {
                (window as any).forceReloadLatestVersion();
              } else {
                window.location.reload();
              }
            }}
            title="Ανανέωση στην τελευταία έκδοση & καθαρισμός cache"
            className="w-10 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/60 flex items-center justify-center text-slate-300 hover:text-white transition-colors active:scale-95 shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          {/* Quick link to official portal */}
          <a
            href={officialPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Άνοιγμα επίσημης πύλης ΣΟΛΩΝ"
            className="w-10 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/60 flex items-center justify-center text-slate-300 hover:text-white transition-colors shrink-0"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>
    </header>
  );
};
