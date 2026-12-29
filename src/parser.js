/**
 * parser.js
 * Pure input validation, date normalization, and monetary unit conversion.
 * Never mutates source objects and never throws on untrusted input.
 */

export const UNIT_FACTORS_TO_INR = Object.freeze({
  rupee: 1,
  rupees: 1,
  inr: 1,
  thousand: 1_000,
  thousands: 1_000,
  lakh: 100_000,
  lakhs: 100_000,
  lac: 100_000,
  lacs: 100_000,
  crore: 10_000_000,
  crores: 10_000_000,
  cr: 10_000_000,
});

export function normalizeUnitName(rawUnit) {
  if (rawUnit === null || rawUnit === undefined || rawUnit === '') return null;
  const key = String(rawUnit).trim().toLowerCase();
  if (!(key in UNIT_FACTORS_TO_INR)) return null;
  if (key === 'rupee' || key === 'inr') return 'rupees';
  if (key === 'thousand' || key === 'thousands') return 'thousands';
  if (key === 'lakh' || key === 'lac' || key === 'lacs') return 'lakhs';
  if (key === 'crore' || key === 'cr') return 'crores';
  return key;
}

/**
 * Parses YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY into { iso, format, valid, error }.
 * Validates calendar dates strictly (rejects 2023-02-31, 32/01/2020, etc.).
 */
export function parseFilingDate(rawDate) {
  if (typeof rawDate !== 'string' || !rawDate.trim()) {
    return { iso: null, format: 'missing', valid: false, original: rawDate ?? null, error: 'Missing date' };
  }
  const value = rawDate.trim();

  // ISO: YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    if (isValidCalendarDate(+y, +m, +d)) {
      return { iso: `${y}-${m}-${d}`, format: 'iso', valid: true, original: value, error: null };
    }
    return { iso: null, format: 'iso', valid: false, original: value, error: `Invalid calendar date "${value}"` };
  }

  // Indian / DMY: DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/.exec(value);
  if (dmyMatch) {
    const day = +dmyMatch[1];
    const month = +dmyMatch[3];
    const year = +dmyMatch[4];
    if (isValidCalendarDate(year, month, day)) {
      const mm = String(month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      return {
        iso: `${year}-${mm}-${dd}`,
        format: dmyMatch[2] === '/' ? 'dmy_slash' : 'dmy_dash',
        valid: true,
        original: value,
        error: null,
      };
    }
    return { iso: null, format: 'dmy', valid: false, original: value, error: `Invalid calendar date "${value}"` };
  }

  return { iso: null, format: 'unknown', valid: false, original: value, error: `Unrecognized date format "${value}"` };
}

