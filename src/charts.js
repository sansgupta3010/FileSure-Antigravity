/**
 * charts.js
 * Pure responsive SVG charts with zero external dependencies.
 * Handles missing financial years (explicit gap slots + broken trend lines),
 * suspected unit anomalies (amber hatched bars + warning rings),
 * negative profits, zero/all-empty datasets, and 30+ year horizontal scrolling.
 */

import { formatINR, formatPrettyDate, formatRawUnit } from './analyzer.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function niceCeil(val) {
  if (!Number.isFinite(val) || val <= 0) return 1;
  const exp = Math.floor(Math.log10(val));
  const base = Math.pow(10, exp);
  const f = val / base;
  if (f <= 1) return 1 * base;
  if (f <= 1.5) return 1.5 * base;
  if (f <= 2) return 2 * base;
  if (f <= 2.5) return 2.5 * base;
  if (f <= 3) return 3 * base;
  if (f <= 5) return 5 * base;
  return 10 * base;
}

function niceTickStep(range, targetTicks = 4) {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / targetTicks;
  const exp = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exp);
  const f = raw / base;
  if (f <= 1) return 1 * base;
  if (f <= 2) return 2 * base;
  if (f <= 2.5) return 2.5 * base;
  if (f <= 5) return 5 * base;
  return 10 * base;
}

function formatAxisINR(inr, unitMode) {
  if (inr === 0) return '₹0';
  const sign = inr < 0 ? '−' : '';
  const abs = Math.abs(inr);
  if (unitMode === 'crores') {
    const cr = abs / 10_000_000;
    return `${sign}₹${cr >= 10 || Number.isInteger(cr) ? cr.toFixed(0) : cr.toFixed(1)}Cr`;
  }
  const lk = abs / 100_000;
  return `${sign}₹${lk >= 100 || Number.isInteger(lk) ? Math.round(lk).toLocaleString('en-IN') : lk.toFixed(0)}L`;
}

function shortFYLabel(fy, compact) {
  if (!fy) return '';
  if (!compact) return fy;
  const m = /^(\d{4})-(\d{2})$/.exec(fy);
  return m ? `'${m[1].slice(2)}–${m[2]}` : fy;
}

/**
 * Renders the grouped Revenue & Profit SVG chart inside `container`.
 */
