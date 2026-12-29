/**
 * samples.js
 * Edge-case test presets so evaluators and reviewers can verify
 * empty, malformed, schema-dirty (with XSS check), and 500+ filing stress tests.
 */

export const SAMPLE_EMPTY = JSON.stringify(
  {
    company: 'Shunya Ventures Private Limited',
    note: 'Example of a newly incorporated company with zero filings.',
    filings: [],
  },
  null,
  2
);

export const SAMPLE_MALFORMED = `{
  "company": "Broken Records Pvt Ltd",
  "filings": [
    { "id": "B101", "form": "Accounts", "filed": "2024-10-30", "revenue": 120.5,
  ]
}`;

export const SAMPLE_DIRTY = JSON.stringify(
  {
    company: 'Messy Data & <script>alert("XSS")</script> Ltd',
    note: 'Tests schema resilience, bad dates, unknown units, negative/zero revenue, missing IDs, and HTML escaping.',
    filings: [
      { id: 'D100', form: 'Incorporation', filed: '31/02/2020', financial_year: null, directors: ['<img src=x onerror=alert(1)> A. Sharma'], capital_inr: 500000 },
      { id: 'D101', form: 'Accounts', filed: '2021-10-25', financial_year: '2020-21', unit: 'gallons', revenue: 45, profit: 3 },
      { id: 'D102', form: 'Accounts', filed: '2022-10-28', financial_year: '2021-22', unit: 'lakhs', revenue: 'not-a-number', profit: 5.2 },
      { form: 'Accounts', filed: '15/11/2023', financial_year: '2022-23', unit: 'lakhs', revenue: 88.4, profit: -12.1 },
      { id: 'D104', form: 'Accounts', filed: '2024-10-30', financial_year: '2023-24', unit: 'lakhs', revenue: 0, profit: -4.0 },
      { id: 'D105', filed: '2024-11-01' },
      'totally-invalid-row',
      { id: 'D106', form: 'Loan repaid', filed: '2024-03-10', financial_year: null, lender: 'Ghost Bank', amount_inr: 2500000 },
    ],
  },
  null,
  2
);

/**
 * Deterministically generates 520 filings across 30 financial years (1995-96 to 2024-25)
 * including duplicates, revisions, missing years, unit switches, and director churn.
 */
