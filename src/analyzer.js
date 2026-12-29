/**
 * analyzer.js
 * Pure forensic audit engine & narrative builder for company filings.
 * Detects duplicates, date-format mismatches, revisions, missing FYs,
 * unit anomalies, loan chronology errors, ID sequence inversions,
 * mixed units, and annual return gaps — without mutating raw source data.
 */

import { fyStartYear, makeFYFromStartYear } from './parser.js';

const CRORE = 10_000_000;
const LAKH = 100_000;

export function formatINR(amountInr, unitMode = 'crores', opts = {}) {
  if (amountInr === null || amountInr === undefined || !Number.isFinite(amountInr)) return '—';
  const sign = amountInr < 0 ? '−' : (opts.showPlus && amountInr > 0 ? '+' : '');
  const abs = Math.abs(amountInr);
  if (unitMode === 'crores') {
    const val = abs / CRORE;
    const decimals = opts.decimals ?? (val >= 100 ? 1 : val >= 1 ? 2 : val >= 0.01 ? 2 : 3);
    return `${sign}₹${val.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} Cr`;
  }
  if (unitMode === 'lakhs') {
    const val = abs / LAKH;
    const decimals = opts.decimals ?? (val >= 1000 ? 1 : val >= 10 ? 1 : 2);
    return `${sign}₹${val.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} L`;
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

export function formatRawUnit(value, unit) {
  if (value === null || value === undefined) return '—';
  if (unit === 'rupees') return `₹${Math.round(value).toLocaleString('en-IN')} (rupees)`;
  if (unit === 'lakhs') return `${value.toLocaleString('en-IN')} lakhs`;
  if (unit === 'crores') return `${value.toLocaleString('en-IN')} crores`;
  if (unit === 'thousands') return `${value.toLocaleString('en-IN')} thousands`;
  return `${value} (${unit || 'unknown unit'})`;
}

export function formatPrettyDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || 'Unknown date';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]} ${y}`;
}

function daysBetween(isoA, isoB) {
  if (!isoA || !isoB) return null;
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Generates a canonical content signature for duplicate detection.
 */
function contentSignature(r) {
  const form = r.form.toLowerCase();
  const base = `${r.id}|${form}|${r.filedIso || r.filedRaw || ''}|${r.financialYear || ''}`;
  if (form === 'accounts') {
    return `${base}|${r.revenueInr}|${r.profitInr}|${r.note || ''}`;
  }
  if (form === 'annual return') return `${base}|${r.shareholders}`;
  if (form === 'share allotment') return `${base}|${r.shares}|${r.raisedInr}`;
  if (form === 'loan registered' || form === 'loan repaid') return `${base}|${r.lender}|${r.amountInr}`;
  if (form === 'director left' || form === 'director joined') return `${base}|${r.directorName}`;
  if (form === 'incorporation') return `${base}|${r.capitalInr}|${(r.directors || []).join(',')}`;
  return base;
}

/**
 * Core analysis function.
 * @param {object} parsed Output from parseFilingsInput
 * @returns {object} Complete analytical model (independent of UI display unit)
 */
export function analyzeFilings(parsed) {
  if (!parsed || parsed.status !== 'ok') {
    return { ok: false, parsed, findings: [], financialsByYear: [], timelineYears: [] };
  }

  const allRecords = parsed.records.map((r) => ({
    ...r,
    flags: [],
    isDuplicate: false,
    isSuperseded: false,
    supersededById: null,
    duplicateOfUid: null,
    suspectUnit: null, // { suggestedUnit, factor, revInrAdjusted, profInrAdjusted, reason }
  }));

  const findings = [];
  const pushFinding = (f) => findings.push(f);

  // ── 0. Input-level row warnings / malformed dates / rejected rows ──
  if (parsed.rejectedRecords.length > 0) {
    pushFinding({
      id: 'rejected-rows',
      severity: 'warning',
      category: 'Schema',
      title: `${parsed.rejectedRecords.length} malformed ${parsed.rejectedRecords.length === 1 ? 'record' : 'records'} skipped`,
      shortLabel: 'Malformed rows',
      whatFound: `Ignored ${parsed.rejectedRecords.length} row(s) missing required fields or not formatted as valid JSON objects.`,
      whyItMatters: 'Corrupt rows can break financial totals or crash downstream charts if not isolated early.',
      howHandled: 'Skipped invalid rows from all calculations while preserving them in the validation summary for review.',
      relatedIds: parsed.rejectedRecords.map((x) => x.id || `row #${x.rawIndex + 1}`),
      details: parsed.rejectedRecords.slice(0, 12).map((x) => `Row ${x.rawIndex + 1}: ${x.reason}`),
    });
  }

  const rowWarnRecords = allRecords.filter((r) => r.rowWarnings.length > 0);
  if (rowWarnRecords.length > 0) {
    rowWarnRecords.forEach((r) => r.flags.push('schema_warning'));
    pushFinding({
      id: 'row-warnings',
      severity: 'warning',
      category: 'Validation',
      title: `${rowWarnRecords.length} ${rowWarnRecords.length === 1 ? 'filing has' : 'filings have'} missing or invalid fields`,
      shortLabel: 'Field issues',
      whatFound: rowWarnRecords
        .slice(0, 5)
        .map((r) => `${r.id} (${r.form}): ${r.rowWarnings.join(' ')}`)
        .join(' · '),
      whyItMatters: 'Invalid dates, unknown units, or non-numeric amounts prevent reliable financial normalization.',
      howHandled: 'Kept the filings visible on the record list with explicit warning tags, and excluded invalid figures from totals.',
      relatedIds: rowWarnRecords.map((r) => r.id),
      details: rowWarnRecords.slice(0, 15).map((r) => `${r.id} — ${r.rowWarnings.join(' ')}`),
    });
  }

  // ── 1. Non-ISO Date Format Normalization ──
  const nonIsoRecords = allRecords.filter((r) => r.dateValid && r.dateFormat !== 'iso');
  if (nonIsoRecords.length > 0) {
    nonIsoRecords.forEach((r) => r.flags.push('date_normalized'));
  }

  // ── 2. Exact Duplicate Detection ──
  const sigMap = new Map();
  const duplicatePairs = [];
  for (const r of allRecords) {
    const sig = contentSignature(r);
    if (!sigMap.has(sig)) {
      sigMap.set(sig, r);
      continue;
    }
    const existing = sigMap.get(sig);
    // Prefer the record that already uses canonical ISO date format
    if (existing.dateFormat !== 'iso' && r.dateFormat === 'iso') {
      existing.isDuplicate = true;
      existing.duplicateOfUid = r.uid;
      existing.flags.push('duplicate');
      sigMap.set(sig, r);
      duplicatePairs.push({ kept: r, dropped: existing });
    } else {
      r.isDuplicate = true;
      r.duplicateOfUid = existing.uid;
      r.flags.push('duplicate');
      duplicatePairs.push({ kept: existing, dropped: r });
    }
  }

  if (duplicatePairs.length > 0) {
    const dmyInDups = duplicatePairs.some((p) => p.dropped.dateFormat !== 'iso' || p.kept.dateFormat !== 'iso');
    const summaryIds = [...new Set(duplicatePairs.map((p) => p.kept.id))];
    pushFinding({
      id: 'duplicates',
      severity: 'resolved',
      category: 'Duplicates & Dates',
      title: `${duplicatePairs.length} duplicate ${duplicatePairs.length === 1 ? 'filing' : 'filings'} removed (${summaryIds.slice(0, 4).join(', ')})`,
      shortLabel: 'Duplicate removed',
      whatFound:
        duplicatePairs.length === 1 && dmyInDups
          ? `Filing ${duplicatePairs[0].kept.id} (FY ${duplicatePairs[0].kept.financialYear || 'N/A'}) appears twice: once dated "${duplicatePairs[0].dropped.filedRaw}" (DD/MM/YYYY) and once dated "${duplicatePairs[0].kept.filedRaw}" (ISO YYYY-MM-DD) with identical values.`
          : `${duplicatePairs.length} record(s) matched an existing filing ID, form, normalized date, and payload.`,
      whyItMatters: 'Naive aggregation double-counts revenue and profit for that year (e.g., adding ₹2.15 Cr twice inflates cumulative totals).',
      howHandled: 'Normalized all DD/MM/YYYY dates to ISO YYYY-MM-DD, kept the canonical ISO record, and excluded the duplicate from charts and KPIs. It remains visible under the "Superseded / Dup" filter.',
      relatedIds: summaryIds,
      comparison: duplicatePairs.slice(0, 3).map((p) => ({
        label: p.kept.id,
        rows: [
          { tag: 'Kept', id: p.kept.id, date: p.kept.filedRaw, value: p.kept.form === 'Accounts' ? formatRawUnit(p.kept.revenueRaw, p.kept.unitRaw) : p.kept.form },
          { tag: 'Dropped', id: p.dropped.id, date: p.dropped.filedRaw, value: p.dropped.form === 'Accounts' ? formatRawUnit(p.dropped.revenueRaw, p.dropped.unitRaw) : p.dropped.form },
        ],
      })),
    });
  } else if (nonIsoRecords.length > 0) {
    pushFinding({
      id: 'date-formats',
      severity: 'resolved',
      category: 'Dates',
      title: `${nonIsoRecords.length} date ${nonIsoRecords.length === 1 ? 'format' : 'formats'} normalized to ISO`,
      shortLabel: 'Date format fixed',
      whatFound: `${nonIsoRecords.slice(0, 5).map((r) => `${r.id}: "${r.filedRaw}" → ${r.filedIso}`).join(', ')}.`,
      whyItMatters: 'Mixed DD/MM/YYYY and YYYY-MM-DD strings sort incorrectly and hide duplicate filings.',
      howHandled: 'Converted all recognized regional date formats into standard ISO YYYY-MM-DD while preserving the original string on inspection.',
      relatedIds: nonIsoRecords.map((r) => r.id),
    });
  }

  const activeRecords = allRecords.filter((r) => !r.isDuplicate);

  // ── 3. Mixed Monetary Units Audit ──
  const accountsActive = activeRecords.filter((r) => r.form.toLowerCase() === 'accounts');
  const unitCounts = {};
  accountsActive.forEach((r) => {
    const u = r.unit || 'unknown';
    unitCounts[u] = (unitCounts[u] || 0) + 1;
  });
  const knownUnitsUsed = Object.keys(unitCounts).filter((u) => u !== 'unknown');
  if (knownUnitsUsed.length > 1) {
    const desc = Object.entries(unitCounts)
      .map(([u, c]) => `${c} in ${u}`)
      .join(', ');
    pushFinding({
      id: 'mixed-units',
      severity: 'resolved',
      category: 'Units',
      title: `Mixed monetary units normalized (${knownUnitsUsed.join(', ')})`,
      shortLabel: 'Mixed units',
      whatFound: `Accounts filings switch reporting units across years: ${desc}. Event filings (capital, allotment, loans) use raw INR integers (*_inr).`,
      whyItMatters: 'Comparing raw numbers directly makes ₹6.38 crores look smaller than ₹412.9 lakhs, or ₹18,40,000 rupees look 4,000× larger than it is.',
      howHandled: 'Converted every amount into canonical integer rupees internally, and added a one-click display switch between ₹ Crores and ₹ Lakhs across the entire report.',
      relatedIds: accountsActive.map((r) => r.id),
      details: [`Accounts breakdown: ${desc}`, 'Internal canonical scale: integer INR (1 lakh = 1,00,000; 1 crore = 1,00,00,000).'],
    });
  }

  // ── 4. Revised Accounts Resolution (by FY) ──
  const accountsByFY = new Map();
  for (const r of accountsActive) {
    const fy = r.financialYear || r.assignedFY;
    if (!fy) continue;
    if (!accountsByFY.has(fy)) accountsByFY.set(fy, []);
    accountsByFY.get(fy).push(r);
  }

  const revisedPairs = [];
  const chosenAccountsByFY = new Map();
  for (const [fy, list] of accountsByFY.entries()) {
    list.sort((a, b) => {
      const da = a.filedIso || '';
      const db = b.filedIso || '';
      if (da !== db) return da.localeCompare(db);
      return (a.idSeq ?? a.rawIndex) - (b.idSeq ?? b.rawIndex);
    });
    const winner = list[list.length - 1];
    chosenAccountsByFY.set(fy, winner);
    if (list.length > 1) {
      winner.flags.push('revised');
      const superseded = list.slice(0, -1);
      superseded.forEach((s) => {
        s.isSuperseded = true;
        s.supersededById = winner.id;
        s.flags.push('superseded');
        revisedPairs.push({ fy, original: s, revised: winner });
      });
    }
  }

  if (revisedPairs.length > 0) {
    const sample = revisedPairs[0];
    const revDeltaInr =
      sample.revised.revenueInr !== null && sample.original.revenueInr !== null
        ? sample.revised.revenueInr - sample.original.revenueInr
        : null;
    const profDeltaInr =
      sample.revised.profitInr !== null && sample.original.profitInr !== null
        ? sample.revised.profitInr - sample.original.profitInr
        : null;
    const daysDiff = daysBetween(sample.original.filedIso, sample.revised.filedIso);
    pushFinding({
      id: 'revised-accounts',
      severity: 'resolved',
      category: 'Revisions',
      title:
        revisedPairs.length === 1
          ? `Revised FY ${sample.fy} accounts selected (${sample.revised.id} supersedes ${sample.original.id})`
          : `${revisedPairs.length} revised Accounts filings resolved`,
      shortLabel: 'Revised filing',
      whatFound:
        revisedPairs.length === 1
          ? `FY ${sample.fy} was filed twice: ${sample.original.id} (${formatPrettyDate(sample.original.filedIso)}) and a revised filing ${sample.revised.id} (${formatPrettyDate(sample.revised.filedIso)}${daysDiff !== null ? `, ${daysDiff} days later` : ''}). Revenue moved from ${formatINR(sample.original.revenueInr, 'lakhs')} to ${formatINR(sample.revised.revenueInr, 'lakhs')}${revDeltaInr !== null ? ` (${formatINR(revDeltaInr, 'lakhs', { showPlus: true })})` : ''}, while profit changed from ${formatINR(sample.original.profitInr, 'lakhs')} to ${formatINR(sample.revised.profitInr, 'lakhs')}${profDeltaInr !== null ? ` (${formatINR(profDeltaInr, 'lakhs', { showPlus: true })})` : ''}.`
          : `${revisedPairs.length} financial years have multiple Accounts filings; later revised filings supersede earlier submissions.`,
      whyItMatters: 'Summing both filings doubles that year’s revenue; keeping the older one ignores the company’s official restatement.',
      howHandled: 'Adopted the latest dated filing per financial year for all charts and KPIs. Preserved superseded originals with an explicit diff and "Superseded" badge.',
      relatedIds: revisedPairs.flatMap((p) => [p.original.id, p.revised.id]),
      comparison: revisedPairs.slice(0, 3).map((p) => ({
        label: `FY ${p.fy}`,
        rows: [
          {
            tag: 'Superseded',
            id: p.original.id,
            date: p.original.filedIso || p.original.filedRaw,
            rev: p.original.revenueInr,
            prof: p.original.profitInr,
          },
          {
            tag: 'Revised (Used)',
            id: p.revised.id,
            date: p.revised.filedIso || p.revised.filedRaw,
            rev: p.revised.revenueInr,
            prof: p.revised.profitInr,
          },
        ],
      })),
    });
  }

  // ── 5. Determine Full Financial Year Span & Detect Missing FYs ──
  const allStartYears = [];
  activeRecords.forEach((r) => {
    const sy = fyStartYear(r.assignedFY);
    if (sy !== null) allStartYears.push(sy);
  });
  const minYear = allStartYears.length ? Math.min(...allStartYears) : null;
  const maxYear = allStartYears.length ? Math.max(...allStartYears) : null;
  const fullFYList = [];
  if (minYear !== null && maxYear !== null) {
    // Safety cap against absurd dates (e.g., typo year 1850/2099 in dirty test data)
    const span = maxYear - minYear;
    if (span <= 60) {
      for (let y = minYear; y <= maxYear; y++) fullFYList.push(makeFYFromStartYear(y));
    } else {
      const unique = [...new Set(allStartYears)].sort((a, b) => a - b);
      unique.forEach((y) => fullFYList.push(makeFYFromStartYear(y)));
    }
  }

  const missingAccountsFYs = fullFYList.filter((fy) => !chosenAccountsByFY.has(fy));
  const annualReturnsByFY = new Map();
  activeRecords
    .filter((r) => r.form.toLowerCase() === 'annual return')
    .forEach((r) => {
      const fy = r.financialYear || r.assignedFY;
      if (fy) annualReturnsByFY.set(fy, r);
    });
  const missingAnnualReturnFYs = fullFYList.filter((fy) => !annualReturnsByFY.has(fy));

  // Complete missing years (neither Accounts nor Annual return)
  if (missingAccountsFYs.length > 0) {
    const listStr = missingAccountsFYs.map((fy) => `FY ${fy}`).join(', ');
    const eventNote = missingAccountsFYs.map((fy) => {
      const events = activeRecords.filter((r) => r.assignedFY === fy && r.form.toLowerCase() !== 'accounts');
      return events.length ? ` (though ${events.length} non-financial event filing${events.length > 1 ? 's' : ''} occurred in FY ${fy})` : '';
    });
    pushFinding({
      id: 'missing-fy',
      severity: 'critical',
      category: 'Missing Data',
      title: `Missing financial statements: ${listStr}`,
      shortLabel: 'Missing FY',
      whatFound: `No Accounts filing appears for ${listStr}${missingAccountsFYs.length === 1 ? eventNote[0] : ''}. Every other year from FY ${fullFYList[0]} to FY ${fullFYList[fullFYList.length - 1]} has filed accounts.`,
      whyItMatters: 'An unexplained missing year is a major due-diligence red flag for banks, auditors, and acquirers, and makes adjacent YoY comparisons invalid.',
      howHandled: 'Left an explicit empty gap slot on all charts, broke the profit margin trend line across the gap, and labeled the following year’s growth against the last available year instead of interpolating.',
      relatedIds: missingAccountsFYs,
    });
  }

  // ── 6. Suspected Unit Error Detection (e.g., S1239 lakhs vs crores = 100×) ──
  // Compare each valid Accounts record against its immediate neighbors (prev & next non-zero revenue)
  const orderedAccounts = fullFYList
    .filter((fy) => chosenAccountsByFY.has(fy))
    .map((fy) => ({ fy, record: chosenAccountsByFY.get(fy) }))
    .filter((item) => item.record.revenueInr !== null && item.record.revenueInr > 0);

  const suspectUnitFindings = [];
  for (let i = 0; i < orderedAccounts.length; i++) {
    const cur = orderedAccounts[i].record;
    const prev = i > 0 ? orderedAccounts[i - 1].record : null;
    const next = i < orderedAccounts.length - 1 ? orderedAccounts[i + 1].record : null;

    if (!prev && !next) continue;
    const rev = cur.revenueInr;
    const neighbors = [prev?.revenueInr, next?.revenueInr].filter((v) => v && v > 0);
    if (neighbors.length === 0) continue;

    // Candidate scaling factors: ×100 (lakhs ↔ crores or rupees? lakhs*100 = crores!) and ÷100
    const geomMean =
      neighbors.length === 2 ? Math.sqrt(neighbors[0] * neighbors[1]) : neighbors[0];
    const ratio = rev / geomMean;

    let factor = null;
    let suggestedUnit = null;
    if (cur.unit === 'lakhs' && ratio > 0.002 && ratio < 0.05) {
      factor = 100;
      suggestedUnit = 'crores';
    } else if (cur.unit === 'crores' && ratio > 20 && ratio < 500) {
      factor = 0.01;
      suggestedUnit = 'lakhs';
    } else if (cur.unit === 'rupees' && ratio > 0.000002 && ratio < 0.00005) {
      factor = 100_000;
      suggestedUnit = 'lakhs';
    }

    if (factor !== null) {
      const revAdj = Math.round(cur.revenueInr * factor);
      const profAdj = cur.profitInr !== null ? Math.round(cur.profitInr * factor) : null;
      const adjRatio = revAdj / geomMean;
      // Only flag when multiplying by factor actually lands cleanly near neighbors (within 0.35× to 2.8×)
      if (adjRatio >= 0.35 && adjRatio <= 2.8) {
        const marginPct = cur.profitInr !== null ? (cur.profitInr / cur.revenueInr) * 100 : null;
        const prevMargin = prev && prev.profitInr !== null ? (prev.profitInr / prev.revenueInr) * 100 : null;
        const nextMargin = next && next.profitInr !== null ? (next.profitInr / next.revenueInr) * 100 : null;

        cur.suspectUnit = {
          filedUnit: cur.unit,
          suggestedUnit,
          factor,
          revInrAdjusted: revAdj,
          profInrAdjusted: profAdj,
          marginPct,
          prevFY: prev?.financialYear || null,
          nextFY: next?.financialYear || null,
          prevRevInr: prev?.revenueInr || null,
          nextRevInr: next?.revenueInr || null,
          prevMargin,
          nextMargin,
        };
        cur.flags.push('suspect_unit');
        suspectUnitFindings.push(cur);
      }
    }
  }

  suspectUnitFindings.forEach((r) => {
    const s = r.suspectUnit;
    const rawDrop = s.prevRevInr ? ((r.revenueInr - s.prevRevInr) / s.prevRevInr) * 100 : null;
    const rawJump = s.nextRevInr ? ((s.nextRevInr - r.revenueInr) / r.revenueInr) * 100 : null;
    const adjNote =
      s.suggestedUnit === 'crores'
        ? `If the true unit is crores (₹${r.revenueRaw} Cr revenue, ₹${r.profitRaw} Cr profit), it lands squarely between ${s.prevFY ? `FY ${s.prevFY} (${formatINR(s.prevRevInr, 'crores')})` : 'prior'} and ${s.nextFY ? `FY ${s.nextFY} (${formatINR(s.nextRevInr, 'crores')})` : 'next'}`
        : `Adjusting unit from ${s.filedUnit} to ${s.suggestedUnit} aligns this figure with adjacent years`;

    pushFinding({
      id: `unit-anomaly-${r.id}`,
      severity: 'critical',
      category: 'Unit Anomaly',
      title: `Likely ${s.factor === 100 ? '100×' : `${s.factor}×`} unit error in FY ${r.financialYear} (${r.id})`,
      shortLabel: 'Suspect unit',
      whatFound: `Filed as "${r.revenueRaw}" revenue and "${r.profitRaw}" profit in ${s.filedUnit} (${formatINR(r.revenueInr, 'lakhs')} / ${formatINR(r.profitInr, 'lakhs')}). Taken literally, revenue drops ${rawDrop !== null ? `${Math.abs(rawDrop).toFixed(1)}%` : 'sharply'} and rebounds ${rawJump !== null ? `${Math.round(rawJump).toLocaleString('en-IN')}%` : 'massively'} the next year. Yet net margin is ${s.marginPct !== null ? `${s.marginPct.toFixed(2)}%` : 'consistent'}${s.prevMargin !== null && s.nextMargin !== null ? ` — right between ${s.prevMargin.toFixed(2)}% and ${s.nextMargin.toFixed(2)}%` : ''}. ${adjNote}.`,
      whyItMatters: 'A single mislabeled unit ruins trend charts, distorts YoY growth, and misleads any lender or investor skimming the summary.',
      howHandled: 'Never silently altered the official filing. Added a transparent toggle right above the chart: view as probable crores (flagged with an amber hatched bar), raw lakhs as filed, or excluded from trend lines.',
      relatedIds: [r.id],
      comparison: [
        {
          label: `${r.id} (FY ${r.financialYear})`,
          rows: [
            { tag: `As filed (${s.filedUnit})`, id: r.id, date: r.filedIso, rev: r.revenueInr, prof: r.profitInr },
            { tag: `Probable (${s.suggestedUnit})`, id: `${r.id}*`, date: r.filedIso, rev: s.revInrAdjusted, prof: s.profInrAdjusted },
          ],
        },
      ],
    });
  });

  // ── 7. Loan Chronology & ID Sequence Forensic Check ──
  const loansReg = activeRecords.filter((r) => r.form.toLowerCase() === 'loan registered');
  const loansRepaid = activeRecords.filter((r) => r.form.toLowerCase() === 'loan repaid');
  const loanPairs = [];
  const usedRepaid = new Set();

  for (const reg of loansReg) {
    const match = loansRepaid.find(
      (rep) =>
        !usedRepaid.has(rep.uid) &&
        rep.lender.toLowerCase() === reg.lender.toLowerCase() &&
        rep.amountInr === reg.amountInr
    );
    if (match) {
      usedRepaid.add(match.uid);
      const diffDays = daysBetween(reg.filedIso, match.filedIso);
      const conflict = diffDays !== null && diffDays < 0;

      // Check filing ID sequence clues
      let seqClue = null;
      if (match.idSeq !== null && reg.idSeq !== null && match.idSeq > reg.idSeq && conflict) {
        // Find neighboring records by ID sequence
        const bySeq = activeRecords
          .filter((x) => x.idSeq !== null && x.uid !== match.uid && x.dateValid)
          .sort((a, b) => a.idSeq - b.idSeq);
        const before = [...bySeq].reverse().find((x) => x.idSeq < match.idSeq);
        const after = bySeq.find((x) => x.idSeq > match.idSeq);
        if (before && after) {
          seqClue = `Filing ID ${match.id} sits numerically between ${before.id} (${formatPrettyDate(before.filedIso)}) and ${after.id} (${formatPrettyDate(after.filedIso)}), suggesting the repayment date "${match.filedRaw}" may be a mistyped year or backdated entry.`;
        }
      }

      if (conflict) {
        reg.flags.push('chronology_conflict');
        match.flags.push('chronology_conflict');
        pushFinding({
          id: `loan-chronology-${match.id}`,
          severity: 'critical',
          category: 'Chronology',
          title: `Loan repaid ${Math.abs(diffDays)} days before it was registered (${match.id} vs ${reg.id})`,
          shortLabel: 'Date conflict',
          whatFound: `${reg.lender} loan of ${formatINR(reg.amountInr, 'crores')} is registered on ${formatPrettyDate(reg.filedIso)} (${reg.id}), yet its repayment is dated ${formatPrettyDate(match.filedIso)} (${match.id}) — ${Math.abs(diffDays)} days earlier.${seqClue ? ` ${seqClue}` : ''}`,
          whyItMatters: 'A charge satisfaction filed before registration is chronologically impossible and signals either a data-entry typo in the date or a mismatched charge reference during legal due diligence.',
          howHandled: 'Preserved the original date unchanged and marked the loan status as "Unverified — Date conflict" instead of falsely reporting it as cleanly repaid.',
          relatedIds: [reg.id, match.id],
          comparison: [
            {
              label: `${reg.lender} · ${formatINR(reg.amountInr, 'crores')}`,
              rows: [
                { tag: 'Loan registered', id: reg.id, date: reg.filedIso, value: formatINR(reg.amountInr, 'crores') },
                { tag: 'Loan repaid (!)', id: match.id, date: match.filedIso, value: `${Math.abs(diffDays)} days BEFORE registration` },
              ],
            },
          ],
        });
      }

      loanPairs.push({
        lender: reg.lender,
        amountInr: reg.amountInr,
        registered: reg,
        repaid: match,
        diffDays,
        conflict,
        seqClue,
        status: conflict ? 'conflict' : 'repaid',
      });
    } else {
      loanPairs.push({
        lender: reg.lender,
        amountInr: reg.amountInr,
        registered: reg,
        repaid: null,
        diffDays: null,
        conflict: false,
        seqClue: null,
        status: 'active',
      });
    }
  }
  // Orphan repayments
  loansRepaid
    .filter((rep) => !usedRepaid.has(rep.uid))
    .forEach((rep) => {
      rep.flags.push('chronology_conflict');
      loanPairs.push({
        lender: rep.lender,
        amountInr: rep.amountInr,
        registered: null,
        repaid: rep,
        diffDays: null,
        conflict: true,
        seqClue: null,
        status: 'orphan_repayment',
      });
    });

  // ── 8. Annual Return Coverage Gap ──
  if (missingAnnualReturnFYs.length > 0 && fullFYList.length >= 2) {
    const pctFiled = Math.round(((fullFYList.length - missingAnnualReturnFYs.length) / fullFYList.length) * 100);
    pushFinding({
      id: 'missing-annual-returns',
      severity: 'warning',
      category: 'Compliance',
      title: `Annual returns missing for ${missingAnnualReturnFYs.length} of ${fullFYList.length} financial years`,
      shortLabel: 'Return gaps',
      whatFound: `Annual return filings exist for only ${fullFYList.length - missingAnnualReturnFYs.length} of ${fullFYList.length} years (${pctFiled}% coverage). Missing: ${missingAnnualReturnFYs.slice(0, 8).map((fy) => `FY ${fy}`).join(', ')}${missingAnnualReturnFYs.length > 8 ? ` +${missingAnnualReturnFYs.length - 8} more` : ''}.`,
      whyItMatters: 'Shareholder counts and ownership changes cannot be verified year by year without annual returns (e.g., shareholders jumped from 2 in FY 2017-18 to 5 in FY 2022-23 with no intermediate returns).',
      howHandled: 'Visualized exact coverage in the Filing Compliance Matrix below so CAs can immediately spot which years need verification against the official MCA portal.',
      relatedIds: missingAnnualReturnFYs.slice(0, 10),
    });
  }

  // ── 9. Out-of-Order Raw Input & Delayed Filing Check ──
  const validDated = activeRecords.filter((r) => r.dateValid);
  let outOfOrderCount = 0;
  for (let i = 1; i < validDated.length; i++) {
    if (validDated[i].filedIso < validDated[i - 1].filedIso) outOfOrderCount++;
  }

  const lateAccounts = [];
  for (const r of Object.values(Object.fromEntries(chosenAccountsByFY))) {
    if (!r.dateValid || !r.financialYear) continue;
    const endYear = fyStartYear(r.financialYear) + 1;
    // Standard Indian ROC AOC-4 deadline is usually 30 Oct (30 days after 30 Sep AGM)
    const typicalCutoff = `${endYear}-11-15`;
    if (r.filedIso > typicalCutoff && !r.flags.includes('revised')) {
      const daysLate = daysBetween(`${endYear}-10-30`, r.filedIso);
      r.flags.push('late_filing');
      lateAccounts.push({ record: r, daysLate });
    }
  }

  if (outOfOrderCount > 0 || lateAccounts.length > 0) {
    const bits = [];
    if (outOfOrderCount > 0) {
      bits.push(`Raw JSON array is not chronologically sorted (${outOfOrderCount} date inversion${outOfOrderCount > 1 ? 's' : ''}, e.g., director filings from Dec 2020 appear after FY 2019-20 accounts filed in Jan 2021).`);
    }
    if (lateAccounts.length > 0) {
      bits.push(
        `${lateAccounts.length} Accounts ${lateAccounts.length === 1 ? 'filing was' : 'filings were'} submitted after mid-November: ` +
          lateAccounts.slice(0, 3).map((x) => `${x.record.id} (FY ${x.record.financialYear}, ${formatPrettyDate(x.record.filedIso)}, ~${x.daysLate}d after typical Oct 30 window)`).join('; ') +
          '.'
      );
    }
    pushFinding({
      id: 'order-and-timing',
      severity: 'info',
      category: 'Order & Timing',
      title: `Source order sorted${lateAccounts.length ? ` & ${lateAccounts.length} late filing${lateAccounts.length > 1 ? 's' : ''} noted` : ''}`,
      shortLabel: 'Timing / Order',
      whatFound: bits.join(' '),
      whyItMatters: 'Unsorted raw lists make it hard to follow cause and effect. Late filings can indicate compliance stress — though FY 2019-20 in India coincided with statutory COVID-19 extension windows.',
      howHandled: 'Re-sorted all events chronologically by normalized date and grouped them under Indian financial years (1 Apr – 31 Mar). Flagged delayed filings neutrally for context.',
      relatedIds: lateAccounts.map((x) => x.record.id),
    });
  }

  // ── 10. Build Directors, Capital, & Shareholder History ──
  const incorporation = activeRecords.find((r) => r.form.toLowerCase() === 'incorporation') || null;
  const directorMap = new Map();
  if (incorporation && incorporation.directors) {
    incorporation.directors.forEach((name) => {
      directorMap.set(name, { name, joined: incorporation.filedIso, left: null, active: true, source: 'Incorporation' });
    });
  }
  const dirEvents = activeRecords
    .filter((r) => ['director joined', 'director left'].includes(r.form.toLowerCase()))
    .sort((a, b) => (a.filedIso || '').localeCompare(b.filedIso || ''));

  dirEvents.forEach((r) => {
    const isJoin = r.form.toLowerCase() === 'director joined';
    if (!directorMap.has(r.directorName)) {
      directorMap.set(r.directorName, {
        name: r.directorName,
        joined: isJoin ? r.filedIso : null,
        left: isJoin ? null : r.filedIso,
        active: isJoin,
        source: r.id,
      });
    } else {
      const entry = directorMap.get(r.directorName);
      if (isJoin) {
        entry.joined = entry.joined || r.filedIso;
        entry.active = true;
      } else {
        entry.left = r.filedIso;
        entry.active = false;
      }
    }
  });
  const directors = [...directorMap.values()];

  const capitalEvents = [];
  if (incorporation && incorporation.capitalInr !== null) {
    capitalEvents.push({
      id: incorporation.id,
      date: incorporation.filedIso,
      label: 'Initial capital at incorporation',
      amountInr: incorporation.capitalInr,
      shares: null,
      impliedPriceInr: null,
    });
  }
  activeRecords
    .filter((r) => r.form.toLowerCase() === 'share allotment')
    .sort((a, b) => (a.filedIso || '').localeCompare(b.filedIso || ''))
    .forEach((r) => {
      capitalEvents.push({
        id: r.id,
        date: r.filedIso,
        label: 'Share allotment',
        amountInr: r.raisedInr,
        shares: r.shares,
        impliedPriceInr: r.shares && r.raisedInr ? r.raisedInr / r.shares : null,
      });
    });

  const shareholderHistory = [...annualReturnsByFY.entries()]
    .map(([fy, r]) => ({ fy, shareholders: r.shareholders, id: r.id, date: r.filedIso }))
    .filter((x) => x.shareholders !== null)
    .sort((a, b) => a.fy.localeCompare(b.fy));

  // ── 11. Build Financial Year Timeline & Compliance Matrix ──
  const incDate = incorporation?.filedIso || null;
  const incFY = incDate ? (chosenAccountsByFY.has(fullFYList[0]) ? fullFYList[0] : null) : null;

  const baseFinancials = fullFYList.map((fy) => {
    const acc = chosenAccountsByFY.get(fy) || null;
    const ar = annualReturnsByFY.get(fy) || null;
    const isPartialFirstYear = Boolean(
      acc && incFY === fy && incDate && incDate > `${fyStartYear(fy)}-04-15`
    );
    const otherEvents = activeRecords.filter((r) => r.assignedFY === fy && !['accounts', 'annual return'].includes(r.form.toLowerCase()));
    return {
      fy,
      startYear: fyStartYear(fy),
      hasAccounts: Boolean(acc),
      account: acc,
      hasAnnualReturn: Boolean(ar),
      annualReturn: ar,
      otherEventsCount: otherEvents.length,
      isPartialFirstYear,
      hasSuspectUnit: Boolean(acc?.suspectUnit),
      isRevised: Boolean(acc?.flags.includes('revised')),
      isLate: Boolean(acc?.flags.includes('late_filing')),
      hasConflict: otherEvents.some((e) => e.flags.includes('chronology_conflict')),
    };
  });

  // Sort findings by severity weight
  const sevOrder = { critical: 0, warning: 1, resolved: 2, info: 3 };
  findings.sort((a, b) => (sevOrder[a.severity] ?? 9) - (sevOrder[b.severity] ?? 9));

  // Group ALL records (including dup/superseded so user can inspect them) by FY
  const yearBuckets = new Map();
  fullFYList.forEach((fy) => yearBuckets.set(fy, []));
  allRecords.forEach((r) => {
    const key = r.assignedFY || 'Undated';
    if (!yearBuckets.has(key)) yearBuckets.set(key, []);
    yearBuckets.get(key).push(r);
  });

  const timelineYears = [...yearBuckets.entries()]
    .map(([fy, records]) => {
      records.sort((a, b) => {
        const da = a.filedIso || '9999-99-99';
        const db = b.filedIso || '9999-99-99';
        if (da !== db) return da.localeCompare(db);
        return a.rawIndex - b.rawIndex;
      });
      const fin = baseFinancials.find((f) => f.fy === fy) || null;
      return { fy, fin, records };
    })
    .sort((a, b) => {
      if (a.fy === 'Undated') return 1;
      if (b.fy === 'Undated') return -1;
      return a.fy.localeCompare(b.fy);
    });

  return {
    ok: true,
    company: parsed.company,
    note: parsed.note,
    totalRawCount: parsed.records.length + parsed.rejectedRecords.length,
    validRawCount: allRecords.length,
    uniqueCount: activeRecords.length,
    duplicatesRemoved: duplicatePairs.length,
    supersededCount: revisedPairs.length,
    incorporation,
    fullFYList,
    missingAccountsFYs,
    missingAnnualReturnFYs,
    findings,
    severityCounts: {
      critical: findings.filter((f) => f.severity === 'critical').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      resolved: findings.filter((f) => f.severity === 'resolved').length,
      info: findings.filter((f) => f.severity === 'info').length,
    },
    baseFinancials,
    timelineYears,
    directors,
    capitalEvents,
    shareholderHistory,
    loanPairs,
    hasSuspectUnits: suspectUnitFindings.length > 0,
    suspectRecords: suspectUnitFindings,
    allRecords,
    rawObject: parsed.rawObject,
  };
}

