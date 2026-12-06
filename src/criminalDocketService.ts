/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface DocketSelectOption {
  value: string;
  name: string;
}

export interface CriminalHearingItem {
  rowKey: string;
  hearingDate: string;
  day: string;
  startDate: string;
  room: string;
}

export interface CriminalDocketLine {
  rowKey: string;
  orderNumber: string;
  time: string;
  bookNumber: string;
  gad: string;
  entryType: string;
  procedure: string;
  withdrawn: string;
}

export interface CriminalDefendant {
  orderNumber: string;
  initials: string;
  offenses: string;
}

interface AdfSession {
  id: string;
  postUrl: string;
  referer: string;
  winIdVal: string;
  viewState: string;
  cookies: Map<string, string>;
  dateFrom: string;
  dateTo: string;
  offices: DocketSelectOption[];
  selectedOffice: string;
  selectedCourt: string;
  selectedDocket: string;
  selectedHearingRowKey: string | null;
  lastUsedAt: number;
}

const DISPLAY_DOCKETS_URL = 'https://extapps.solon.gov.gr/mojcmwp/faces/displayDockets';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const SESSION_TTL_MS = 12 * 60 * 1000;
const MAX_SESSIONS = 40;

const sessions = new Map<string, AdfSession>();

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&sect;/gi, '§')
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function saveCookies(map: Map<string, string>, headers: Headers): void {
  let list: string[] = [];
  if (typeof (headers as any).getSetCookie === 'function') {
    list = (headers as any).getSetCookie();
  } else {
    const single = headers.get('set-cookie');
    if (single) list = [single];
  }
  for (const str of list) {
    if (!str) continue;
    const part = str.split(';')[0].trim();
    const idx = part.indexOf('=');
    if (idx > 0) {
      map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
}

function buildCookieHeader(map: Map<string, string>): string {
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function cleanupSessions(): void {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    if (now - sess.lastUsedAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
  if (sessions.size > MAX_SESSIONS) {
    const sorted = Array.from(sessions.entries()).sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
    while (sessions.size > MAX_SESSIONS && sorted.length > 0) {
      const oldest = sorted.shift();
      if (oldest) sessions.delete(oldest[0]);
    }
  }
}

function parseSelectOptions(htmlOrXml: string, selectId: string): DocketSelectOption[] {
  const escapedId = selectId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selectMatch = htmlOrXml.match(
    new RegExp(`<select[^>]*id="${escapedId}::content"[^>]*>([\\s\\S]*?)<\\/select>`, 'i')
  );
  if (!selectMatch) return [];

  const options: DocketSelectOption[] = [];
  const optMatches = selectMatch[1].matchAll(
    /<option[^>]*value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi
  );
  for (const m of optMatches) {
    const value = m[1];
    const name = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ''));
    if (value && value !== '0' && name) {
      options.push({ value, name });
    }
  }
  return options;
}

function extractUpdateBlock(xml: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = xml.match(new RegExp(`<update id="${escaped}">([\\s\\S]*?)<\\/update>`, 'i'));
  return m ? m[1] : '';
}

function extractCellText(rowHtml: string, tableId: string, colId: string): string {
  const reg = new RegExp(`id="${tableId}:\\d+:${colId}"[^>]*>([\\s\\S]*?)<\\/td>`, 'i');
  const m = rowHtml.match(reg);
  if (!m) return '';
  return decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ''));
}

