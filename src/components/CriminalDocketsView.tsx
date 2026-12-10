/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  Gavel,
  ListOrdered,
  CalendarDays,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Search,
  X,
  Check,
  Loader2,
  AlertCircle,
  Clock,
  MapPin,
  Users,
  RotateCcw,
} from 'lucide-react';
import type {
  DocketSelectOption,
  CriminalHearingItem,
  CriminalDocketLine,
  CriminalDefendant,
} from '../criminalDocketService.ts';

interface OptionPickerModalProps {
  isOpen: boolean;
  title: string;
  subtitle: string;
  placeholder: string;
  options: DocketSelectOption[];
  selectedValue: string;
  onSelect: (option: DocketSelectOption) => void;
  onClose: () => void;
}

function normalizeGreek(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

const OptionPickerModal: React.FC<OptionPickerModalProps> = ({
  isOpen,
  title,
  subtitle,
  placeholder,
  options,
  selectedValue,
  onSelect,
  onClose,
}) => {
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (isOpen) {
      setSearchTerm('');
    }
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = normalizeGreek(searchTerm.trim());
    if (!q) return options;
    return options.filter((o) => normalizeGreek(o.name).includes(q));
  }, [options, searchTerm]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end sm:justify-center items-center bg-black/75 backdrop-blur-xs p-0 sm:p-4">
      <div
        className="w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-t-3xl sm:rounded-2xl flex flex-col max-h-[85vh] shadow-2xl"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto mt-3 mb-1 sm:hidden" />

        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white truncate">{title}</h2>
            <p className="text-xs text-slate-400 truncate">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Κλείσιμο"
            className="w-10 h-10 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-800/80">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={placeholder}
              autoFocus
              className="w-full bg-slate-800/80 text-white placeholder-slate-400 pl-10 pr-10 py-2.5 rounded-xl border border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-sm">
              Δεν βρέθηκε αποτέλεσμα με αυτό το κριτήριο.
            </div>
          ) : (
            filtered.map((opt) => {
              const isSelected = opt.value === selectedValue;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onSelect(opt);
                    onClose();
                  }}
                  className={`w-full text-left px-3.5 py-3.5 min-h-[48px] rounded-xl flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-amber-500/15 text-amber-200 font-medium'
                      : 'hover:bg-slate-800/70 text-slate-200'
                  }`}
                >
                  <span className="text-sm leading-snug">{opt.name}</span>
                  {isSelected && (
                    <span className="w-6 h-6 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

interface CriminalDocketsViewProps {
  stepBackRef?: React.MutableRefObject<(() => boolean) | null>;
  onDepthChange?: (depth: number) => void;
}

export const CriminalDocketsView: React.FC<CriminalDocketsViewProps> = ({
  stepBackRef,
  onDepthChange,
}) => {
  const [sessionId, setSessionId] = useState<string>('');
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({ from: '', to: '' });

  // Cascading lists
  const [offices, setOffices] = useState<DocketSelectOption[]>([]);
  const [courts, setCourts] = useState<DocketSelectOption[]>([]);
  const [dockets, setDockets] = useState<DocketSelectOption[]>([]);
  const [hearings, setHearings] = useState<CriminalHearingItem[]>([]);
  const [lines, setLines] = useState<CriminalDocketLine[]>([]);

  // Selections
  const [selectedOffice, setSelectedOffice] = useState<DocketSelectOption | null>(null);
  const [selectedCourt, setSelectedCourt] = useState<DocketSelectOption | null>(null);
  const [selectedDocket, setSelectedDocket] = useState<DocketSelectOption | null>(null);
  const [selectedHearing, setSelectedHearing] = useState<CriminalHearingItem | null>(null);

  // Defendants per lineRowKey (lazy-loaded on expand)
  const [expandedLineKey, setExpandedLineKey] = useState<string | null>(null);
  const [defendantsByLine, setDefendantsByLine] = useState<Record<string, CriminalDefendant[]>>({});
  const [loadingDefendantsKey, setLoadingDefendantsKey] = useState<string | null>(null);

  // Modals
  const [activePicker, setActivePicker] = useState<'office' | 'court' | 'docket' | null>(null);

  // Loading & error states
  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingCourts, setLoadingCourts] = useState(false);
  const [loadingDockets, setLoadingDockets] = useState(false);
  const [loadingHearings, setLoadingHearings] = useState(false);
  const [loadingLines, setLoadingLines] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filter inside loaded docket lines
  const [lineFilter, setLineFilter] = useState('');

  const initializeSession = async () => {
    setLoadingInit(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/dockets/init');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Αποτυχία σύνδεσης με το ΣΟΛΩΝ Εκθεμάτων.');
      }
      setSessionId(data.sessionId || '');
      setDateRange({ from: data.dateFrom || '', to: data.dateTo || '' });
      setOffices(Array.isArray(data.offices) ? data.offices : []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Αδυναμία σύνδεσης με την πύλη εκθεμάτων ΣΟΛΩΝ.');
    } finally {
      setLoadingInit(false);
    }
  };

  useEffect(() => {
    initializeSession();
  }, []);

  // Compute meaningful navigation depth inside Criminal Dockets (skipping auto-selected singletons)
  const internalDepth = useMemo(() => {
    let d = 0;
    if (selectedOffice) d += 1;
    if (selectedCourt && courts.length > 1) d += 1;
    if (selectedDocket && dockets.length > 1) d += 1;
    if (selectedHearing) d += 1;
    if (expandedLineKey) d += 1;
    if (activePicker) d += 1;
    return d;
  }, [
    selectedOffice,
    selectedCourt,
    courts.length,
    selectedDocket,
    dockets.length,
    selectedHearing,
    expandedLineKey,
    activePicker,
  ]);

  useEffect(() => {
    onDepthChange?.(internalDepth);
  }, [internalDepth, onDepthChange]);

  useEffect(() => {
    if (!stepBackRef) return;
    stepBackRef.current = () => {
      if (activePicker) {
        setActivePicker(null);
        return true;
      }
      if (expandedLineKey) {
        setExpandedLineKey(null);
        return true;
      }
      if (selectedHearing) {
        setSelectedHearing(null);
        setLines([]);
        setDefendantsByLine({});
        setLineFilter('');
        return true;
      }
      if (selectedDocket && dockets.length > 1) {
        setSelectedDocket(null);
        setHearings([]);
        return true;
      }
      if (selectedCourt && courts.length > 1) {
        setSelectedCourt(null);
        setSelectedDocket(null);
        setDockets([]);
        setHearings([]);
        return true;
      }
      if (selectedOffice) {
        setSelectedOffice(null);
        setSelectedCourt(null);
        setSelectedDocket(null);
        setCourts([]);
        setDockets([]);
        setHearings([]);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return true;
      }
      return false;
    };
    return () => {
      if (stepBackRef) stepBackRef.current = null;
    };
  }, [
    stepBackRef,
    activePicker,
    expandedLineKey,
    selectedHearing,
    selectedDocket,
    dockets.length,
    selectedCourt,
    courts.length,
    selectedOffice,
  ]);

  const loadHearings = async (
    sid: string,
    officeVal: string,
    courtVal: string,
    docketVal: string
  ) => {
    setLoadingHearings(true);
    setErrorMsg(null);
    setHearings([]);
    setSelectedHearing(null);
    setLines([]);
    setExpandedLineKey(null);
    setDefendantsByLine({});
    setLineFilter('');

    try {
      const res = await fetch('/api/dockets/hearings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sid,
          officeValue: officeVal,
          courtValue: courtVal,
          docketValue: docketVal,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Αποτυχία φόρτωσης δικασίμων.');
      }
      if (data.sessionId) setSessionId(data.sessionId);
      const list: CriminalHearingItem[] = Array.isArray(data.hearings) ? data.hearings : [];
      setHearings(list);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Σφάλμα κατά τη φόρτωση δικασίμων.');
    } finally {
      setLoadingHearings(false);
    }
  };

  const handleSelectOffice = async (office: DocketSelectOption) => {
    setSelectedOffice(office);
    setSelectedCourt(null);
    setSelectedDocket(null);
    setSelectedHearing(null);
    setCourts([]);
    setDockets([]);
    setHearings([]);
    setLines([]);
    setExpandedLineKey(null);
    setDefendantsByLine({});
    setLineFilter('');
    setLoadingCourts(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/dockets/courts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, officeValue: office.value }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Αποτυχία φόρτωσης δικαστηρίων.');
      }
      if (data.sessionId) setSessionId(data.sessionId);
      const nextCourts: DocketSelectOption[] = Array.isArray(data.courts) ? data.courts : [];
      setCourts(nextCourts);

      // Auto-advance if office has exactly 1 criminal court
      if (nextCourts.length === 1) {
        await handleSelectCourt(nextCourts[0], data.sessionId || sessionId, office.value);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Σφάλμα κατά τη φόρτωση δικαστηρίων.');
    } finally {
      setLoadingCourts(false);
    }
  };

  const handleSelectCourt = async (
    court: DocketSelectOption,
    overrideSessionId?: string,
    overrideOfficeVal?: string
  ) => {
    const officeVal = overrideOfficeVal || selectedOffice?.value;
    const sid = overrideSessionId || sessionId;
    if (!officeVal) return;

    setSelectedCourt(court);
    setSelectedDocket(null);
    setSelectedHearing(null);
    setDockets([]);
    setHearings([]);
    setLines([]);
    setExpandedLineKey(null);
    setDefendantsByLine({});
    setLineFilter('');
    setLoadingDockets(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/dockets/dockets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sid,
          officeValue: officeVal,
          courtValue: court.value,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Αποτυχία φόρτωσης πινακίων.');
      }
      const nextSid = data.sessionId || sid;
      if (data.sessionId) setSessionId(data.sessionId);
      const nextDockets: DocketSelectOption[] = Array.isArray(data.dockets) ? data.dockets : [];
      setDockets(nextDockets);

      // Auto-select docket if court has only 1 docket
      if (nextDockets.length === 1) {
        setSelectedDocket(nextDockets[0]);
        await loadHearings(nextSid, officeVal, court.value, nextDockets[0].value);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Σφάλμα κατά τη φόρτωση πινακίων.');
    } finally {
      setLoadingDockets(false);
    }
  };

  const handleSelectDocket = async (docket: DocketSelectOption) => {
    if (!selectedOffice || !selectedCourt) return;
    setSelectedDocket(docket);
    await loadHearings(sessionId, selectedOffice.value, selectedCourt.value, docket.value);
  };

  const handleSelectHearing = async (hearing: CriminalHearingItem) => {
    if (!selectedOffice || !selectedCourt || !selectedDocket) return;
    setSelectedHearing(hearing);
    setLoadingLines(true);
    setErrorMsg(null);
    setLines([]);
    setExpandedLineKey(null);
    setDefendantsByLine({});
    setLineFilter('');

    try {
      const res = await fetch('/api/dockets/lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          officeValue: selectedOffice.value,
          courtValue: selectedCourt.value,
          docketValue: selectedDocket.value,
          hearingRowKey: hearing.rowKey,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Αποτυχία φόρτωσης εκθέματος.');
      }
      if (data.sessionId) setSessionId(data.sessionId);
      const fetchedLines: CriminalDocketLine[] = Array.isArray(data.lines) ? data.lines : [];
      setLines(fetchedLines);

      // Solon often includes row 0 defendants immediately in the same response
      if (
        fetchedLines.length > 0 &&
        Array.isArray(data.firstLineDefendants) &&
        data.firstLineDefendants.length > 0
      ) {
        setDefendantsByLine({ [fetchedLines[0].rowKey]: data.firstLineDefendants });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Σφάλμα κατά τη φόρτωση υποθέσεων του εκθέματος.');
    } finally {
      setLoadingLines(false);
    }
  };

  const handleToggleLineDefendants = async (line: CriminalDocketLine) => {
    if (expandedLineKey === line.rowKey) {
      setExpandedLineKey(null);
      return;
    }
    setExpandedLineKey(line.rowKey);

    if (defendantsByLine[line.rowKey]) {
      return;
    }

    if (!selectedOffice || !selectedCourt || !selectedDocket || !selectedHearing) return;

    setLoadingDefendantsKey(line.rowKey);
    try {
      const res = await fetch('/api/dockets/defendants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          officeValue: selectedOffice.value,
          courtValue: selectedCourt.value,
          docketValue: selectedDocket.value,
          hearingRowKey: selectedHearing.rowKey,
          lineRowKey: line.rowKey,
        }),
      });
      const data = await res.json();
      if (data.sessionId) setSessionId(data.sessionId);
      if (res.ok && data.success) {
        setDefendantsByLine((prev) => ({
          ...prev,
          [line.rowKey]: Array.isArray(data.defendants) ? data.defendants : [],
        }));
      }
    } catch {
      // Keep UI responsive; user can re-tap to retry
    } finally {
      setLoadingDefendantsKey(null);
    }
  };

  const filteredLines = useMemo(() => {
    const q = normalizeGreek(lineFilter.trim());
    if (!q) return lines;
    return lines.filter((l) => {
      return (
        normalizeGreek(l.orderNumber).includes(q) ||
        normalizeGreek(l.gad).includes(q) ||
        normalizeGreek(l.bookNumber).includes(q) ||
        normalizeGreek(l.entryType).includes(q) ||
        normalizeGreek(l.procedure).includes(q) ||
        normalizeGreek(l.time).includes(q)
      );
    });
  }, [lines, lineFilter]);

  return (
    <div className="space-y-5 pb-6">
      {/* Header & date window metadata */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
            Εκθέματα Ποινικών Δικαστηρίων
          </h2>
          <p className="text-xs text-slate-400 tabular-nums">
            {dateRange.from && dateRange.to
              ? `Διαθέσιμο διάστημα: ${dateRange.from} – ${dateRange.to}`
              : 'Επιλέξτε Κατάστημα, Δικαστήριο, Πινάκιο και Ημερομηνία δικασίμου'}
          </p>
        </div>
        {errorMsg && (
          <button
            type="button"
            onClick={initializeSession}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Επαναφόρτωση</span>
          </button>
        )}
      </div>

      {/* Error banner */}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Step 1-3: Cascading Selection Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
        {/* 1. Κατάστημα */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-amber-400" />
            <span>1. Επιλογή Καταστήματος</span>
          </label>
          <button
            type="button"
            disabled={loadingInit || offices.length === 0}
            onClick={() => setActivePicker('office')}
            className="w-full min-h-[48px] px-3.5 py-3 rounded-xl bg-slate-950/80 hover:bg-slate-800/80 disabled:opacity-60 border border-slate-700/80 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <span className={`text-sm truncate ${selectedOffice ? 'text-white font-medium' : 'text-slate-400'}`}>
              {loadingInit
                ? 'Φόρτωση καταστημάτων από ΣΟΛΩΝ...'
                : selectedOffice
                ? selectedOffice.name
                : `Επιλέξτε κατάστημα (${offices.length} διαθέσιμα)...`}
            </span>
            {loadingInit ? (
              <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>
        </div>

        {/* 2. Δικαστήριο */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <Gavel className="w-3.5 h-3.5 text-amber-400" />
            <span>2. Επιλογή Δικαστηρίου</span>
          </label>
          <button
            type="button"
            disabled={!selectedOffice || loadingCourts || courts.length === 0}
            onClick={() => setActivePicker('court')}
            className="w-full min-h-[48px] px-3.5 py-3 rounded-xl bg-slate-950/80 hover:bg-slate-800/80 disabled:opacity-50 border border-slate-700/80 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <span className={`text-sm truncate ${selectedCourt ? 'text-white font-medium' : 'text-slate-400'}`}>
              {!selectedOffice
                ? 'Επιλέξτε πρώτα κατάστημα'
                : loadingCourts
                ? 'Φόρτωση δικαστηρίων...'
                : selectedCourt
                ? selectedCourt.name
                : courts.length === 0
                ? 'Δεν βρέθηκαν διαθέσιμα δικαστήρια'
                : `Επιλέξτε δικαστήριο (${courts.length} διαθέσιμα)...`}
            </span>
            {loadingCourts ? (
              <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>
        </div>

        {/* 3. Πινάκιο */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <ListOrdered className="w-3.5 h-3.5 text-amber-400" />
            <span>3. Επιλογή Πινακίου</span>
          </label>
          <button
            type="button"
            disabled={!selectedCourt || loadingDockets || dockets.length === 0}
            onClick={() => setActivePicker('docket')}
            className="w-full min-h-[48px] px-3.5 py-3 rounded-xl bg-slate-950/80 hover:bg-slate-800/80 disabled:opacity-50 border border-slate-700/80 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <span className={`text-sm truncate ${selectedDocket ? 'text-white font-medium' : 'text-slate-400'}`}>
              {!selectedCourt
                ? 'Επιλέξτε πρώτα δικαστήριο'
                : loadingDockets
                ? 'Φόρτωση πινακίων...'
                : selectedDocket
                ? selectedDocket.name
                : dockets.length === 0
                ? 'Δεν βρέθηκαν διαθέσιμα πινάκια'
                : `Επιλέξτε πινάκιο (${dockets.length} διαθέσιμα)...`}
            </span>
            {loadingDockets ? (
              <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>
        </div>
      </div>

      {/* Step 4: Hearing Dates List */}
      {selectedDocket && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-amber-400" />
              <span>4. Επιλογή Ημερομηνίας (Δικάσιμος)</span>
            </h3>
            {!loadingHearings && hearings.length > 0 && (
              <span className="text-xs text-slate-400 tabular-nums">
                {hearings.length} {hearings.length === 1 ? 'δικάσιμος' : 'δικάσιμοι'}
              </span>
            )}
          </div>

          {loadingHearings ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex items-center justify-center gap-2.5 text-sm text-slate-300">
              <Loader2 className="w-4 h-4 text-amber-400 animate-spin" />
              <span>Αναζήτηση προγραμματισμένων δικασίμων...</span>
            </div>
          ) : hearings.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-400">
              Δεν υπάρχουν δημοσιευμένες δικάσιμοι στο διάστημα {dateRange.from} – {dateRange.to} για το επιλεγμένο πινάκιο.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {hearings.map((h) => {
                const isSelected = selectedHearing?.rowKey === h.rowKey;
                return (
                  <button
                    key={h.rowKey}
                    type="button"
                    onClick={() => handleSelectHearing(h)}
                    className={`text-left p-3.5 min-h-[60px] rounded-xl border transition-all active:scale-[0.99] ${
                      isSelected
                        ? 'bg-amber-500/15 border-amber-500 text-white'
                        : 'bg-slate-900 hover:bg-slate-800/80 border-slate-800 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold tabular-nums text-white">
                        {h.hearingDate}
                      </span>
                      <span className={`text-xs font-medium ${isSelected ? 'text-amber-300' : 'text-slate-400'}`}>
                        {h.day}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-400">
                      <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="truncate">{h.room}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Step 5: Docket Lines (Cases for Selected Hearing Date) */}
      {selectedHearing && (
        <section className="space-y-3 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Έκθεμα · {selectedHearing.hearingDate} ({selectedHearing.day})
              </h3>
              <p className="text-xs text-slate-400">
                {selectedHearing.room}
                {!loadingLines ? ` · ${lines.length} υποθέσεις` : ''}
              </p>
            </div>
          </div>

          {loadingLines ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 flex flex-col items-center justify-center gap-2.5 text-sm text-slate-300">
              <Loader2 className="w-5 h-5 text-amber-400 animate-spin" />
              <span>Φόρτωση υποθέσεων εκθέματος από το ΣΟΛΩΝ...</span>
            </div>
          ) : lines.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-400">
              Δεν βρέθηκαν καταχωρημένες υποθέσεις για αυτή τη δικάσιμο.
            </div>
          ) : (
            <>
              {/* Quick search filter inside the docket */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={lineFilter}
                  onChange={(e) => setLineFilter(e.target.value)}
                  placeholder="Φίλτρο με Α/Α, ΓΑΔ, Αρ. Βιβλίου, Διαδικασία..."
                  className="w-full bg-slate-900 text-white placeholder-slate-400 pl-10 pr-10 py-2.5 rounded-xl border border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                />
                {lineFilter && (
                  <button
                    type="button"
                    onClick={() => setLineFilter('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {filteredLines.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-400">
                  Δεν βρέθηκε υπόθεση στο έκθεμα που να ταιριάζει με «{lineFilter}».
                </div>
              ) : (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl divide-y divide-slate-800/80 overflow-hidden">
                  {filteredLines.map((line) => {
                    const isExpanded = expandedLineKey === line.rowKey;
                    const defendants = defendantsByLine[line.rowKey];
                    const isLoadingDef = loadingDefendantsKey === line.rowKey;

                    return (
                      <div key={line.rowKey} className="transition-colors">
                        <button
                          type="button"
                          onClick={() => handleToggleLineDefendants(line)}
                          className="w-full text-left p-4 hover:bg-slate-800/50 transition-colors flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            {/* Top line: Order number, Time, Withdrawn */}
                            <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 text-xs tabular-nums">
                              <span className="font-bold text-amber-400 text-sm">
                                Α/Α {line.orderNumber}
                              </span>
                              <span className="text-slate-600" aria-hidden="true">·</span>
                              <span className="text-slate-300 flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 text-slate-500" />
                                {line.time}
                              </span>
                              {line.withdrawn && (
                                <>
                                  <span className="text-slate-600" aria-hidden="true">·</span>
                                  <span className="font-semibold text-red-400">
                                    Απόσυρση: {line.withdrawn}
                                  </span>
                                </>
                              )}
                            </div>

                            {/* Identifiers: Book Number & GAD */}
                            <div className="text-sm font-mono text-white tabular-nums break-words">
                              <span>ΓΑΔ: {line.gad}</span>
                              {line.bookNumber && line.bookNumber !== '-' && (
                                <span className="text-slate-400"> · Βιβλίο: {line.bookNumber}</span>
                              )}
                            </div>

                            {/* Procedure & Entry type */}
                            <div className="text-xs text-slate-400">
                              {line.entryType}
                              {line.procedure && line.procedure !== '-' ? ` · ${line.procedure}` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 text-xs text-slate-400 shrink-0 pt-1">
                            <span className="hidden sm:inline">Αδικήματα</span>
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4 text-amber-400" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </div>
                        </button>

                        {/* Expanded Defendants / Offenses */}
                        {isExpanded && (
                          <div className="px-4 pb-4 pt-1 bg-slate-950/60 border-t border-slate-800/60">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 mb-2 pt-2">
                              <Users className="w-3.5 h-3.5 text-amber-400" />
                              <span>Κατηγορούμενοι / Αδικήματα</span>
                            </div>

                            {isLoadingDef ? (
                              <div className="py-3 flex items-center gap-2 text-xs text-slate-400">
                                <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin" />
                                <span>Φόρτωση αδικημάτων από ΣΟΛΩΝ...</span>
                              </div>
                            ) : !defendants || defendants.length === 0 ? (
                              <div className="py-2 text-xs text-slate-400">
                                Δεν υπάρχουν διαθέσιμα στοιχεία κατηγορουμένων / αδικημάτων.
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-800/70">
                                {defendants.map((def, idx) => (
                                  <div key={`${line.rowKey}-def-${idx}`} className="py-2 first:pt-0 last:pb-0 text-xs space-y-0.5">
                                    <div className="text-slate-200 font-medium tabular-nums">
                                      {def.orderNumber}. Αρχικά: <span className="font-mono text-amber-300">{def.initials}</span>
                                    </div>
                                    <div className="text-slate-400 leading-relaxed">
                                      {def.offenses}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Searchable Picker Modals */}
      <OptionPickerModal
        isOpen={activePicker === 'office'}
        title="Επιλογή Καταστήματος"
        subtitle={`${offices.length} Εισαγγελίες & Καταστήματα`}
        placeholder="Αναζήτηση (π.χ. Αθηνών, Θεσσαλονίκης)..."
        options={offices}
        selectedValue={selectedOffice?.value || ''}
        onSelect={handleSelectOffice}
        onClose={() => setActivePicker(null)}
      />

      <OptionPickerModal
        isOpen={activePicker === 'court'}
        title="Επιλογή Δικαστηρίου"
        subtitle={selectedOffice?.name || ''}
        placeholder="Αναζήτηση δικαστηρίου..."
        options={courts}
        selectedValue={selectedCourt?.value || ''}
        onSelect={(court) => handleSelectCourt(court)}
        onClose={() => setActivePicker(null)}
      />

      <OptionPickerModal
        isOpen={activePicker === 'docket'}
        title="Επιλογή Πινακίου"
        subtitle={selectedCourt?.name || ''}
        placeholder="Αναζήτηση πινακίου..."
        options={dockets}
        selectedValue={selectedDocket?.value || ''}
        onSelect={handleSelectDocket}
        onClose={() => setActivePicker(null)}
      />
    </div>
  );
};
