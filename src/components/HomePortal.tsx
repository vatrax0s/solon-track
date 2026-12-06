/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Scale, CalendarDays, ChevronRight, Landmark, Gavel } from 'lucide-react';

interface HomePortalProps {
  savedCasesCount: number;
  monitoredCount: number;
  isAutoCheckEnabled: boolean;
  onSelectCivil: () => void;
  onSelectCriminal: () => void;
}

export const HomePortal: React.FC<HomePortalProps> = ({
  savedCasesCount,
  monitoredCount,
  isAutoCheckEnabled,
  onSelectCivil,
  onSelectCriminal,
}) => {
  return (
    <div className="space-y-6 py-2">
      {/* Intro heading */}
      <div className="space-y-1.5">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white [text-wrap:balance]">
          Επιλέξτε υπηρεσία ΣΟΛΩΝ
        </h2>
        <p className="text-sm text-slate-400 leading-relaxed max-w-xl">
          Άμεση πρόσβαση στην πορεία πολιτικών υποθέσεων και στα εκθέματα των ποινικών δικαστηρίων.
        </p>
      </div>

      {/* 2 Primary Service Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch">
        {/* Card 1: Civil Cases */}
        <button
          type="button"
          onClick={onSelectCivil}
          className="group text-left bg-slate-900 hover:bg-slate-800/80 border border-slate-800 hover:border-blue-500/50 rounded-2xl p-5 flex flex-col justify-between gap-5 transition-all duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="w-12 h-12 rounded-xl bg-blue-600/15 border border-blue-500/25 flex items-center justify-center text-blue-400 group-hover:bg-blue-600/25 transition-colors">
                <Scale className="w-6 h-6" />
              </div>
              <div className="w-9 h-9 rounded-lg bg-slate-800/80 group-hover:bg-blue-600 text-slate-400 group-hover:text-white flex items-center justify-center transition-colors">
                <ChevronRight className="w-5 h-5" />
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-bold text-white leading-snug">
                Πορεία Υπόθεσης
              </h3>
              <p className="text-xs font-medium text-blue-400">
                Πολιτικά Δικαστήρια
              </p>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed pt-1">
                Αναζήτηση με ΓΑΚ / ΕΑΚ, έλεγχος έκδοσης αποφάσεων &amp; δημοσιεύσεων, αποθήκευση υποθέσεων και Push ειδοποιήσεις.
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 tabular-nums">
            <div className="flex items-center gap-1.5 truncate">
              <Landmark className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">
                {savedCasesCount > 0
                  ? `${savedCasesCount} αποθηκευμένες`
                  : '279 Δικαστήρια'}
                {isAutoCheckEnabled && monitoredCount > 0
                  ? ` · Έλεγχος ενεργός (${monitoredCount})`
                  : ''}
              </span>
            </div>
            <span className="text-blue-400 font-semibold shrink-0 ml-2 whitespace-nowrap">
              Είσοδος
            </span>
          </div>
        </button>

        {/* Card 2: Criminal Dockets */}
        <button
          type="button"
          onClick={onSelectCriminal}
          className="group text-left bg-slate-900 hover:bg-slate-800/80 border border-slate-800 hover:border-amber-500/50 rounded-2xl p-5 flex flex-col justify-between gap-5 transition-all duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
        >
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400 group-hover:bg-amber-500/25 transition-colors">
                <Gavel className="w-6 h-6" />
              </div>
              <div className="w-9 h-9 rounded-lg bg-slate-800/80 group-hover:bg-amber-500 text-slate-400 group-hover:text-slate-950 flex items-center justify-center transition-colors">
                <ChevronRight className="w-5 h-5" />
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-bold text-white leading-snug">
                Εκθέματα Ποινικών
              </h3>
              <p className="text-xs font-medium text-amber-400">
                Ποινικά Δικαστήρια &amp; Εισαγγελίες
              </p>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed pt-1">
                Προβολή πινακίων ανά κατάστημα, δικαστήριο και δικάσιμο, με αίθουσα, ώρα, ΓΑΔ, αρ. βιβλίου και αδικήματα.
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
            <div className="flex items-center gap-1.5 truncate">
              <CalendarDays className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">Επόμενες 15 ημέρες · Άμεση προβολή</span>
            </div>
            <span className="text-amber-400 font-semibold shrink-0 ml-2 whitespace-nowrap">
              Προβολή
            </span>
          </div>
        </button>
      </div>
    </div>
  );
};
