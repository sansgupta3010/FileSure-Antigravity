/**
 * ui.js
 * Safe DOM rendering for all report sections.
 * Every dynamic value is escaped via esc() before insertion to prevent XSS.
 */

import { formatINR, formatPrettyDate, formatRawUnit } from './analyzer.js';
import { renderRevenueProfitChart, renderMarginChart } from './charts.js';

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICONS = {
  alert: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10 3.2L2.4 16.5h15.2L10 3.2z" stroke-linejoin="round"/><path d="M10 8v4m0 2.6v.1" stroke-linecap="round"/></svg>`,
  check: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-7.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  info: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M10 9v4.5M10 6.5v.1" stroke-linecap="round"/></svg>`,
  chevron: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 8l4 4 4-4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  building: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3.5" y="3" width="9" height="14" rx="1.2"/><path d="M12.5 8h4v9h-4M6.5 6.5h1M9 6.5h1M6.5 9.5h1M9 9.5h1M6.5 12.5h1M9 12.5h1" stroke-linecap="round"/></svg>`,
  users: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="7.5" cy="7" r="2.8"/><path d="M2.5 16c0-2.6 2.2-4.2 5-4.2s5 1.6 5 4.2" stroke-linecap="round"/><circle cx="13.5" cy="7.5" r="2.2"/><path d="M13 12c2.2 0 4.2 1.3 4.5 3.6" stroke-linecap="round"/></svg>`,
  bank: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2.5 8L10 3l7.5 5H2.5zM4 8v6.5M8 8v6.5M12 8v6.5M16 8v6.5M2.5 16.5h15" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  coins: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><ellipse cx="10" cy="5.5" rx="6" ry="2.5"/><path d="M4 5.5v4.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5.5M4 10v4.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V10"/></svg>`,
  empty: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2V7z"/><path d="M9 13h6" stroke-linecap="round"/></svg>`,
};

export function renderEmptyOrError(root, parsed, handlers) {
  const isError = parsed.status === 'error';
  const issues = parsed.inputIssues || [];
  const rejected = parsed.rejectedRecords || [];

  root.innerHTML = `
    <section class="state-card ${isError ? 'state-error' : 'state-empty'}" role="status">
      <div class="state-icon">${isError ? ICONS.alert : ICONS.empty}</div>
      <h1>${isError ? 'We couldn’t read this filings file' : 'No filings to tell a story yet'}</h1>
      <p class="state-desc">
        ${
          isError
            ? esc(parsed.parseError || 'The input did not match the expected filings JSON format.')
            : esc(
                parsed.company
                  ? `${parsed.company} has 0 recorded filings in this dataset.`
                  : 'Paste or upload a company’s filings JSON to generate its year-by-year story, charts, and data-quality audit.'
              )
        }
      </p>
      ${
        issues.length || rejected.length
          ? `<ul class="state-list">
              ${issues.map((i) => `<li><strong>${esc(i.code)}:</strong> ${esc(i.message)}</li>`).join('')}
              ${rejected.slice(0, 6).map((r) => `<li><strong>Row ${r.rawIndex + 1}:</strong> ${esc(r.reason)}</li>`).join('')}
             </ul>`
          : ''
      }
      <div class="state-actions">
        <button type="button" class="btn btn-primary" data-action="load-default">Load Tarangini sample</button>
        <button type="button" class="btn btn-secondary" data-action="open-loader">Inspect / edit JSON</button>
      </div>
    </section>
  `;

  root.querySelector('[data-action="load-default"]')?.addEventListener('click', handlers.onLoadDefault);
  root.querySelector('[data-action="open-loader"]')?.addEventListener('click', handlers.onOpenLoader);
}