function parseHearingsFromXml(xml: string): CriminalHearingItem[] {
  const block = extractUpdateBlock(xml, 'docketTable') || xml;
  const rows = block.matchAll(/<tr[^>]*_afrRK="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi);
  const hearings: CriminalHearingItem[] = [];

  for (const m of rows) {
    const rowKey = m[1];
    const rowHtml = m[2];
    const hearingDate = extractCellText(rowHtml, 'docketTable', 'c1');
    const day = extractCellText(rowHtml, 'docketTable', 'cDay');
    const startDate = extractCellText(rowHtml, 'docketTable', 'c1s');
    const room = extractCellText(rowHtml, 'docketTable', 'cBuilding');
    if (hearingDate || room) {
      hearings.push({
        rowKey,
        hearingDate: hearingDate || '-',
        day: day || '',
        startDate: startDate || hearingDate || '-',
        room: room || '-',
      });
    }
  }
  return hearings;
}

function parseDocketLinesFromXml(xml: string): CriminalDocketLine[] {
  const block = extractUpdateBlock(xml, 'docketLineTable') || xml;
  const rows = block.matchAll(/<tr[^>]*_afrRK="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi);
  const lines: CriminalDocketLine[] = [];

  for (const m of rows) {
    const rowKey = m[1];
    const rowHtml = m[2];
    const orderNumber = extractCellText(rowHtml, 'docketLineTable', 'c5');
    const time = extractCellText(rowHtml, 'docketLineTable', 'ctime');
    const bookNumber = extractCellText(rowHtml, 'docketLineTable', 'cEak');
    const gad = extractCellText(rowHtml, 'docketLineTable', 'cGak');
    const entryType = extractCellText(rowHtml, 'docketLineTable', 'cType');
    const procedure = extractCellText(rowHtml, 'docketLineTable', 'cProc');
    const withdrawn = extractCellText(rowHtml, 'docketLineTable', 'cLob');

    if (orderNumber || gad || bookNumber) {
      lines.push({
        rowKey,
        orderNumber: orderNumber || String(lines.length + 1),
        time: time || '-',
        bookNumber: bookNumber || '-',
        gad: gad || '-',
        entryType: entryType || '-',
        procedure: procedure || '-',
        withdrawn: withdrawn && withdrawn !== '-' ? withdrawn : '',
      });
    }
  }
  return lines;
}

function parseDefendantsFromXml(xml: string): CriminalDefendant[] {
  const block = extractUpdateBlock(xml, 'accTb') || xml;
  const rows = block.matchAll(/<tr[^>]*_afrRK="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi);
  const defendants: CriminalDefendant[] = [];

  for (const m of rows) {
    const rowHtml = m[2];
    const orderNumber = extractCellText(rowHtml, 'accTb', 'c6');
    const initials = extractCellText(rowHtml, 'accTb', 'c7');
    const offenses = extractCellText(rowHtml, 'accTb', 'c8');
    if (orderNumber || initials || offenses) {
      defendants.push({
        orderNumber: orderNumber || String(defendants.length + 1),
        initials: initials || '-',
        offenses: offenses || '-',
      });
    }
  }
  return defendants;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

async function createSession(): Promise<AdfSession> {
  cleanupSessions();
  const cookies = new Map<string, string>();

  const res1 = await fetchWithTimeout(DISPLAY_DOCKETS_URL, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'el,en-US;q=0.9,en;q=0.8',
    },
  });
  saveCookies(cookies, res1.headers);
  const html1 = await res1.text();

  const clean1 = html1.replace(/\r?\n/g, ' ');
  const m = clean1.match(
    /runLoopback\(\s*\d+,\s*['"]([^'"]+)['"],\s*['"]([^'"]+)['"],\s*['"]([^'"]+)['"],\s*['"]([^'"]+)['"],\s*['"]([^'"]*)['"],\s*['"]([^'"]*)['"],\s*['"]([^'"]+)['"],\s*['"]([^'"]+)['"]/
  );
  if (!m) {
    throw new Error('Η πύλη ΣΟΛΩΝ Εκθεμάτων δεν απάντησε με έγκυρη συνεδρία. Δοκιμάστε ξανά σε λίγο.');
  }

  const [, loopParam, loopVal, winModeParam, winIdParam, , , winIdVal, jsession] = m;
  const loopUrl = `${DISPLAY_DOCKETS_URL}${jsession}?${loopParam}=${loopVal}&${winModeParam}=0&${winIdParam}=${winIdVal}`;

  const res2 = await fetchWithTimeout(loopUrl, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'el,en-US;q=0.9,en;q=0.8',
      Cookie: buildCookieHeader(cookies),
      Referer: DISPLAY_DOCKETS_URL,
    },
  });
  saveCookies(cookies, res2.headers);
  const html2 = await res2.text();

  const vsMatch = html2.match(/name="javax\.faces\.ViewState"\s+value="([^"]+)"/i);
  if (!vsMatch) {
    throw new Error('Δεν ήταν δυνατή η ανάκτηση της φόρμας εκθεμάτων από το ΣΟΛΩΝ.');
  }

  const dateFrom = decodeHtmlEntities(
    html2.match(/id="id1::content"[^>]*>([^<]+)</i)?.[1] || ''
  );
  const dateTo = decodeHtmlEntities(
    html2.match(/id="id2::content"[^>]*>([^<]+)</i)?.[1] || ''
  );
  const offices = parseSelectOptions(html2, 'courtOfficeOC');

  const id = `dk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const session: AdfSession = {
    id,
    postUrl: res2.url || loopUrl,
    referer: res2.url || loopUrl,
    winIdVal,
    viewState: vsMatch[1],
    cookies,
    dateFrom,
    dateTo,
    offices,
    selectedOffice: '0',
    selectedCourt: '0',
    selectedDocket: '0',
    selectedHearingRowKey: null,
    lastUsedAt: Date.now(),
  };

  sessions.set(id, session);
  return session;
}

async function postAdf(
  session: AdfSession,
  params: Record<string, string>
): Promise<{ xml: string; expired: boolean }> {
  session.lastUsedAt = Date.now();
  const body = new URLSearchParams({
    courtOfficeOC: session.selectedOffice,
    ccrOC: session.selectedCourt,
    gnDocketOC: session.selectedDocket,
    'org.apache.myfaces.trinidad.faces.FORM': 'f1',
    'Adf-Window-Id': session.winIdVal,
    'Adf-Page-Id': '1',
    'javax.faces.ViewState': session.viewState,
    ...params,
  });

  const res = await fetchWithTimeout(session.postUrl, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      Cookie: buildCookieHeader(session.cookies),
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'Adf-Rich-Message': 'true',
      'Adf-Window-Id': session.winIdVal,
      Referer: session.referer,
    },
    body: body.toString(),
  });
  saveCookies(session.cookies, res.headers);
  const xml = await res.text();

  if (xml.includes('ViewExpiredException') || xml.includes('<error redirect=')) {
    sessions.delete(session.id);
    return { xml, expired: true };
  }

  const nextVs = xml.match(/<update id="javax\.faces\.ViewState"><!\[CDATA\[([^\]]+)\]\]>/i)?.[1];
  if (nextVs) {
    session.viewState = nextVs;
  }

  return { xml, expired: false };
}

async function selectOfficeOnSession(session: AdfSession, officeValue: string): Promise<{
  xml: string;
  expired: boolean;
}> {
  session.selectedOffice = officeValue;
  session.selectedCourt = '0';
  session.selectedDocket = '0';
  session.selectedHearingRowKey = null;

  return postAdf(session, {
    courtOfficeOC: officeValue,
    ccrOC: '0',
    gnDocketOC: '0',
    event: 'courtOfficeOC',
    'event.courtOfficeOC':
      '<m xmlns="http://oracle.com/richClient/comm"><k v="autoSubmit"><b>1</b></k><k v="suppressMessageShow"><s>true</s></k></m>',
    'oracle.adf.view.rich.PROCESS': 'courtOfficeOC',
  });
}

async function selectCourtOnSession(session: AdfSession, courtValue: string): Promise<{
  xml: string;
  expired: boolean;
}> {
  session.selectedCourt = courtValue;
  session.selectedDocket = '0';
  session.selectedHearingRowKey = null;

  return postAdf(session, {
    ccrOC: courtValue,
    gnDocketOC: '0',
    event: 'ccrOC',
    'event.ccrOC':
      '<m xmlns="http://oracle.com/richClient/comm"><k v="autoSubmit"><b>1</b></k><k v="suppressMessageShow"><s>true</s></k></m>',
    'oracle.adf.view.rich.PROCESS': 'ccrOC',
  });
}

async function selectDocketOnSession(session: AdfSession, docketValue: string): Promise<{
  xml: string;
  expired: boolean;
}> {
  session.selectedDocket = docketValue;
  session.selectedHearingRowKey = null;

  return postAdf(session, {
    gnDocketOC: docketValue,
    event: 'gnDocketOC',
    'event.gnDocketOC':
      '<m xmlns="http://oracle.com/richClient/comm"><k v="autoSubmit"><b>1</b></k><k v="suppressMessageShow"><s>true</s></k></m>',
    'oracle.adf.view.rich.PROCESS': 'gnDocketOC',
  });
}

async function selectHearingRowOnSession(session: AdfSession, hearingRowKey: string): Promise<{
  xml: string;
  expired: boolean;
}> {
  const prevRow = session.selectedHearingRowKey;
  const removedXml =
    prevRow !== null && prevRow !== hearingRowKey
      ? `<s s="1"><s>${prevRow}</s></s>`
      : '<s s="0"></s>';

  session.selectedHearingRowKey = hearingRowKey;
  return postAdf(session, {
    'oracle.adf.view.rich.DELTAS': `{docketTable={selectedRowKeys=${hearingRowKey}}}`,
    event: 'docketTable',
    'event.docketTable': `<m xmlns="http://oracle.com/richClient/comm"><k v="type"><s>selection</s></k><k v="addedSet"><s s="1"><s>${hearingRowKey}</s></s></k><k v="removedSet">${removedXml}</k></m>`,
    'oracle.adf.view.rich.PROCESS': 'docketTable',
  });
}

async function ensureSessionState(opts: {
  sessionId?: string;
  officeValue?: string;
  courtValue?: string;
  docketValue?: string;
  hearingRowKey?: string;
  forceFresh?: boolean;
}): Promise<AdfSession> {
  let session = !opts.forceFresh && opts.sessionId ? sessions.get(opts.sessionId) : undefined;
  if (!session) {
    session = await createSession();
  }

  if (opts.officeValue && session.selectedOffice !== opts.officeValue) {
    const r = await selectOfficeOnSession(session, opts.officeValue);
    if (r.expired && !opts.forceFresh) {
      return ensureSessionState({ ...opts, forceFresh: true });
    }
  }

  if (opts.courtValue && session.selectedCourt !== opts.courtValue) {
    const r = await selectCourtOnSession(session, opts.courtValue);
    if (r.expired && !opts.forceFresh) {
      return ensureSessionState({ ...opts, forceFresh: true });
    }
  }

  if (opts.docketValue && session.selectedDocket !== opts.docketValue) {
    const r = await selectDocketOnSession(session, opts.docketValue);
    if (r.expired && !opts.forceFresh) {
      return ensureSessionState({ ...opts, forceFresh: true });
    }
  }

  if (opts.hearingRowKey !== undefined && session.selectedHearingRowKey !== opts.hearingRowKey) {
    const r = await selectHearingRowOnSession(session, opts.hearingRowKey);
    if (r.expired && !opts.forceFresh) {
      return ensureSessionState({ ...opts, forceFresh: true });
    }
  }

  return session;
}

export async function initCriminalDockets(): Promise<{
  sessionId: string;
  dateFrom: string;
  dateTo: string;
  offices: DocketSelectOption[];
}> {
  const session = await createSession();
  return {
    sessionId: session.id,
    dateFrom: session.dateFrom,
    dateTo: session.dateTo,
    offices: session.offices,
  };
}

export async function getCriminalCourts(params: {
  sessionId?: string;
  officeValue: string;
}): Promise<{ sessionId: string; courts: DocketSelectOption[] }> {
  let session = params.sessionId ? sessions.get(params.sessionId) : undefined;
  if (!session) session = await createSession();

  let res = await selectOfficeOnSession(session, params.officeValue);
  if (res.expired) {
    session = await createSession();
    res = await selectOfficeOnSession(session, params.officeValue);
  }

  return {
    sessionId: session.id,
    courts: parseSelectOptions(res.xml, 'ccrOC'),
  };
}

export async function getCriminalDocketsList(params: {
  sessionId?: string;
  officeValue: string;
  courtValue: string;
}): Promise<{ sessionId: string; dockets: DocketSelectOption[] }> {
  let session = await ensureSessionState({
    sessionId: params.sessionId,
    officeValue: params.officeValue,
  });

  let res = await selectCourtOnSession(session, params.courtValue);
  if (res.expired) {
    session = await ensureSessionState({ officeValue: params.officeValue, forceFresh: true });
    res = await selectCourtOnSession(session, params.courtValue);
  }

  return {
    sessionId: session.id,
    dockets: parseSelectOptions(res.xml, 'gnDocketOC'),
  };
}

export async function getCriminalHearings(params: {
  sessionId?: string;
  officeValue: string;
  courtValue: string;
  docketValue: string;
}): Promise<{ sessionId: string; hearings: CriminalHearingItem[] }> {
  let session = await ensureSessionState({
    sessionId: params.sessionId,
    officeValue: params.officeValue,
    courtValue: params.courtValue,
  });

  let res = await selectDocketOnSession(session, params.docketValue);
  if (res.expired) {
    session = await ensureSessionState({
      officeValue: params.officeValue,
      courtValue: params.courtValue,
      forceFresh: true,
    });
    res = await selectDocketOnSession(session, params.docketValue);
  }

  return {
    sessionId: session.id,
    hearings: parseHearingsFromXml(res.xml),
  };
}

export async function getCriminalDocketLines(params: {
  sessionId?: string;
  officeValue: string;
  courtValue: string;
  docketValue: string;
  hearingRowKey: string;
}): Promise<{
  sessionId: string;
  lines: CriminalDocketLine[];
  firstLineDefendants: CriminalDefendant[];
}> {
  let session = await ensureSessionState({
    sessionId: params.sessionId,
    officeValue: params.officeValue,
    courtValue: params.courtValue,
    docketValue: params.docketValue,
  });

  let res = await selectHearingRowOnSession(session, params.hearingRowKey);
  if (res.expired) {
    session = await ensureSessionState({
      officeValue: params.officeValue,
      courtValue: params.courtValue,
      docketValue: params.docketValue,
      forceFresh: true,
    });
    res = await selectHearingRowOnSession(session, params.hearingRowKey);
  }

  return {
    sessionId: session.id,
    lines: parseDocketLinesFromXml(res.xml),
    firstLineDefendants: parseDefendantsFromXml(res.xml),
  };
}

export async function getCriminalDefendants(params: {
  sessionId?: string;
  officeValue: string;
  courtValue: string;
  docketValue: string;
  hearingRowKey: string;
  lineRowKey: string;
}): Promise<{ sessionId: string; defendants: CriminalDefendant[] }> {
  let session = await ensureSessionState({
    sessionId: params.sessionId,
    officeValue: params.officeValue,
    courtValue: params.courtValue,
    docketValue: params.docketValue,
    hearingRowKey: params.hearingRowKey,
  });

  const postDefendants = (s: AdfSession) =>
    postAdf(s, {
      'oracle.adf.view.rich.DELTAS': `{docketLineTable={selectedRowKeys=${params.lineRowKey}}}`,
      event: 'docketLineTable',
      'event.docketLineTable': `<m xmlns="http://oracle.com/richClient/comm"><k v="type"><s>selection</s></k><k v="addedSet"><s s="1"><s>${params.lineRowKey}</s></s></k><k v="removedSet"><s s="0"></s></k></m>`,
      'oracle.adf.view.rich.PROCESS': 'docketLineTable',
    });

  let res = await postDefendants(session);
  if (res.expired) {
    session = await ensureSessionState({
      officeValue: params.officeValue,
      courtValue: params.courtValue,
      docketValue: params.docketValue,
      hearingRowKey: params.hearingRowKey,
      forceFresh: true,
    });
    res = await postDefendants(session);
  }

  return {
    sessionId: session.id,
    defendants: parseDefendantsFromXml(res.xml),
  };
}