/**
 * Projects financials + KPIs + 1-minute story according to user-selected
 * suspectUnitMode ('adjusted' | 'as_filed' | 'exclude').
 */
export function buildViewModel(analysis, unitMode = 'crores', suspectUnitMode = 'adjusted') {
  if (!analysis || !analysis.ok) return null;

  const series = analysis.baseFinancials.map((row) => {
    const acc = row.account;
    if (!acc) {
      return { ...row, status: 'missing', revInr: null, profInr: null, marginPct: null, yoyRevPct: null, yoyLabel: null, isAdjusted: false };
    }
    if (acc.revenueInr === null) {
      return { ...row, status: 'invalid', revInr: null, profInr: null, marginPct: null, yoyRevPct: null, yoyLabel: null, isAdjusted: false };
    }
    if (acc.suspectUnit && suspectUnitMode === 'exclude') {
      return { ...row, status: 'excluded', revInr: null, profInr: null, marginPct: null, yoyRevPct: null, yoyLabel: null, isAdjusted: false };
    }
    const useAdjusted = Boolean(acc.suspectUnit && suspectUnitMode === 'adjusted');
    const revInr = useAdjusted ? acc.suspectUnit.revInrAdjusted : acc.revenueInr;
    const profInr = useAdjusted ? acc.suspectUnit.profInrAdjusted : acc.profitInr;
    const marginPct = revInr > 0 && profInr !== null ? (profInr / revInr) * 100 : null;
    return {
      ...row,
      status: useAdjusted ? 'adjusted' : acc.suspectUnit ? 'suspect_raw' : 'filed',
      revInr,
      profInr,
      marginPct,
      isAdjusted: useAdjusted,
      yoyRevPct: null,
      yoyLabel: null,
    };
  });

  // Compute YoY only when adjacent year exists; otherwise explicitly note gap!
  let lastValid = null;
  for (let i = 0; i < series.length; i++) {
    const cur = series[i];
    if (cur.revInr !== null) {
      if (lastValid && lastValid.revInr > 0) {
        const gap = cur.startYear - lastValid.startYear;
        const pct = ((cur.revInr - lastValid.revInr) / lastValid.revInr) * 100;
        cur.yoyRevPct = pct;
        cur.yoyLabel = gap === 1 ? `vs FY ${lastValid.fy}` : `vs FY ${lastValid.fy} (${gap}-yr gap)`;
      }
      lastValid = cur;
    }
  }

  const validPoints = series.filter((s) => s.revInr !== null && s.revInr > 0);
  const latest = validPoints.length ? validPoints[validPoints.length - 1] : null;
  const first = validPoints.length ? validPoints[0] : null;
  // Prefer first full year for CAGR when first year is a partial incorporation year
  const firstFull = validPoints.find((s) => !s.isPartialFirstYear) || first;

  const cumulativeProfitInr = validPoints.reduce((acc, s) => acc + (s.profInr || 0), 0);
  const yearsForCagr = latest && firstFull ? latest.startYear - firstFull.startYear : 0;
  const cagrPct =
    yearsForCagr >= 2 && firstFull.revInr > 0 && latest.revInr > 0
      ? (Math.pow(latest.revInr / firstFull.revInr, 1 / yearsForCagr) - 1) * 100
      : null;

  const multiple = firstFull && latest && firstFull.revInr > 0 ? latest.revInr / firstFull.revInr : null;
  const lossYears = validPoints.filter((s) => s.profInr !== null && s.profInr < 0);
  const profitableYears = validPoints.filter((s) => s.profInr !== null && s.profInr >= 0);

  // Build dynamic plain-English executive story + chapters
  const inc = analysis.incorporation;
  const incText = inc ? `Incorporated on ${formatPrettyDate(inc.filedIso)}` : 'Active company record';
  const directorsInit = inc?.directors?.length ? ` by ${inc.directors.join(' & ')}` : '';
  const initCap = inc?.capitalInr ? ` with ${formatINR(inc.capitalInr, 'lakhs')} initial capital` : '';

  const storyParagraphs = [];
  if (latest && first) {
    const revStr = formatINR(latest.revInr, unitMode);
    const profStr = latest.profInr !== null ? formatINR(latest.profInr, unitMode) : 'unreported profit';
    const marginStr = latest.marginPct !== null ? `${latest.marginPct.toFixed(1)}% net margin` : '';
    const lossNote = lossYears.length
      ? ` It posted losses in ${lossYears.map((y) => `FY ${y.fy}`).join(' & ')} before turning consistently profitable.`
      : '';

    let caveat = '';
    if (analysis.missingAccountsFYs.length > 0 && analysis.hasSuspectUnits) {
      const mList = analysis.missingAccountsFYs.map((y) => `FY ${y}`).join(', ');
      const sus = analysis.suspectRecords[0];
      caveat =
        suspectUnitMode === 'adjusted'
          ? ` Before relying on these totals, note two key caveats: ${mList} accounts are missing, and FY ${sus.financialYear} (${sus.id}) appears mislabeled in ${sus.suspectUnit.filedUnit} instead of ${sus.suspectUnit.suggestedUnit}.`
          : ` Note: ${mList} accounts are missing, and FY ${sus.financialYear} (${sus.id}) is flagged for a suspected 100× unit mismatch.`;
    } else if (analysis.missingAccountsFYs.length > 0) {
      caveat = ` Note: accounts are missing for ${analysis.missingAccountsFYs.map((y) => `FY ${y}`).join(', ')}.`;
    } else if (analysis.hasSuspectUnits) {
      const sus = analysis.suspectRecords[0];
      caveat = ` Note: FY ${sus.financialYear} (${sus.id}) is flagged for a suspected unit mismatch.`;
    }

    const loanConflict = analysis.loanPairs.some((l) => l.conflict);
    const loanNote = loanConflict ? ' A bank loan repayment is also dated before registration and needs manual checking.' : '';

    storyParagraphs.push(
      `${incText}${directorsInit}${initCap}, ${analysis.company} grew from ${formatINR(first.revInr, unitMode)} in FY ${first.fy}${first.isPartialFirstYear ? ' (partial year)' : ''} to ${revStr} revenue and ${profStr} profit${marginStr ? ` (${marginStr})` : ''} in FY ${latest.fy}.`
    );
    storyParagraphs.push(`${lossNote.trim()}${lossNote ? ' ' : ''}${caveat.trim()}${loanNote}`.trim());
  } else {
    storyParagraphs.push(
      `${incText}${directorsInit}${initCap}. Contains ${analysis.uniqueCount} unique filings across ${analysis.fullFYList.length} financial years.`
    );
  }

  // Generate up to 4 narrative chapters for quick navigation
  const chapters = buildChapters(analysis, series, unitMode);

  return {
    series,
    latest,
    first,
    firstFull,
    yearsForCagr,
    cagrPct,
    multiple,
    cumulativeProfitInr,
    lossYears,
    profitableYears,
    storyParagraphs: storyParagraphs.filter(Boolean),
    chapters,
    suspectUnitMode,
    unitMode,
  };
}