export function renderApp(root, analysis, vm, state, handlers) {
  const { unitMode, suspectUnitMode, activeChapter, timelineFilter, timelineQuery, timelineSort, timelineExpandedCount, showAllFindings } = state;

  const totalIssues = analysis.severityCounts.critical + analysis.severityCounts.warning;
  const healthTone = analysis.severityCounts.critical > 0 ? 'crit' : analysis.severityCounts.warning > 0 ? 'warn' : 'ok';
  const healthLabel =
    totalIssues > 0
      ? `${analysis.findings.length} audit checks · ${analysis.severityCounts.critical} critical`
      : 'All records clean';

  const latest = vm.latest;
  const cagrSubtitle =
    vm.cagrPct !== null
      ? `${vm.multiple ? `${vm.multiple.toFixed(1)}×` : ''} since FY ${vm.firstFull.fy}${vm.first?.isPartialFirstYear ? ' (excl. partial yr)' : ''}`
      : 'Need 2+ full financial years';

  const accountsCount = analysis.fullFYList.length - analysis.missingAccountsFYs.length;
  const returnsCount = analysis.fullFYList.length - analysis.missingAnnualReturnFYs.length;

  root.innerHTML = `
    <!-- Company Dossier Header -->
    <section class="hero" id="overview">
      <div class="hero-top">
        <div class="eyebrow-row">
          <span class="eyebrow-chip">${esc(analysis.note ? 'Sample record · Simulated data' : 'Uploaded company record')}</span>
          ${
            analysis.incorporation?.filedIso
              ? `<span class="eyebrow-meta">Incorporated ${esc(formatPrettyDate(analysis.incorporation.filedIso))}</span>`
              : ''
          }
          <span class="eyebrow-meta">${analysis.totalRawCount} raw → ${analysis.uniqueCount} unique filings</span>
        </div>
        <a href="#audit" class="health-pill health-${healthTone}" title="Jump to data quality audit">
          <span class="health-dot"></span>
          <span>${esc(healthLabel)}</span>
        </a>
      </div>

      <h1 class="company-title">${esc(analysis.company)}</h1>

      <!-- 1-Minute Executive Story -->
      <div class="story-card">
        <div class="story-label">
          ${ICONS.building}
          <span>The company in 60 seconds</span>
        </div>
        <div class="story-body">
          ${vm.storyParagraphs.map((p) => `<p>${esc(p)}</p>`).join('')}
        </div>
        ${
          vm.chapters.length
            ? `<div class="chapter-strip" role="tablist" aria-label="Highlight company era">
                ${vm.chapters
                  .map(
                    (ch, idx) => `
                    <button type="button" class="chapter-pill tone-${ch.tone} ${activeChapter === idx ? 'is-active' : ''}" data-chapter="${idx}">
                      <span class="ch-period">${esc(ch.label)}</span>
                      <span class="ch-title">${esc(ch.title)}</span>
                    </button>`
                  )
                  .join('')}
                ${
                  activeChapter !== null
                    ? `<button type="button" class="chapter-reset" data-chapter-reset>Clear focus</button>`
                    : ''
                }
              </div>`
            : ''
        }
      </div>
    </section>

    <!-- KPI Strip -->
    <section class="kpi-grid" aria-label="Key financial metrics">
      <div class="kpi-card">
        <div class="kpi-label">Latest revenue ${latest ? `(FY ${esc(latest.fy)})` : ''}</div>
        <div class="kpi-value">${latest ? esc(formatINR(latest.revInr, unitMode)) : '—'}</div>
        <div class="kpi-sub ${latest?.yoyRevPct !== null && latest.yoyRevPct >= 0 ? 'sub-pos' : ''}">
          ${
            latest?.yoyRevPct !== null
              ? `${latest.yoyRevPct >= 0 ? '+' : '−'}${Math.abs(latest.yoyRevPct).toFixed(1)}% ${esc(latest.yoyLabel)}`
              : 'Baseline filing'
          }
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">Latest net profit ${latest ? `(FY ${esc(latest.fy)})` : ''}</div>
        <div class="kpi-value ${(latest?.profInr ?? 0) < 0 ? 'val-neg' : ''}">${latest?.profInr !== null && latest ? esc(formatINR(latest.profInr, unitMode)) : '—'}</div>
        <div class="kpi-sub">
          ${latest?.marginPct !== null && latest ? `${latest.marginPct.toFixed(1)}% margin · ` : ''}Cum. ${esc(formatINR(vm.cumulativeProfitInr, unitMode))}${analysis.hasSuspectUnits && suspectUnitMode === 'adjusted' ? '*' : ''}
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">Revenue growth (CAGR)</div>
        <div class="kpi-value">${vm.cagrPct !== null ? `${vm.cagrPct.toFixed(1)}%` : '—'}</div>
        <div class="kpi-sub">${esc(cagrSubtitle)}</div>
      </div>

      <div class="kpi-card kpi-card-audit">
        <div class="kpi-label">Filing coverage</div>
        <div class="kpi-value">${accountsCount}/${analysis.fullFYList.length} <span class="kpi-unit">FY accounts</span></div>
        <div class="kpi-sub">
          ${returnsCount}/${analysis.fullFYList.length} annual returns · <a href="#audit" class="inline-link">${analysis.findings.length} checks</a>
        </div>
      </div>
    </section>

    <!-- Financials & Controls -->
    <section class="section" id="financials">
      <div class="section-head">
        <div>
          <h2>Revenue, profit &amp; margin</h2>
          <p class="section-sub">All figures normalized internally to exact rupees. Missing years remain open gaps — never interpolated.</p>
        </div>

        <div class="controls-bar">
          <div class="segmented" role="group" aria-label="Display unit">
            <button type="button" class="seg-btn ${unitMode === 'crores' ? 'is-active' : ''}" data-unit="crores">₹ Crores</button>
            <button type="button" class="seg-btn ${unitMode === 'lakhs' ? 'is-active' : ''}" data-unit="lakhs">₹ Lakhs</button>
          </div>
        </div>
      </div>

      ${
        analysis.hasSuspectUnits
          ? renderSuspectUnitBanner(analysis.suspectRecords[0], suspectUnitMode)
          : ''
      }

      <div class="charts-grid">
        <div class="card chart-card">
          <div class="card-head">
            <div>
              <h3>Revenue vs net profit</h3>
              <p class="card-sub">Hover or tap any year for filing details. Click a year to jump to its filings.</p>
            </div>
            <div class="chart-legend">
              <span><i class="lg-swatch lg-rev"></i>Revenue</span>
              <span><i class="lg-swatch lg-prof"></i>Profit</span>
              <span><i class="lg-swatch lg-loss"></i>Loss</span>
              ${analysis.hasSuspectUnits ? `<span><i class="lg-swatch lg-warn"></i>Suspect unit</span>` : ''}
              ${analysis.missingAccountsFYs.length ? `<span><i class="lg-swatch lg-gap"></i>Not filed</span>` : ''}
            </div>
          </div>
          <div class="chart-scroll" id="chart-revenue"></div>
        </div>

        <div class="card chart-card chart-card-side">
          <div class="card-head">
            <div>
              <h3>Net profit margin</h3>
              <p class="card-sub">Line breaks cleanly across missing or excluded financial years.</p>
            </div>
          </div>
          <div class="chart-scroll" id="chart-margin"></div>
        </div>
      </div>
    </section>

    <!-- Data Quality & Forensic Audit -->
    <section class="section" id="audit">
      <div class="section-head">
        <div>
          <h2>Problems hidden in the data</h2>
          <p class="section-sub">Every anomaly we detected in the raw JSON, why it matters, and the exact rule used to handle it.</p>
        </div>
        <div class="severity-strip">
          <span class="sev-chip sev-critical">${analysis.severityCounts.critical} Critical</span>
          <span class="sev-chip sev-warning">${analysis.severityCounts.warning} Warning</span>
          <span class="sev-chip sev-resolved">${analysis.severityCounts.resolved} Resolved</span>
          <span class="sev-chip sev-info">${analysis.severityCounts.info} Note</span>
        </div>
      </div>

      ${renderFindingsList(analysis.findings, unitMode, showAllFindings)}
    </section>

    <!-- Filing Compliance Matrix -->
    <section class="section" id="matrix">
      <div class="card">
        <div class="card-head">
          <div>
            <h3>Filing compliance matrix</h3>
            <p class="card-sub">At-a-glance status across ${analysis.fullFYList.length} Indian financial years (1 Apr – 31 Mar).</p>
          </div>
          <div class="chart-legend">
            <span><i class="mx-dot mx-ok"></i>Filed</span>
            <span><i class="mx-dot mx-rev"></i>Revised</span>
            <span><i class="mx-dot mx-warn"></i>Flagged</span>
            <span><i class="mx-dot mx-miss"></i>Missing</span>
          </div>
        </div>
        <div class="matrix-scroll">
          ${renderComplianceMatrix(analysis.baseFinancials)}
        </div>
      </div>
    </section>

    <!-- Company Snapshot (Directors, Capital, Loans) -->
    <section class="section" id="snapshot">
      <div class="section-head">
        <div>
          <h2>Governance, capital &amp; debt</h2>
          <p class="section-sub">Synthesized from incorporation, share allotment, director change, and charge filings.</p>
        </div>
      </div>

      <div class="snapshot-grid">
        ${renderDirectorsCard(analysis)}
        ${renderCapitalCard(analysis, unitMode)}
        ${renderLoansCard(analysis, unitMode)}
      </div>
    </section>

    <!-- Year-by-Year Story & Filing Timeline -->
    <section class="section" id="timeline">
      <div class="section-head">
        <div>
          <h2>Year-by-year filing story</h2>
          <p class="section-sub">Sorted chronologically by normalized date and grouped into Indian financial years.</p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-sort">
          ${timelineSort === 'desc' ? 'Newest first ↓' : 'Oldest first ↑'}
        </button>
      </div>

      <div class="timeline-toolbar">
        <div class="filter-pills" role="group" aria-label="Filter filings">
          ${[
            ['all', 'All'],
            ['accounts', 'Accounts'],
            ['annual_return', 'Annual returns'],
            ['capital_loan', 'Capital & loans'],
            ['directors', 'Directors'],
            ['issues', 'Issues & gaps'],
            ['archived', 'Superseded / dup'],
          ]
            .map(
              ([key, label]) =>
                `<button type="button" class="filter-pill ${timelineFilter === key ? 'is-active' : ''}" data-filter="${key}">${esc(label)}</button>`
            )
            .join('')}
        </div>
        <div class="search-wrap">
          <input type="search" id="timeline-search" class="search-input" placeholder="Search form, ID, director, lender…" value="${esc(timelineQuery)}" aria-label="Search filings"/>
        </div>
      </div>

      <div id="timeline-content">
        ${renderTimeline(analysis, vm, state)}
      </div>
    </section>
  `;

  // Render pure SVG charts after DOM injection
  const highlightYears = activeChapter !== null && vm.chapters[activeChapter] ? vm.chapters[activeChapter].years : null;
  const revContainer = root.querySelector('#chart-revenue');
  const marginContainer = root.querySelector('#chart-margin');
  if (revContainer) {
    renderRevenueProfitChart(revContainer, vm, {
      highlightYears,
      onSelectFY: (fy) => handlers.onJumpToFY(fy),
    });
  }
  if (marginContainer) {
    renderMarginChart(marginContainer, vm, {
      highlightYears,
      onSelectFY: (fy) => handlers.onJumpToFY(fy),
    });
  }

  // Bind UI controls
  root.querySelectorAll('[data-unit]').forEach((btn) =>
    btn.addEventListener('click', () => handlers.onChangeUnit(btn.dataset.unit))
  );
  root.querySelectorAll('[data-suspect-mode]').forEach((btn) =>
    btn.addEventListener('click', () => handlers.onChangeSuspectMode(btn.dataset.suspectMode))
  );
  root.querySelectorAll('[data-chapter]').forEach((btn) =>
    btn.addEventListener('click', () => handlers.onSelectChapter(Number(btn.dataset.chapter)))
  );
  root.querySelector('[data-chapter-reset]')?.addEventListener('click', () => handlers.onSelectChapter(null));
  root.querySelectorAll('[data-filter]').forEach((btn) =>
    btn.addEventListener('click', () => handlers.onChangeFilter(btn.dataset.filter))
  );
  root.querySelector('[data-action="toggle-sort"]')?.addEventListener('click', handlers.onToggleSort);
  root.querySelector('[data-action="show-more-years"]')?.addEventListener('click', handlers.onShowMoreYears);
  root.querySelector('[data-action="toggle-findings"]')?.addEventListener('click', handlers.onToggleAllFindings);
  root.querySelectorAll('[data-matrix-fy]').forEach((el) =>
    el.addEventListener('click', () => handlers.onJumpToFY(el.dataset.matrixFy))
  );

  const searchInput = root.querySelector('#timeline-search');
  if (searchInput) {
    let timer;
    searchInput.addEventListener('input', (e) => {
      clearTimeout(timer);
      const val = e.target.value;
      timer = setTimeout(() => handlers.onSearch(val), 140);
    });
  }

  // Keep reference to satisfy unused parameter warning
  void timelineExpandedCount;
}