export function renderRevenueProfitChart(container, viewModel, options = {}) {
  const { highlightYears = null, onSelectFY = null } = options;
  const series = viewModel?.series || [];
  const unitMode = viewModel?.unitMode || 'crores';

  const hasAnyNumber = series.some((s) => s.revInr !== null || s.profInr !== null);
  if (!series.length || !hasAnyNumber) {
    container.innerHTML = `<div class="chart-empty">No valid financial figures available to chart.</div>`;
    return;
  }

  const slotWidth = series.length <= 10 ? 78 : 58;
  const padLeft = 58;
  const padRight = 22;
  const padTop = 34;
  const padBottom = 46;
  const plotHeight = 250;
  const totalWidth = Math.max(540, padLeft + padRight + series.length * slotWidth);
  const totalHeight = padTop + plotHeight + padBottom;
  const innerWidth = totalWidth - padLeft - padRight;

  // Determine vertical scale with safe padding for negative profit
  let maxVal = 0;
  let minVal = 0;
  series.forEach((s) => {
    if (s.revInr !== null) maxVal = Math.max(maxVal, s.revInr);
    if (s.profInr !== null) {
      maxVal = Math.max(maxVal, s.profInr);
      minVal = Math.min(minVal, s.profInr);
    }
  });
  if (maxVal === 0 && minVal === 0) maxVal = unitMode === 'crores' ? 10_000_000 : 100_000;
  const niceMax = niceCeil(maxVal * 1.12);
  // Give a clean negative band whenever losses exist (minimum ~15% of axis so loss bars read clearly)
  const rawMinAbs = Math.abs(minVal);
  const minBandInr = rawMinAbs > 0 ? Math.max(niceCeil(rawMinAbs * 1.25), niceMax * 0.14) : 0;
  const totalRange = niceMax + minBandInr;

  const yOf = (val) => padTop + ((niceMax - val) / totalRange) * plotHeight;
  const zeroY = yOf(0);

  // Horizontal grid ticks
  const step = niceTickStep(niceMax, 4);
  const ticks = [];
  for (let v = 0; v <= niceMax + step * 0.01; v += step) {
    if (v <= niceMax * 1.02) ticks.push(v);
  }
  if (minBandInr > 0) {
    ticks.push(-minBandInr);
  }

  const colW = innerWidth / series.length;
  const barGroupW = Math.min(46, colW * 0.68);
  const revBarW = Math.max(10, barGroupW * 0.56);
  const profBarW = Math.max(8, barGroupW * 0.38);
  const gapBetween = Math.max(2, barGroupW * 0.06);
  const compactLabels = series.length > 10;

  let svgParts = [];
  svgParts.push(`
    <svg class="svg-chart" viewBox="0 0 ${totalWidth} ${totalHeight}" style="min-width:${series.length > 11 ? totalWidth + 'px' : '100%'}; width:100%; height:auto;" role="img" aria-label="Revenue and profit by financial year">
      <defs>
        <pattern id="amberHatch" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill="#fef3c7"/>
          <line x1="0" y1="0" x2="0" y2="6" stroke="#d97706" stroke-width="2.5"/>
        </pattern>
        <pattern id="gapHatch" width="6" height="6" patternTransform="rotate(-45 0 0)" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill="#f8fafc"/>
          <line x1="0" y1="0" x2="0" y2="6" stroke="#cbd5e1" stroke-width="1.5"/>
        </pattern>
      </defs>
  `);

  // Gridlines & Y-axis labels
  ticks.forEach((v) => {
    const y = yOf(v);
    const isZero = v === 0;
    svgParts.push(`
      <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${totalWidth - padRight}" y2="${y.toFixed(1)}"
            stroke="${isZero ? '#94a3b8' : '#e2e8f0'}" stroke-width="${isZero ? '1.3' : '1'}"
            ${!isZero && v < 0 ? 'stroke-dasharray="3 3"' : ''}/>
      <text x="${padLeft - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="axis-label">${esc(formatAxisINR(v, unitMode))}</text>
    `);
  });

  // Bars & Missing Slots
  series.forEach((s, i) => {
    const cx = padLeft + i * colW + colW / 2;
    const isHighlighted = !highlightYears || highlightYears.includes(s.fy);
    const opacity = isHighlighted ? '1' : '0.32';

    // X-axis FY label
    svgParts.push(`
      <text x="${cx.toFixed(1)}" y="${totalHeight - 20}" text-anchor="middle"
            class="axis-label axis-fy ${s.status === 'missing' ? 'axis-fy-missing' : ''}" opacity="${opacity}">
        ${esc(shortFYLabel(s.fy, compactLabels))}${s.isPartialFirstYear ? '*' : ''}
      </text>
    `);

    if (s.status === 'missing' || s.status === 'excluded') {
      const slotH = Math.max(58, plotHeight * 0.42);
      const slotW = Math.min(44, colW * 0.62);
      const isMiss = s.status === 'missing';
      const labelSvg = isMiss
        ? `<text x="${cx.toFixed(1)}" y="${(zeroY - slotH / 2 - 2).toFixed(1)}" text-anchor="middle" class="gap-label">Not</text>
           <text x="${cx.toFixed(1)}" y="${(zeroY - slotH / 2 + 10).toFixed(1)}" text-anchor="middle" class="gap-label">filed</text>`
        : `<text x="${cx.toFixed(1)}" y="${(zeroY - slotH / 2 + 4).toFixed(1)}" text-anchor="middle" class="gap-label">Excl.</text>`;
      svgParts.push(`
        <g class="chart-hit" data-fy="${esc(s.fy)}" tabindex="0" role="button" opacity="${opacity}"
           aria-label="FY ${esc(s.fy)}: ${isMiss ? 'Not filed' : 'Excluded'}">
          <rect x="${(cx - colW * 0.46).toFixed(1)}" y="${padTop}" width="${(colW * 0.92).toFixed(1)}" height="${plotHeight}" fill="transparent"/>
          <rect x="${(cx - slotW / 2).toFixed(1)}" y="${(zeroY - slotH).toFixed(1)}" width="${slotW.toFixed(1)}" height="${slotH.toFixed(1)}"
                rx="4" fill="url(#gapHatch)" stroke="#cbd5e1" stroke-width="1.3" stroke-dasharray="4 3"/>
          ${labelSvg}
        </g>
      `);
      return;
    }

    if (s.status === 'invalid') {
      svgParts.push(`
        <g class="chart-hit" data-fy="${esc(s.fy)}" tabindex="0" role="button" opacity="${opacity}">
          <rect x="${(cx - colW * 0.46).toFixed(1)}" y="${padTop}" width="${(colW * 0.92).toFixed(1)}" height="${plotHeight}" fill="transparent"/>
          <text x="${cx.toFixed(1)}" y="${(zeroY - 12).toFixed(1)}" text-anchor="middle" class="gap-label">Invalid</text>
        </g>
      `);
      return;
    }

    const totalG = revBarW + gapBetween + profBarW;
    const revX = cx - totalG / 2;
    const profX = revX + revBarW + gapBetween;

    const revH = s.revInr > 0 ? Math.max(2.5, zeroY - yOf(s.revInr)) : 0;
    const revY = zeroY - revH;
    const revFill = s.status === 'adjusted' ? 'url(#amberHatch)' : s.status === 'suspect_raw' ? '#d97706' : '#0b4f6c';
    const revStroke = s.status === 'adjusted' ? '#b45309' : 'none';

    let profSvg = '';
    if (s.profInr !== null) {
      const isLoss = s.profInr < 0;
      const profH = s.profInr === 0 ? 0 : Math.max(2.5, Math.abs(yOf(s.profInr) - zeroY));
      const profY = isLoss ? zeroY : zeroY - profH;
      const profFill = isLoss ? '#dc2626' : s.status === 'adjusted' ? '#d97706' : '#0d9488';
      const radius = 2.5;
      profSvg = `<rect x="${profX.toFixed(1)}" y="${profY.toFixed(1)}" width="${profBarW.toFixed(1)}" height="${profH.toFixed(1)}" rx="${radius}" fill="${profFill}"/>`;
    }

    // Badge above bar (Unit? / Revised / ! raw)
    let badgeSvg = '';
    if (s.status === 'adjusted') {
      badgeSvg = `
        <g transform="translate(${cx.toFixed(1)}, ${(revY - 10).toFixed(1)})">
          <rect x="-22" y="-12" width="44" height="15" rx="7.5" fill="#fef3c7" stroke="#f59e0b" stroke-width="0.9"/>
          <text x="0" y="-1" text-anchor="middle" class="bar-badge bar-badge-warn">Unit?</text>
        </g>`;
    } else if (s.status === 'suspect_raw') {
      badgeSvg = `
        <g transform="translate(${cx.toFixed(1)}, ${(Math.min(revY, zeroY - 10) - 8).toFixed(1)})">
          <rect x="-25" y="-12" width="50" height="15" rx="7.5" fill="#fef3c7" stroke="#d97706" stroke-width="0.9"/>
          <text x="0" y="-1" text-anchor="middle" class="bar-badge bar-badge-warn">100× ?</text>
        </g>`;
    } else if (s.isRevised && series.length <= 16) {
      badgeSvg = `<circle cx="${(revX + revBarW / 2).toFixed(1)}" cy="${(revY - 7).toFixed(1)}" r="3.2" fill="#2563eb"><title>Revised accounts</title></circle>`;
    }

    // Subtle value label for compact datasets (≤ 10 years)
    let valueSvg = '';
    if (series.length <= 10 && s.status !== 'adjusted' && s.status !== 'suspect_raw') {
      const compactVal =
        unitMode === 'crores'
          ? (s.revInr / 10_000_000).toFixed(s.revInr >= 10_000_000 ? 2 : 2)
          : Math.round(s.revInr / 100_000).toLocaleString('en-IN');
      valueSvg = `<text x="${(revX + revBarW / 2).toFixed(1)}" y="${(revY - (s.isRevised ? 14 : 6)).toFixed(1)}" text-anchor="middle" class="bar-val">${esc(compactVal)}</text>`;
    }

    svgParts.push(`
      <g class="chart-hit" data-fy="${esc(s.fy)}" tabindex="0" role="button" opacity="${opacity}"
         aria-label="FY ${esc(s.fy)}: Revenue ${esc(formatINR(s.revInr, unitMode))}, Profit ${esc(formatINR(s.profInr, unitMode))}">
        <rect class="hover-band" x="${(cx - colW * 0.46).toFixed(1)}" y="${padTop}" width="${(colW * 0.92).toFixed(1)}" height="${plotHeight}" rx="6" fill="transparent"/>
        <rect x="${revX.toFixed(1)}" y="${revY.toFixed(1)}" width="${revBarW.toFixed(1)}" height="${revH.toFixed(1)}" rx="3"
              fill="${revFill}" ${revStroke !== 'none' ? `stroke="${revStroke}" stroke-width="1.2"` : ''}/>
        ${profSvg}
        ${badgeSvg}
        ${valueSvg}
      </g>
    `);
  });

  // Footer micro-hint inside SVG if partial year exists
  const hasPartial = series.some((s) => s.isPartialFirstYear);
  if (hasPartial) {
    svgParts.push(`<text x="${padLeft}" y="${totalHeight - 3}" class="axis-micro">* Partial first financial year (incorporated mid-year)</text>`);
  }

  svgParts.push(`</svg>`);
  container.innerHTML = svgParts.join('');

  attachTooltipInteractions(container, series, unitMode, onSelectFY);
}