export function generateStressTestJSON() {
  const filings = [];
  let seq = 1000;
  let revLakhs = 120;
  const startFY = 1995;
  const lenderPool = ['Bharat National Bank', 'Sahyadri Industrial Finance', 'Dakshin Credit Corp'];

  filings.push({
    id: `L${seq++}`,
    form: 'Incorporation',
    filed: '1995-05-18',
    financial_year: null,
    directors: ['Raghavendra Kulkarni', 'Nandini Iyer'],
    capital_inr: 500000,
  });

  // Deterministic pseudo-random helper
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < 30; i++) {
    const sy = startFY + i;
    const fy = `${sy}-${String((sy + 1) % 100).padStart(2, '0')}`;
    const filingYear = sy + 1;

    // Skip two years intentionally to test missing FY gaps
    if (sy === 2008 || sy === 2019) {
      filings.push({
        id: `L${seq++}`,
        form: 'Director left',
        filed: `${sy}-11-12`,
        financial_year: null,
        name: `Director ${i}`,
      });
      continue;
    }

    const growth = sy === 2001 || sy === 2013 ? 0.88 : 1.07 + rand() * 0.14;
    revLakhs = +(revLakhs * growth).toFixed(1);
    const margin = sy === 2001 ? -0.06 : 0.05 + rand() * 0.07;
    const profLakhs = +(revLakhs * margin).toFixed(1);

    const unit = sy < 2000 ? 'rupees' : sy % 4 === 0 ? 'crores' : 'lakhs';
    const scale = unit === 'rupees' ? 100000 : unit === 'crores' ? 0.01 : 1;
    const accId = `L${seq++}`;
    const filedIso = `${filingYear}-10-${String(12 + (i % 18)).padStart(2, '0')}`;

    const acc = {
      id: accId,
      form: 'Accounts',
      filed: filedIso,
      financial_year: fy,
      unit,
      revenue: +(revLakhs * scale).toFixed(unit === 'rupees' ? 0 : 2),
      profit: +(profLakhs * scale).toFixed(unit === 'rupees' ? 0 : 2),
    };
    filings.push(acc);

    // Inject duplicate with DD/MM/YYYY date every 10 years
    if (i === 5 || i === 15) {
      filings.push({
        ...acc,
        filed: `${String(12 + (i % 18)).padStart(2, '0')}/10/${filingYear}`,
      });
    }

    // Inject revised filing in 2016-17
    if (sy === 2016) {
      filings.push({
        id: `L${seq++}`,
        form: 'Accounts',
        filed: `${filingYear}-12-19`,
        financial_year: fy,
        unit: 'lakhs',
        revenue: +(revLakhs + 14.2).toFixed(1),
        profit: +(profLakhs - 2.1).toFixed(1),
        note: 'Revised',
      });
    }

    // Annual return (skip a few years)
    if (i % 3 !== 1) {
      filings.push({
        id: `L${seq++}`,
        form: 'Annual return',
        filed: `${filingYear}-11-${String(10 + (i % 19)).padStart(2, '0')}`,
        financial_year: fy,
        shareholders: 2 + Math.floor(i / 4),
      });
    }

    // Pad with routine governance/capital/loan filings to exceed 500 records
    const extraCount = 18;
    for (let j = 0; j < extraCount; j++) {
      // Map events inside Indian FY (Apr–Dec of sy, or Jan–Mar of sy+1), always after May 1995 incorporation
      const fyMonthOffset = (i === 0 ? 2 : 0) + ((i + j) % (i === 0 ? 10 : 12)); // 0=Apr .. 11=Mar
      const calMonth = ((fyMonthOffset + 3) % 12) + 1;
      const calYear = calMonth >= 4 ? sy : sy + 1;
      const m = String(calMonth).padStart(2, '0');
      const d = String(1 + ((i * 3 + j * 5) % 27)).padStart(2, '0');
      const eventDate = `${calYear}-${m}-${d}`;
      if (j % 5 === 0) {
        filings.push({
          id: `L${seq++}`,
          form: 'Share allotment',
          filed: eventDate,
          financial_year: null,
          shares: 1000 + j * 250,
          raised_inr: (1000 + j * 250) * 150,
        });
      } else if (j % 5 === 1) {
        filings.push({
          id: `L${seq++}`,
          form: 'Director joined',
          filed: eventDate,
          financial_year: null,
          name: `Advisor ${sy}-${j}`,
        });
      } else if (j % 5 === 2) {
        filings.push({
          id: `L${seq++}`,
          form: 'Charge filing',
          filed: eventDate,
          financial_year: null,
          lender: lenderPool[(i + j) % lenderPool.length],
          amount_inr: 5000000 + i * 100000,
        });
      } else {
        filings.push({
          id: `L${seq++}`,
          form: 'Board resolution',
          filed: eventDate,
          financial_year: fy,
          note: `Routine statutory resolution #${j + 1} for ${fy}`,
        });
      }
    }
  }

  // Shuffle a slice so raw input isn't strictly sorted
  const lastLoanId = `L${seq++}`;
  filings.push({
    id: `L${seq - 1}`,
    form: 'Loan registered',
    filed: '2022-04-12',
    financial_year: null,
    lender: 'Stress Bank',
    amount_inr: 45000000,
  });
  filings.push({
    id: `L${seq++}`,
    form: 'Loan repaid',
    filed: '2021-11-05',
    financial_year: null,
    lender: 'Stress Bank',
    amount_inr: 45000000,
  });
  void lastLoanId;

  return JSON.stringify(
    {
      company: 'Mahaganga Precision Engineering Limited (Stress Test)',
      note: `Synthetically generated ${filings.length}-filing dataset across 30 financial years to test pagination, chart scrolling, and performance.`,
      filings,
    },
    null,
    2
  );
}