function renderSuspectUnitBanner(rec, mode) {
  const s = rec.suspectUnit;
  return `
    <div class="anomaly-banner" role="region" aria-label="Suspected unit mismatch control">
      <div class="anomaly-banner-copy">
        <span class="anomaly-icon">${ICONS.alert}</span>
        <div>
          <strong>Suspected unit error in FY ${esc(rec.financialYear)} (${esc(rec.id)})</strong>
          <p>
            Filed as <code>${esc(rec.revenueRaw)}</code> revenue / <code>${esc(rec.profitRaw)}</code> profit in <strong>${esc(s.filedUnit)}</strong>,
            yet its ${s.marginPct !== null ? `${s.marginPct.toFixed(1)}%` : ''} margin and surrounding years strongly indicate <strong>${esc(s.suggestedUnit)}</strong> (100× difference).
            Choose how to display it — the raw filing is never silently altered:
          </p>
        </div>
      </div>
      <div class="segmented segmented-amber" role="group" aria-label="Interpret suspected unit filing">
        <button type="button" class="seg-btn ${mode === 'adjusted' ? 'is-active' : ''}" data-suspect-mode="adjusted">Probable ${esc(s.suggestedUnit)}*</button>
        <button type="button" class="seg-btn ${mode === 'as_filed' ? 'is-active' : ''}" data-suspect-mode="as_filed">As filed (${esc(s.filedUnit)})</button>
        <button type="button" class="seg-btn ${mode === 'exclude' ? 'is-active' : ''}" data-suspect-mode="exclude">Exclude</button>
      </div>
    </div>
  `;
}