/**
 * Renders the Net Profit Margin (%) line chart with strict breaks across missing FYs.
 */
export function renderMarginChart(container, viewModel, options = {}) {
  const { highlightYears = null, onSelectFY = null } = options;
  const series = viewModel?.series || [];
  const unitMode = viewModel?.unitMode || 'crores';

  const validMargins = series.filter((s) => s.marginPct !== null && Number.isFinite(s.marginPct));
  if (!series.length || !validMargins.length) {
    container.innerHTML = `<div class="chart-empty">Not enough data to compute profit margins.</div>`;
    return;
  }

  const slotWidth = series.length <= 10 ? 58 : 44;
  const padLeft = 46;
  const padRight = 20;
  const padTop = 30;
  const padBottom = 46;
  const plotHeight = 248;
  const totalWidth = Math.max(360, padLeft + padRight + series.length * slotWidth);
  const totalHeight = padTop + plotHeight + padBottom;
  const innerWidth = totalWidth - padLeft - padRight;

  let maxM = Math.max(12, ...validMargins.map((s) => s.marginPct));
  let minM = Math.min(0, ...validMargins.map((s) => s.marginPct));
  maxM = Math.ceil(maxM / 5) * 5 + 2;
  minM = minM < 0 ? Math.floor(minM / 5) * 5 - 2 : 0;
  const range = Math.max(10, maxM - minM);

  const yOf = (m) => padTop + ((maxM - m) / range) * plotHeight;
  const zeroY = yOf(0);
  const colW = innerWidth / series.length;
  const compactLabels = series.length > 8;

  const tickStep = range > 35 ? 10 : 5;
  const ticks = [];
  for (let t = Math.ceil(minM / tickStep) * tickStep; t <= maxM; t += tickStep) ticks.push(t);

  // Build disconnected SVG path segments so we NEVER interpolate across missing/excluded years!
  const segments = [];
  let current = [];
  series.forEach((s, i) => {
    if (s.marginPct !== null && Number.isFinite(s.marginPct)) {
      current.push({ x: padLeft + i * colW + colW / 2, y: yOf(s.marginPct), s });
    } else if (current.length) {
      segments.push(current);
      current = [];
    }
  });
  if (current.length) segments.push(current);

  const parts = [];
  parts.push(`<svg class="svg-chart" viewBox="0 0 ${totalWidth} ${totalHeight}" style="min-width:${series.length > 11 ? totalWidth + 'px' : '100%'}; width:100%; height:auto;" role="img" aria-label="Net profit margin percentage trend">`);

  // Grid & ticks
  ticks.forEach((t) => {
    const y = yOf(t);
    const isZero = t === 0;
    parts.push(`
      <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${totalWidth - padRight}" y2="${y.toFixed(1)}"
            stroke="${isZero ? '#94a3b8' : '#e2e8f0'}" stroke-width="${isZero ? '1.3' : '1'}"
            ${isZero ? 'stroke-dasharray="4 3"' : ''}/>
      <text x="${padLeft - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="axis-label">${t}%</text>
    `);
  });

  // Missing gap vertical bands
  series.forEach((s, i) => {
    const cx = padLeft + i * colW + colW / 2;
    if (s.status === 'missing' || s.status === 'excluded') {
      parts.push(`
        <rect x="${(cx - colW * 0.36).toFixed(1)}" y="${padTop}" width="${(colW * 0.72).toFixed(1)}" height="${plotHeight}" fill="#f1f5f9" opacity="0.85"/>
        <text x="${cx.toFixed(1)}" y="${(padTop + plotHeight / 2).toFixed(1)}" text-anchor="middle" class="gap-label-v" transform="rotate(-90 ${cx.toFixed(1)} ${(padTop + plotHeight / 2).toFixed(1)})">${s.status === 'missing' ? 'Missing FY' : 'Excluded'}</text>
      `);
    }
    const isHighlighted = !highlightYears || highlightYears.includes(s.fy);
    parts.push(`
      <text x="${cx.toFixed(1)}" y="${totalHeight - 16}" text-anchor="middle"
            class="axis-label axis-fy ${s.status === 'missing' ? 'axis-fy-missing' : ''}" opacity="${isHighlighted ? '1' : '0.35'}">
        ${esc(shortFYLabel(s.fy, compactLabels))}
      </text>
    `);
  });

  // Line segments (broken at gaps)
  segments.forEach((seg) => {
    if (seg.length >= 2) {
      const d = seg.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      parts.push(`<path d="${d}" fill="none" stroke="#0b4f6c" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`);
    }
  });

  // Dots & hit zones
  series.forEach((s, i) => {
    const cx = padLeft + i * colW + colW / 2;
    const isHighlighted = !highlightYears || highlightYears.includes(s.fy);
    if (s.marginPct === null || !Number.isFinite(s.marginPct)) {
      parts.push(`
        <g class="chart-hit" data-fy="${esc(s.fy)}" tabindex="0" role="button">
          <rect x="${(cx - colW * 0.45).toFixed(1)}" y="${padTop}" width="${(colW * 0.9).toFixed(1)}" height="${plotHeight}" fill="transparent"/>
        </g>
      `);
      return;
    }
    const cy = yOf(s.marginPct);
    const isLoss = s.marginPct < 0;
    const isSus = s.status === 'adjusted' || s.status === 'suspect_raw';
    const dotFill = isLoss ? '#dc2626' : isSus ? '#fffbeb' : '#0d9488';
    const dotStroke = isLoss ? '#991b1b' : isSus ? '#d97706' : '#ffffff';
    const labelY = isLoss ? cy + 15 : cy - 10;

    parts.push(`
      <g class="chart-hit" data-fy="${esc(s.fy)}" tabindex="0" role="button" opacity="${isHighlighted ? '1' : '0.32'}"
         aria-label="FY ${esc(s.fy)}: Margin ${s.marginPct.toFixed(1)}%">
        <rect class="hover-band" x="${(cx - colW * 0.45).toFixed(1)}" y="${padTop}" width="${(colW * 0.9).toFixed(1)}" height="${plotHeight}" rx="5" fill="transparent"/>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isSus ? 5.5 : 4.5}" fill="${dotFill}" stroke="${dotStroke}" stroke-width="${isSus ? '2.4' : '1.6'}"/>
        ${series.length <= 12 ? `<text x="${cx.toFixed(1)}" y="${Math.max(14, Math.min(totalHeight - 30, labelY)).toFixed(1)}" text-anchor="middle" class="margin-val ${isLoss ? 'margin-loss' : ''}">${s.marginPct.toFixed(1)}%</text>` : ''}
      </g>
    `);
  });

  parts.push(`</svg>`);
  // Reference zeroY unused lint dodge
  void zeroY;
  container.innerHTML = parts.join('');
  attachTooltipInteractions(container, series, unitMode, onSelectFY);
}

