/**
 * main.js
 * Application controller: loads data/filings.json, manages UI state,
 * wires the Inspect / Load JSON modal (upload, paste, drag-drop, edge-case presets, export).
 */

import { parseFilingsInput } from './parser.js';
import { analyzeFilings, buildViewModel } from './analyzer.js';
import { renderApp, renderEmptyOrError, renderTimeline } from './ui.js';
import { SAMPLE_EMPTY, SAMPLE_MALFORMED, SAMPLE_DIRTY, generateStressTestJSON } from './samples.js';

const DEFAULT_DATA_URL = './data/filings.json';

const state = {
  rawJsonText: '',
  defaultJsonText: '',
  parsed: null,
  analysis: null,
  unitMode: 'crores',
  suspectUnitMode: 'adjusted', // 'adjusted' | 'as_filed' | 'exclude'
  activeChapter: null,
  timelineFilter: 'all',
  timelineQuery: '',
  timelineSort: 'desc', // 'desc' newest first by default for business owners & CAs
  timelineExpandedCount: 12,
  showAllFindings: false,
};

const appRoot = document.getElementById('app-root');
const modal = document.getElementById('data-modal');
const jsonTextarea = document.getElementById('json-input');
const fileInput = document.getElementById('file-input');
const dropZone = document.getElementById('drop-zone');

function loadFromRawText(text) {
  state.rawJsonText = text;
  state.parsed = parseFilingsInput(text);
  state.analysis = state.parsed.status === 'ok' ? analyzeFilings(state.parsed) : null;
  state.activeChapter = null;
  state.timelineFilter = 'all';
  state.timelineQuery = '';
  state.timelineExpandedCount = 12;
  state.showAllFindings = false;
  render();
}

function render() {
  if (!state.parsed || state.parsed.status !== 'ok' || !state.analysis?.ok) {
    renderEmptyOrError(appRoot, state.parsed || { status: 'empty', inputIssues: [], rejectedRecords: [] }, {
      onLoadDefault: () => {
        if (state.defaultJsonText) loadFromRawText(state.defaultJsonText);
        else initDefaultData();
      },
      onOpenLoader: openModal,
    });
    return;
  }

  const vm = buildViewModel(state.analysis, state.unitMode, state.suspectUnitMode);
  renderApp(appRoot, state.analysis, vm, state, {
    onChangeUnit: (u) => {
      state.unitMode = u;
      render();
    },
    onChangeSuspectMode: (m) => {
      state.suspectUnitMode = m;
      render();
    },
    onSelectChapter: (idx) => {
      state.activeChapter = state.activeChapter === idx ? null : idx;
      render();
    },
    onChangeFilter: (f) => {
      state.timelineFilter = f;
      state.timelineExpandedCount = 12;
      render();
    },
    onToggleSort: () => {
      state.timelineSort = state.timelineSort === 'desc' ? 'asc' : 'desc';
      render();
    },
    onShowMoreYears: () => {
      state.timelineExpandedCount += 15;
      renderTimelineOnly();
    },
    onToggleAllFindings: () => {
      state.showAllFindings = !state.showAllFindings;
      render();
    },
    onSearch: (q) => {
      state.timelineQuery = q;
      state.timelineExpandedCount = 30;
      renderTimelineOnly();
    },
    onJumpToFY: (fy) => {
      // Ensure the FY is visible in the timeline before scrolling
      state.timelineFilter = 'all';
      state.timelineQuery = '';
      state.timelineExpandedCount = Math.max(state.timelineExpandedCount, state.analysis.timelineYears.length);
      render();
      const target = document.getElementById(`fy-${fy}`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.remove('is-flash');
        void target.offsetWidth;
        target.classList.add('is-flash');
      }
    },
  });
}