function renderFindingsList(findings, unitMode, showAllFindings) {
  if (!findings.length) {
    return `<div class="card empty-inline">${ICONS.check}<span>No data-quality problems detected in this dataset.</span></div>`;
  }
  const visible = showAllFindings ? findings : findings.slice(0, 8);
  const hiddenCount = findings.length - visible.length;

  return `
    <div class="findings-grid">
      ${visible
        .map(
          (f, idx) => `
          <details class="finding-card sev-border-${esc(f.severity)}" ${idx < 3 || f.severity === 'critical' ? 'open' : ''}>
            <summary class="finding-summary">
              <div class="finding-summary-left">
                <span class="sev-pill sev-${esc(f.severity)}">${esc(f.shortLabel || f.severity)}</span>
                <span class="finding-title">${esc(f.title)}</span>
              </div>
              <span class="finding-chevron">${ICONS.chevron}</span>
            </summary>
            <div class="finding-body">
              <div class="finding-cols">
                <div>
                  <div class="fc-label">What we found</div>
                  <p>${esc(f.whatFound)}</p>
                </div>
                <div>
                  <div class="fc-label">Why it matters</div>
                  <p>${esc(f.whyItMatters)}</p>
                </div>
                <div>
                  <div class="fc-label">How we handled it</div>
                  <p>${esc(f.howHandled)}</p>
                </div>
              </div>
              ${
                f.comparison?.length
                  ? `<div class="diff-wrap">
                      ${f.comparison
                        .map(
                          (cmp) => `
                          <div class="diff-box">
                            <div class="diff-head">${esc(cmp.label)}</div>
                            <table class="diff-table">
                              <thead><tr><th>Record</th><th>ID</th><th>Date</th>${cmp.rows[0]?.rev !== undefined ? '<th>Revenue</th><th>Profit</th>' : '<th>Detail</th>'}</tr></thead>
                              <tbody>
                                ${cmp.rows
                                  .map(
                                    (row) => `
                                    <tr>
                                      <td><strong>${esc(row.tag)}</strong></td>
                                      <td class="mono">${esc(row.id)}</td>
                                      <td class="mono">${esc(row.date || '—')}</td>
                                      ${
                                        row.rev !== undefined
                                          ? `<td class="mono">${esc(formatINR(row.rev, unitMode))}</td><td class="mono">${esc(formatINR(row.prof, unitMode))}</td>`
                                          : `<td>${esc(row.value || '—')}</td>`
                                      }
                                    </tr>`
                                  )
                                  .join('')}
                              </tbody>
                            </table>
                          </div>`
                        )
                        .join('')}
                    </div>`
                  : ''
              }
              ${
                f.details?.length && !f.comparison?.length
                  ? `<ul class="finding-details">${f.details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`
                  : ''
              }
            </div>
          </details>`
        )
        .join('')}
    </div>
    ${
      hiddenCount > 0 || showAllFindings && findings.length > 8
        ? `<div class="center-action"><button type="button" class="btn btn-secondary btn-sm" data-action="toggle-findings">${showAllFindings ? 'Show fewer checks' : `Show ${hiddenCount} more audit checks`}</button></div>`
        : ''
    }
  `;
}