function isValidCalendarDate(year, month, day) {
  if (year < 1850 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/**
 * Normalizes financial year strings like "2016-17", "2016-2017", "FY 2016-17".
 */
export function normalizeFY(rawFY) {
  if (rawFY === null || rawFY === undefined || rawFY === '') return null;
  const str = String(rawFY).trim().replace(/^FY\s*/i, '');
  const m = /^(\d{4})\s*[-–/]\s*(\d{2}|\d{4})$/.exec(str);
  if (!m) return null;
  const start = +m[1];
  let endShort = m[2].length === 4 ? +m[2] : Math.floor(start / 100) * 100 + +m[2];
  if (m[2].length === 2 && endShort < start) endShort += 100;
  if (endShort !== start + 1) return null;
  return `${start}-${String(endShort % 100).padStart(2, '0')}`;
}

/**
 * Maps an ISO date (YYYY-MM-DD) to the Indian financial year (1 Apr – 31 Mar).
 */
export function isoDateToIndianFY(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const year = +isoDate.slice(0, 4);
  const month = +isoDate.slice(5, 7);
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function fyStartYear(fy) {
  if (!fy) return null;
  const m = /^(\d{4})-/.exec(fy);
  return m ? +m[1] : null;
}

export function makeFYFromStartYear(startYear) {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/**
 * Extracts trailing integer from IDs like "S1190" for sequence ordering diagnostics.
 */
export function extractIdSequence(id) {
  if (typeof id !== 'string') return null;
  const m = /(\d+)$/.exec(id.trim());
  return m ? +m[1] : null;
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const cleaned = val.replace(/[,\s₹]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Parses and validates raw JSON text or a JS object into a clean normalized bundle.
 * Returns { ok, status, company, note, records, rejectedRecords, inputIssues, parseError, rawObject }.
 * status: 'ok' | 'empty' | 'error'
 */
export function parseFilingsInput(input) {
  const inputIssues = [];
  let rawObject = null;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return {
        ok: false,
        status: 'empty',
        company: null,
        note: null,
        records: [],
        rejectedRecords: [],
        inputIssues: [{ severity: 'info', code: 'EMPTY_INPUT', message: 'No JSON was provided. Paste or upload a filings JSON file to generate a company story.' }],
        parseError: null,
        rawObject: null,
      };
    }
    try {
      rawObject = JSON.parse(trimmed);
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        company: null,
        note: null,
        records: [],
        rejectedRecords: [],
        inputIssues: [],
        parseError: `Could not read JSON syntax: ${err.message}`,
        rawObject: null,
      };
    }
  } else if (input && typeof input === 'object') {
    rawObject = input;
  } else {
    return {
      ok: false,
      status: 'empty',
      company: null,
      note: null,
      records: [],
      rejectedRecords: [],
      inputIssues: [{ severity: 'info', code: 'EMPTY_INPUT', message: 'Input is empty.' }],
      parseError: null,
      rawObject: null,
    };
  }

  // Support either { company, filings: [...] } or a bare array [...]
  let filingsArray = null;
  let company = 'Unnamed Company';
  let note = null;

  if (Array.isArray(rawObject)) {
    filingsArray = rawObject;
    inputIssues.push({
      severity: 'info',
      code: 'BARE_ARRAY',
      message: 'Input is a raw array of filings without a company header; using "Unnamed Company".',
    });
  } else if (rawObject && typeof rawObject === 'object') {
    if (typeof rawObject.company === 'string' && rawObject.company.trim()) {
      company = rawObject.company.trim();
    } else if (rawObject.company !== undefined && rawObject.company !== null) {
      inputIssues.push({
        severity: 'warning',
        code: 'INVALID_COMPANY_NAME',
        message: 'Field "company" was not a valid text string; defaulted to "Unnamed Company".',
      });
    }
    if (typeof rawObject.note === 'string' && rawObject.note.trim()) {
      note = rawObject.note.trim();
    }
    if (Array.isArray(rawObject.filings)) {
      filingsArray = rawObject.filings;
    } else if (rawObject.filings === undefined) {
      return {
        ok: false,
        status: 'error',
        company,
        note,
        records: [],
        rejectedRecords: [],
        inputIssues,
        parseError: 'Expected a "filings" array (e.g. { "company": "...", "filings": [...] }) or a top-level JSON array.',
        rawObject,
      };
    } else {
      return {
        ok: false,
        status: 'error',
        company,
        note,
        records: [],
        rejectedRecords: [],
        inputIssues,
        parseError: `Field "filings" must be an array, but received ${typeof rawObject.filings}.`,
        rawObject,
      };
    }
  } else {
    return {
      ok: false,
      status: 'error',
      company: null,
      note: null,
      records: [],
      rejectedRecords: [],
      inputIssues,
      parseError: `Expected a JSON object or array, but received ${typeof rawObject}.`,
      rawObject,
    };
  }

  if (filingsArray.length === 0) {
    return {
      ok: true,
      status: 'empty',
      company,
      note,
      records: [],
      rejectedRecords: [],
      inputIssues: [
        ...inputIssues,
        { severity: 'info', code: 'ZERO_FILINGS', message: `Found 0 filings for ${company}. There is no filing history to display yet.` },
      ],
      parseError: null,
      rawObject,
    };
  }

  const records = [];
  const rejectedRecords = [];

  filingsArray.forEach((raw, rawIndex) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      rejectedRecords.push({ rawIndex, reason: 'Row is not a JSON object', raw });
      return;
    }

    const rowWarnings = [];
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null;
    if (!id) {
      rowWarnings.push('Missing filing ID; assigned temporary row reference.');
    }
    const form = typeof raw.form === 'string' && raw.form.trim() ? raw.form.trim() : null;
    if (!form) {
      rejectedRecords.push({ rawIndex, id, reason: 'Missing required "form" type', raw });
      return;
    }

    const dateInfo = parseFilingDate(raw.filed);
    if (!dateInfo.valid) {
      rowWarnings.push(`Date issue: ${dateInfo.error}.`);
    }

    const normalizedFY = normalizeFY(raw.financial_year);
    if (raw.financial_year !== null && raw.financial_year !== undefined && raw.financial_year !== '' && !normalizedFY) {
      rowWarnings.push(`Unrecognized financial_year "${raw.financial_year}".`);
    }

    const effectiveFY = normalizedFY || (dateInfo.valid ? isoDateToIndianFY(dateInfo.iso) : null);

    const record = {
      uid: `${id || 'ROW'}-${rawIndex}`,
      rawIndex,
      id: id || `ROW-${rawIndex + 1}`,
      hasRealId: Boolean(id),
      idSeq: id ? extractIdSequence(id) : null,
      form,
      filedRaw: raw.filed ?? null,
      filedIso: dateInfo.iso,
      dateFormat: dateInfo.format,
      dateValid: dateInfo.valid,
      dateError: dateInfo.error,
      financialYearRaw: raw.financial_year ?? null,
      financialYear: normalizedFY,
      assignedFY: effectiveFY,
      note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : null,
      rowWarnings,
      raw,
    };

    // Form-specific normalization
    const formLower = form.toLowerCase();
    if (formLower === 'accounts') {
      const unitNorm = normalizeUnitName(raw.unit);
      const revNum = toFiniteNumber(raw.revenue);
      const profNum = toFiniteNumber(raw.profit);

      if (!unitNorm) {
        rowWarnings.push(raw.unit ? `Unknown monetary unit "${raw.unit}"; cannot safely convert.` : 'Missing monetary "unit" field.');
      }
      if (revNum === null) {
        rowWarnings.push(`Invalid or missing revenue value "${raw.revenue}".`);
      }
      if (profNum === null) {
        rowWarnings.push(`Invalid or missing profit value "${raw.profit}".`);
      }
      const factor = unitNorm ? UNIT_FACTORS_TO_INR[unitNorm] : null;
      record.unitRaw = raw.unit ?? null;
      record.unit = unitNorm;
      record.revenueRaw = revNum;
      record.profitRaw = profNum;
      record.revenueInr = factor !== null && revNum !== null ? Math.round(revNum * factor) : null;
      record.profitInr = factor !== null && profNum !== null ? Math.round(profNum * factor) : null;
    } else if (formLower === 'incorporation') {
      record.directors = Array.isArray(raw.directors)
        ? raw.directors.filter((d) => typeof d === 'string' && d.trim()).map((d) => d.trim())
        : [];
      record.capitalInr = toFiniteNumber(raw.capital_inr);
    } else if (formLower === 'annual return') {
      const sh = toFiniteNumber(raw.shareholders);
      record.shareholders = sh !== null && sh >= 0 ? Math.round(sh) : null;
    } else if (formLower === 'share allotment') {
      record.shares = toFiniteNumber(raw.shares);
      record.raisedInr = toFiniteNumber(raw.raised_inr);
    } else if (formLower === 'loan registered' || formLower === 'loan repaid') {
      record.lender = typeof raw.lender === 'string' && raw.lender.trim() ? raw.lender.trim() : 'Unspecified lender';
      record.amountInr = toFiniteNumber(raw.amount_inr);
    } else if (formLower === 'director left' || formLower === 'director joined') {
      record.directorName = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Unnamed director';
    }

    records.push(record);
  });

  if (rejectedRecords.length > 0) {
    inputIssues.push({
      severity: 'warning',
      code: 'REJECTED_ROWS',
      message: `${rejectedRecords.length} malformed ${rejectedRecords.length === 1 ? 'row was' : 'rows were'} skipped during parsing.`,
    });
  }

  return {
    ok: records.length > 0 || rejectedRecords.length === 0,
    status: records.length === 0 ? 'error' : 'ok',
    company,
    note,
    records,
    rejectedRecords,
    inputIssues,
    parseError: records.length === 0 ? 'No valid filings remained after validation.' : null,
    rawObject,
  };
}