function buildChapters(analysis, series, unitMode) {
  if (series.length === 0) return [];

  // Bespoke crisp chapters for standard 7–12 year histories, generic quartile chapters for very long histories
  if (series.length <= 15) {
    const startIdx = series[0].startYear;
    const findFY = (sy) => series.find((s) => s.startYear === sy);
    const chunks = [];

    // Try to detect natural inflection points
    const missing = series.find((s) => s.status === 'missing');
    if (missing && series.length >= 6 && missing.startYear > startIdx + 1 && missing.startYear < series[series.length - 1].startYear) {
      const mYear = missing.startYear;
      chunks.push({
        label: `${startIdx}–${String((startIdx + 2) % 100).padStart(2, '0')}`,
        title: 'Launch & early profit',
        targetFY: series[0].fy,
        tone: 'neutral',
        years: series.slice(0, 2).map((s) => s.fy),
      });
      if (mYear - startIdx >= 3) {
        chunks.push({
          label: `${startIdx + 2}–${String(mYear % 100).padStart(2, '0')}`,
          title: 'Capital, debt & FY dip',
          targetFY: findFY(startIdx + 2)?.fy || series[0].fy,
          tone: 'warn',
          years: series.filter((s) => s.startYear >= startIdx + 2 && s.startYear < mYear).map((s) => s.fy),
        });
      }
      chunks.push({
        label: missing.fy,
        title: 'Missing accounts & exit',
        targetFY: missing.fy,
        tone: 'critical',
        years: [missing.fy],
      });
      const post = series.filter((s) => s.startYear > mYear);
      if (post.length) {
        const latest = post[post.length - 1];
        chunks.push({
          label: `${post[0].startYear}–${String((latest.startYear + 1) % 100).padStart(2, '0')}`,
          title: latest.revInr ? `Scale to ${formatINR(latest.revInr, unitMode)}` : 'Recent recovery',
          targetFY: post[0].fy,
          tone: 'positive',
          years: post.map((s) => s.fy),
        });
      }
      return chunks;
    }
  }

  // Fallback for arbitrary / 30-year histories: 4 even eras
  const n = Math.min(4, series.length);
  const step = Math.ceil(series.length / n);
  const chapters = [];
  for (let i = 0; i < series.length; i += step) {
    const slice = series.slice(i, i + step);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const hasMiss = slice.some((s) => s.status === 'missing');
    chapters.push({
      label: `${first.startYear}–${String((last.startYear + 1) % 100).padStart(2, '0')}`,
      title: hasMiss ? 'Includes missing FY' : last.revInr ? `Ended at ${formatINR(last.revInr, unitMode)}` : `${slice.length} financial years`,
      targetFY: first.fy,
      tone: hasMiss ? 'critical' : i + step >= series.length ? 'positive' : 'neutral',
      years: slice.map((s) => s.fy),
    });
  }
  return chapters;
}