function renderComplianceMatrix(baseFinancials) {
  if (!baseFinancials.length) return '<div class="chart-empty">No financial years found.</div>';

  const cell = (status, label, fy) =>
    `<td><button type="button" class="mx-cell mx-${status}" data-matrix-fy="${esc(fy)}" title="FY ${esc(fy)}: ${esc(label)}">${esc(label)}</button></td>`;

  return `
    <table class="matrix-table">
      <thead>
        <tr>
          <th>Filing type</th>
          ${baseFinancials.map((f) => `<th>${esc(f.fy.slice(2))}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="mx-row-label">Accounts</td>
          ${baseFinancials
            .map((f) => {
              if (!f.hasAccounts) return cell('miss', '—', f.fy);
              if (f.hasSuspectUnit) return cell('warn', 'Unit!', f.fy);
              if (f.isRevised) return cell('rev', 'Rev.', f.fy);
              if (f.isLate) return cell('warn', 'Late', f.fy);
              return cell('ok', '✓', f.fy);
            })
            .join('')}
        </tr>
        <tr>
          <td class="mx-row-label">Annual return</td>
          ${baseFinancials
            .map((f) => (f.hasAnnualReturn ? cell('ok', '✓', f.fy) : cell('miss', '—', f.fy)))
            .join('')}
        </tr>
        <tr>
          <td class="mx-row-label">Other events</td>
          ${baseFinancials
            .map((f) => {
              if (f.hasConflict) return cell('warn', `${f.otherEventsCount}!`, f.fy);
              if (f.otherEventsCount > 0) return cell('info', String(f.otherEventsCount), f.fy);
              return `<td class="mx-empty-td">·</td>`;
            })
            .join('')}
        </tr>
      </tbody>
    </table>
  `;
}

function renderDirectorsCard(analysis) {
  return `
    <div class="card snap-card">
      <div class="snap-head">${ICONS.users}<h3>Directors</h3></div>
      ${
        analysis.directors.length
          ? `<ul class="snap-list">
              ${analysis.directors
                .map(
                  (d) => `
                  <li>
                    <div class="snap-item-main">
                      <strong>${esc(d.name)}</strong>
                      <span class="mini-badge ${d.active ? 'mb-ok' : 'mb-neutral'}">${d.active ? 'Active' : 'Left'}</span>
                    </div>
                    <div class="snap-item-sub">
                      ${d.joined ? `Joined ${esc(formatPrettyDate(d.joined))}` : 'Start date unknown'}
                      ${d.left ? ` · Left ${esc(formatPrettyDate(d.left))}` : ''}
                    </div>
                  </li>`
                )
                .join('')}
             </ul>`
          : `<p class="snap-empty">No director records found.</p>`
      }
      <p class="snap-footnote">Derived from incorporation and director-change filings${analysis.missingAnnualReturnFYs.length ? '; missing recent annual returns leave current board unverified.' : '.'}</p>
    </div>
  `;
}

function renderCapitalCard(analysis, unitMode) {
  const totalRaised = analysis.capitalEvents.reduce((s, e) => s + (e.amountInr || 0), 0);
  const sh = analysis.shareholderHistory;
  return `
    <div class="card snap-card">
      <div class="snap-head">${ICONS.coins}<h3>Capital &amp; equity</h3></div>
      ${
        analysis.capitalEvents.length
          ? `<div class="snap-highlight">Total recorded inflow: <strong>${esc(formatINR(totalRaised, unitMode === 'crores' ? 'lakhs' : unitMode))}</strong></div>
             <ul class="snap-list">
               ${analysis.capitalEvents
                 .slice(0, 6)
                 .map(
                   (e) => `
                   <li>
                     <div class="snap-item-main">
                       <strong>${esc(e.label)}</strong>
                       <span class="mono">${esc(formatINR(e.amountInr, 'lakhs'))}</span>
                     </div>
                     <div class="snap-item-sub">
                       ${esc(formatPrettyDate(e.date))} · <span class="mono">${esc(e.id)}</span>
                       ${e.shares ? ` · ${e.shares.toLocaleString('en-IN')} shares${e.impliedPriceInr ? ` (~₹${Math.round(e.impliedPriceInr)}/sh)` : ''}` : ''}
                     </div>
                   </li>`
                 )
                 .join('')}
             </ul>`
          : `<p class="snap-empty">No capital or share allotment records found.</p>`
      }
      ${
        sh.length
          ? `<p class="snap-footnote">Shareholders in filed annual returns: ${sh.map((x) => `${x.shareholders} (FY ${esc(x.fy)})`).join(' → ')}.</p>`
          : `<p class="snap-footnote">No shareholder counts recorded (annual returns missing).</p>`
      }
    </div>
  `;
}

function renderLoansCard(analysis, unitMode) {
  return `
    <div class="card snap-card">
      <div class="snap-head">${ICONS.bank}<h3>Loans &amp; charges</h3></div>
      ${
        analysis.loanPairs.length
          ? `<ul class="snap-list">
              ${analysis.loanPairs
                .slice(0, 6)
                .map(
                  (l) => `
                  <li>
                    <div class="snap-item-main">
                      <strong>${esc(l.lender)}</strong>
                      <span class="mini-badge ${l.conflict ? 'mb-crit' : l.status === 'repaid' ? 'mb-ok' : 'mb-info'}">
                        ${l.conflict ? 'Date conflict' : l.status === 'repaid' ? 'Repaid' : 'Registered'}
                      </span>
                    </div>
                    <div class="snap-item-sub">
                      ${esc(formatINR(l.amountInr, unitMode))}
                      ${l.registered ? ` · Reg. ${esc(formatPrettyDate(l.registered.filedIso))} (${esc(l.registered.id)})` : ''}
                      ${l.repaid ? ` · Repaid ${esc(formatPrettyDate(l.repaid.filedIso))} (${esc(l.repaid.id)})` : ''}
                    </div>
                    ${l.conflict ? `<div class="snap-alert">Repayment date is ${Math.abs(l.diffDays || 0)} days before registration. Verify charge satisfaction directly on MCA.</div>` : ''}
                  </li>`
                )
                .join('')}
             </ul>`
          : `<p class="snap-empty">No loan or charge filings recorded.</p>`
      }
      <p class="snap-footnote">A loan is only shown as "Repaid" when its satisfaction date follows its registration date.</p>
    </div>
  `;
}

function matchesFilter(r, filter) {
  const fl = r.form.toLowerCase();
  if (filter === 'all') return !r.isDuplicate && !r.isSuperseded;
  if (filter === 'accounts') return fl === 'accounts' && !r.isDuplicate;
  if (filter === 'annual_return') return fl === 'annual return' && !r.isDuplicate;
  if (filter === 'capital_loan') return ['incorporation', 'share allotment', 'loan registered', 'loan repaid', 'charge filing'].includes(fl) && !r.isDuplicate;
  if (filter === 'directors') return ['director left', 'director joined', 'incorporation'].includes(fl) && !r.isDuplicate;
  if (filter === 'issues') return r.flags.some((x) => ['suspect_unit', 'chronology_conflict', 'schema_warning', 'revised', 'late_filing', 'date_normalized', 'duplicate', 'superseded'].includes(x));
  if (filter === 'archived') return r.isDuplicate || r.isSuperseded;
  return true;
}

function matchesQuery(r, query) {
  if (!query) return true;
  const hay = [r.id, r.form, r.filedIso, r.filedRaw, r.assignedFY, r.lender, r.directorName, (r.directors || []).join(' '), r.note, r.unitRaw]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(query.toLowerCase());
}

function yearHeadline(yr, vm, unitMode) {
  if (yr.fy === 'Undated') return 'Records with missing or invalid dates';
  const s = vm.series.find((x) => x.fy === yr.fy);
  if (!s || s.status === 'missing') {
    const dirEvents = yr.records.filter((r) => ['director left', 'director joined'].includes(r.form.toLowerCase()) && !r.isDuplicate);
    if (dirEvents.length) return `Missing statutory accounts · ${dirEvents.length} director change${dirEvents.length > 1 ? 's' : ''}`;
    return 'Missing statutory accounts & annual return';
  }
  if (s.status === 'invalid') return 'Accounts filed with unreadable values';
  if (s.status === 'excluded') return 'Suspect-unit accounts excluded from charts';
  const rev = formatINR(s.revInr, unitMode);
  const prof = s.profInr !== null ? formatINR(s.profInr, unitMode) : 'N/A';
  const tag = s.status === 'adjusted' ? ' (probable unit)' : s.isPartialFirstYear ? ' (partial yr)' : s.isRevised ? ' (revised)' : '';
  return `Revenue ${rev} · Profit ${prof}${s.marginPct !== null ? ` (${s.marginPct.toFixed(1)}%)` : ''}${tag}`;
}

export function renderTimeline(analysis, vm, state) {
  const { timelineFilter, timelineQuery, timelineSort, timelineExpandedCount, unitMode } = state;

  let groups = analysis.timelineYears
    .map((yr) => {
      const filtered = yr.records.filter((r) => matchesFilter(r, timelineFilter) && matchesQuery(r, timelineQuery));
      const isMissingFY = yr.fin && !yr.fin.hasAccounts;
      const includeMissingShell = isMissingFY && (timelineFilter === 'all' || timelineFilter === 'issues' || timelineFilter === 'accounts') && !timelineQuery;
      return { ...yr, visibleRecords: filtered, includeMissingShell };
    })
    .filter((yr) => yr.visibleRecords.length > 0 || yr.includeMissingShell);

  if (timelineSort === 'desc') groups = [...groups].reverse();

  if (!groups.length) {
    return `<div class="card empty-inline">No filings match the current filter or search query.</div>`;
  }

  const totalGroups = groups.length;
  const shown = groups.slice(0, timelineExpandedCount);
  const remaining = totalGroups - shown.length;

  return `
    <div class="timeline-list">
      ${shown
        .map((yr) => {
          const isMiss = yr.fin && !yr.fin.hasAccounts;
          const totalInYear = yr.visibleRecords.length;
          // Cap per-year rows in huge stress-test datasets unless filtered
          const perYearCap = totalInYear > 20 ? 12 : totalInYear;
          const rows = yr.visibleRecords.slice(0, perYearCap);
          const extraRows = totalInYear - rows.length;

          return `
            <article class="fy-block ${isMiss ? 'fy-block-missing' : ''}" id="fy-${esc(yr.fy)}">
              <header class="fy-head">
                <div class="fy-head-left">
                  <span class="fy-badge ${isMiss ? 'fy-badge-crit' : ''}">FY ${esc(yr.fy)}</span>
                  <span class="fy-headline">${esc(yearHeadline(yr, vm, unitMode))}</span>
                </div>
                <span class="fy-count">${totalInYear} filing${totalInYear === 1 ? '' : 's'}</span>
              </header>

              <div class="fy-rows">
                ${
                  isMiss && (timelineFilter === 'all' || timelineFilter === 'issues' || timelineFilter === 'accounts')
                    ? `<div class="filing-row row-missing">
                         <div class="fr-main">
                           <span class="fr-form text-crit">Accounts &amp; Annual return not filed</span>
                           <span class="mini-badge mb-crit">Missing FY</span>
                         </div>
                         <div class="fr-sub">No financial statements exist for FY ${esc(yr.fy)} in the source JSON.</div>
                       </div>`
                    : ''
                }
                ${rows.map((r) => renderFilingRow(r, unitMode)).join('')}
                ${extraRows > 0 ? `<div class="fy-more-note">+ ${extraRows} additional routine filings in FY ${esc(yr.fy)} (narrow with search or filters to inspect).</div>` : ''}
              </div>
            </article>
          `;
        })
        .join('')}
    </div>
    ${
      remaining > 0
        ? `<div class="center-action">
             <button type="button" class="btn btn-secondary" data-action="show-more-years">Show ${Math.min(remaining, 15)} more financial years (${remaining} remaining)</button>
           </div>`
        : ''
    }
  `;
}

function renderFilingRow(r, unitMode) {
  const fl = r.form.toLowerCase();
  let detail = '';
  if (fl === 'accounts') {
    const rev = r.revenueInr !== null ? formatINR(r.revenueInr, unitMode) : 'invalid';
    const prof = r.profitInr !== null ? formatINR(r.profitInr, unitMode) : 'invalid';
    detail = `Rev ${rev} · Profit ${prof} · Raw filed: ${formatRawUnit(r.revenueRaw, r.unitRaw)} / ${formatRawUnit(r.profitRaw, r.unitRaw)}`;
    if (r.suspectUnit) {
      detail += ` → Probable ${r.suspectUnit.suggestedUnit}: ${formatINR(r.suspectUnit.revInrAdjusted, unitMode)} rev / ${formatINR(r.suspectUnit.profInrAdjusted, unitMode)} profit`;
    }
  } else if (fl === 'incorporation') {
    detail = `Directors: ${(r.directors || []).join(', ') || '—'} · Initial capital: ${formatINR(r.capitalInr, 'lakhs')}`;
  } else if (fl === 'annual return') {
    detail = `Shareholders: ${r.shareholders ?? '—'}`;
  } else if (fl === 'share allotment') {
    detail = `${r.shares ? `${r.shares.toLocaleString('en-IN')} shares` : 'Shares N/A'} · Raised ${formatINR(r.raisedInr, 'lakhs')}`;
  } else if (fl === 'loan registered' || fl === 'loan repaid') {
    detail = `Lender: ${r.lender} · Amount: ${formatINR(r.amountInr, unitMode)}`;
  } else if (fl === 'director left' || fl === 'director joined') {
    detail = `Director: ${r.directorName}`;
  } else if (r.note) {
    detail = r.note;
  }

  const badges = [];
  if (r.isDuplicate) badges.push(`<span class="mini-badge mb-neutral">Duplicate removed</span>`);
  if (r.isSuperseded) badges.push(`<span class="mini-badge mb-neutral">Superseded by ${esc(r.supersededById)}</span>`);
  if (r.flags.includes('revised')) badges.push(`<span class="mini-badge mb-info">Revised</span>`);
  if (r.flags.includes('suspect_unit')) badges.push(`<span class="mini-badge mb-crit">Suspect unit</span>`);
  if (r.flags.includes('chronology_conflict')) badges.push(`<span class="mini-badge mb-crit">Date conflict</span>`);
  if (r.flags.includes('late_filing')) badges.push(`<span class="mini-badge mb-warn">Filed late</span>`);
  if (r.flags.includes('date_normalized')) badges.push(`<span class="mini-badge mb-neutral">Date fixed (${esc(r.filedRaw)})</span>`);
  if (r.flags.includes('schema_warning')) badges.push(`<span class="mini-badge mb-warn">Field issue</span>`);

  const mutedClass = r.isDuplicate || r.isSuperseded ? 'row-muted' : '';

  return `
    <div class="filing-row ${mutedClass}">
      <div class="fr-main">
        <div class="fr-left">
          <span class="mono fr-id">${esc(r.id)}</span>
          <span class="fr-form">${esc(r.form)}</span>
          ${badges.join('')}
        </div>
        <span class="mono fr-date">${esc(r.filedIso ? formatPrettyDate(r.filedIso) : r.filedRaw || 'No date')}</span>
      </div>
      ${detail ? `<div class="fr-sub">${esc(detail)}</div>` : ''}
      ${r.rowWarnings?.length ? `<div class="fr-warn">${esc(r.rowWarnings.join(' · '))}</div>` : ''}
    </div>
  `;
}