function renderTimelineOnly() {
  const container = document.getElementById('timeline-content');
  if (!container || !state.analysis?.ok) return;
  const vm = buildViewModel(state.analysis, state.unitMode, state.suspectUnitMode);
  container.innerHTML = renderTimeline(state.analysis, vm, state);
  container.querySelector('[data-action="show-more-years"]')?.addEventListener('click', () => {
    state.timelineExpandedCount += 15;
    renderTimelineOnly();
  });
}

function openModal() {
  jsonTextarea.value = state.rawJsonText || state.defaultJsonText || '';
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
  setTimeout(() => jsonTextarea.focus(), 50);
}

function closeModal() {
  modal.hidden = true;
  document.body.style.overflow = '';
}

function downloadNormalizedJSON() {
  if (!state.analysis?.ok) return;
  const payload = {
    company: state.analysis.company,
    generated_at: new Date().toISOString(),
    summary: {
      raw_records: state.analysis.totalRawCount,
      unique_records: state.analysis.uniqueCount,
      duplicates_removed: state.analysis.duplicatesRemoved,
      superseded_revisions: state.analysis.supersededCount,
      missing_accounts_fys: state.analysis.missingAccountsFYs,
      missing_annual_return_fys: state.analysis.missingAnnualReturnFYs,
      findings_count: state.analysis.findings.length,
    },
    findings: state.analysis.findings.map((f) => ({
      id: f.id,
      severity: f.severity,
      category: f.category,
      title: f.title,
      what_found: f.whatFound,
      how_handled: f.howHandled,
    })),
    financials_by_year: state.analysis.baseFinancials.map((f) => ({
      financial_year: f.fy,
      has_accounts: f.hasAccounts,
      has_annual_return: f.hasAnnualReturn,
      revenue_inr: f.account?.revenueInr ?? null,
      profit_inr: f.account?.profitInr ?? null,
      suspect_unit: f.account?.suspectUnit ?? null,
      filing_id: f.account?.id ?? null,
      filed_iso: f.account?.filedIso ?? null,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${state.analysis.company.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-normalized.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bindChrome() {
  document.getElementById('btn-open-loader')?.addEventListener('click', openModal);
  document.getElementById('btn-print')?.addEventListener('click', () => window.print());
  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('modal-cancel')?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });

  document.getElementById('btn-apply-json')?.addEventListener('click', () => {
    loadFromRawText(jsonTextarea.value);
    closeModal();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('btn-export-normalized')?.addEventListener('click', downloadNormalizedJSON);

  // Preset buttons
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      if (p === 'default') jsonTextarea.value = state.defaultJsonText;
      else if (p === 'empty') jsonTextarea.value = SAMPLE_EMPTY;
      else if (p === 'malformed') jsonTextarea.value = SAMPLE_MALFORMED;
      else if (p === 'dirty') jsonTextarea.value = SAMPLE_DIRTY;
      else if (p === 'stress') jsonTextarea.value = generateStressTestJSON();
    });
  });

  // File picker
  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readJsonFile(file);
    fileInput.value = '';
  });

  // Drag & drop
  if (dropZone) {
    ['dragenter', 'dragover'].forEach((ev) =>
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropZone.classList.add('is-dragover');
      })
    );
    ['dragleave', 'drop'].forEach((ev) =>
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-dragover');
      })
    );
    dropZone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) readJsonFile(file);
    });
  }
}

function readJsonFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    jsonTextarea.value = String(reader.result ?? '');
  };
  reader.onerror = () => {
    jsonTextarea.value = '';
    alert('Could not read the selected file.');
  };
  reader.readAsText(file);
}

async function initDefaultData() {
  try {
    const res = await fetch(DEFAULT_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    state.defaultJsonText = text;
    loadFromRawText(text);
  } catch (err) {
    state.parsed = {
      ok: false,
      status: 'error',
      parseError: `Failed to fetch default sample (${err.message}). You can paste or upload filings.json manually using "Load JSON".`,
      inputIssues: [],
      rejectedRecords: [],
    };
    render();
  }
}

bindChrome();
initDefaultData();