let sharedTooltip = null;
function ensureTooltip() {
  if (sharedTooltip && document.body.contains(sharedTooltip)) return sharedTooltip;
  sharedTooltip = document.createElement('div');
  sharedTooltip.className = 'chart-tooltip';
  sharedTooltip.setAttribute('role', 'tooltip');
  sharedTooltip.hidden = true;
  document.body.appendChild(sharedTooltip);
  return sharedTooltip;
}

function buildTooltipHTML(s, unitMode) {
  if (s.status === 'missing') {
    return `
      <div class="tt-head">FY ${esc(s.fy)} <span class="tt-badge tt-badge-crit">Missing</span></div>
      <div class="tt-note">No Accounts filing appears for this financial year. Trend lines are broken intentionally rather than interpolated.</div>
    `;
  }
  if (s.status === 'excluded') {
    return `
      <div class="tt-head">FY ${esc(s.fy)} <span class="tt-badge tt-badge-warn">Excluded</span></div>
      <div class="tt-note">Hidden by your unit-anomaly filter (${esc(s.account?.id)} filed as ${esc(formatRawUnit(s.account?.revenueRaw, s.account?.unitRaw))}).</div>
    `;
  }
  if (s.status === 'invalid') {
    return `
      <div class="tt-head">FY ${esc(s.fy)} <span class="tt-badge tt-badge-warn">Invalid</span></div>
      <div class="tt-note">Filing ${esc(s.account?.id)} could not be converted to a numeric amount.</div>
    `;
  }

  const acc = s.account;
  const revStr = formatINR(s.revInr, unitMode);
  const profStr = s.profInr !== null ? formatINR(s.profInr, unitMode) : '—';
  const marginStr = s.marginPct !== null ? `${s.marginPct.toFixed(2)}%` : '—';
  const yoyStr =
    s.yoyRevPct !== null
      ? `${s.yoyRevPct >= 0 ? '+' : '−'}${Math.abs(s.yoyRevPct).toFixed(1)}% ${esc(s.yoyLabel)}`
      : s.isPartialFirstYear
      ? 'First (partial) year'
      : 'First recorded year';

  let badge = '';
  if (s.status === 'adjusted') badge = `<span class="tt-badge tt-badge-warn">Probable ${esc(acc.suspectUnit.suggestedUnit)}</span>`;
  else if (s.status === 'suspect_raw') badge = `<span class="tt-badge tt-badge-crit">Suspect unit</span>`;
  else if (s.isRevised) badge = `<span class="tt-badge tt-badge-info">Revised</span>`;
  else if (s.isPartialFirstYear) badge = `<span class="tt-badge tt-badge-neutral">Partial yr</span>`;

  const rawNote =
    s.status === 'adjusted'
      ? `<div class="tt-warn">Filed as ${esc(formatRawUnit(acc.revenueRaw, acc.unitRaw))} rev / ${esc(formatRawUnit(acc.profitRaw, acc.unitRaw))} profit. Showing likely ${esc(acc.suspectUnit.suggestedUnit)} (100× adjustment).</div>`
      : s.status === 'suspect_raw'
      ? `<div class="tt-warn">Shown literally as filed (${esc(acc.unitRaw)}). Margin (${esc(marginStr)}) suggests the true unit may be ${esc(acc.suspectUnit.suggestedUnit)}.</div>`
      : '';

  return `
    <div class="tt-head">FY ${esc(s.fy)} ${badge}</div>
    <div class="tt-grid">
      <span>Revenue</span><strong>${esc(revStr)}</strong>
      <span>Profit</span><strong class="${(s.profInr ?? 0) < 0 ? 'text-neg' : 'text-pos'}">${esc(profStr)}</strong>
      <span>Net margin</span><strong>${esc(marginStr)}</strong>
      <span>Change</span><span>${yoyStr}</span>
    </div>
    <div class="tt-meta">Filing ${esc(acc.id)} · ${esc(formatPrettyDate(acc.filedIso))} · Raw: ${esc(formatRawUnit(acc.revenueRaw, acc.unitRaw))}</div>
    ${rawNote}
  `;
}

function attachTooltipInteractions(container, series, unitMode, onSelectFY) {
  const tip = ensureTooltip();
  const byFY = new Map(series.map((s) => [s.fy, s]));

  const positionTip = (evt, target) => {
    tip.hidden = false;
    const rect = tip.getBoundingClientRect();
    let x, y;
    if (evt && Number.isFinite(evt.clientX) && evt.clientX > 0) {
      x = evt.clientX + 14;
      y = evt.clientY - rect.height / 2;
    } else {
      const tr = target.getBoundingClientRect();
      x = tr.left + tr.width / 2 - rect.width / 2;
      y = tr.top - rect.height - 10;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (x + rect.width + 12 > vw) x = Math.max(12, (evt?.clientX || vw) - rect.width - 14);
    if (y + rect.height + 12 > vh) y = vh - rect.height - 12;
    if (y < 12) y = 12;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };

  const hideTip = () => {
    tip.hidden = true;
  };

  container.querySelectorAll('.chart-hit').forEach((el) => {
    const fy = el.getAttribute('data-fy');
    const item = byFY.get(fy);
    if (!item) return;

    const show = (e) => {
      tip.innerHTML = buildTooltipHTML(item, unitMode);
      positionTip(e, el);
    };

    el.addEventListener('mouseenter', show);
    el.addEventListener('mousemove', (e) => positionTip(e, el));
    el.addEventListener('mouseleave', hideTip);
    el.addEventListener('focus', show);
    el.addEventListener('blur', hideTip);
    el.addEventListener('click', () => {
      if (onSelectFY) onSelectFY(fy);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (onSelectFY) onSelectFY(fy);
      }
    });
  });

  window.addEventListener('scroll', hideTip, { passive: true, once: false });
}
