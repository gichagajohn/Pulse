const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const PublicInsights = require('../public-insights.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(match => match[1]);
const mainScript = scripts.find(source => source.includes('const SUPABASE_URL'));
const resultsSource = mainScript.slice(
  mainScript.indexOf('  let settledResultsCache = [];'),
  mainScript.indexOf('  async function renderResults(){')
);
const paymentSource = mainScript.slice(
  mainScript.indexOf('  const PLAN_LABELS ='),
  mainScript.indexOf('  function payWithMpesa(plan){')
);

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { names.forEach(name => this.values.add(name)); }
  remove(...names) { names.forEach(name => this.values.delete(name)); }
  contains(name) { return this.values.has(name); }
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.classList = new FakeClassList();
    this.attributes = {};
    this.dataset = {};
    this.innerHTML = '';
    this.textContent = '';
    this.label = null;
    this.listeners = {};
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; }
  querySelector(selector) { return selector === 'span:last-child' ? this.label : null; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function createHarness() {
  const document = { elements: {}, filters: [] };
  const ids = ['results-list', 'results-count', 'outcome-strip', 'ticket-results', 'payment-step-request', 'payment-step-prompt', 'payment-step-confirm', 'payment-step-access'];
  ids.forEach(id => { document.elements[id] = new FakeElement(id); });
  document.elements['results-list'].setAttribute('aria-busy', 'false');
  const labels = ['Request STK push', 'STK prompt sent', 'Provider confirmation', 'Access activated'];
  ids.filter(id => id.startsWith('payment-step-')).forEach((id, index) => { document.elements[id].label = { textContent: labels[index] }; });
  ['all', 'win', 'loss', 'void'].forEach(filter => {
    const button = new FakeElement(`filter-${filter}`);
    button.dataset.resultFilter = filter;
    button.setAttribute('aria-pressed', String(filter === 'all'));
    document.filters.push(button);
  });
  document.getElementById = function (id) { return this.elements[id]; };
  document.querySelectorAll = function (selector) { return selector === '[data-result-filter]' ? this.filters : []; };
  const context = vm.createContext({
    document,
    PublicInsights,
    escapeHTML,
    formatDisplayDate: date => date,
    formatPerformanceUnits: value => value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)} u`,
    console
  });
  vm.runInContext(resultsSource, context);
  vm.runInContext(paymentSource, context);
  return { context, document };
}

const fixtures = [
  { id: 3, fixture_id: 3, ticket_date: '2026-11-08', home_team: 'Gamma', away_team: 'Gamma Away', league: 'League C', market: 'Under 3.5', outcome: 'void', home_score: 1, away_score: 1 },
  { id: 2, fixture_id: 2, ticket_date: '2026-11-07', home_team: 'Beta', away_team: 'Beta Away', league: 'League B', market: 'BTTS', outcome: 'loss', home_score: 0, away_score: 1 },
  { id: 1, fixture_id: 1, ticket_date: '2026-11-06', home_team: 'Alpha', away_team: 'Alpha Away', league: 'League A', market: 'Over 1.5', outcome: 'win', home_score: 2, away_score: 0 }
];

test('rendered result filters show only real matching rows and update accessible pressed states', () => {
  const { context, document } = createHarness();
  context.__fixtures = fixtures;
  vm.runInContext('settledResultsCache = __fixtures;', context);
  context.renderOutcomeStrip();
  const originalStrip = document.elements['outcome-strip'].innerHTML;
  context.setResultFilter('loss');
  const rendered = document.elements['results-list'].innerHTML;
  assert.match(rendered, /Beta/);
  assert.doesNotMatch(rendered, /Alpha|Gamma/);
  assert.equal(document.elements['results-count'].textContent, '1 shown · Latest 3 settled selections');
  assert.equal(document.filters.find(button => button.dataset.resultFilter === 'loss').getAttribute('aria-pressed'), 'true');
  assert.equal(document.filters.find(button => button.dataset.resultFilter === 'all').getAttribute('aria-pressed'), 'false');
  assert.equal(document.elements['outcome-strip'].innerHTML, originalStrip, 'filtering must not hide recent losses/wins from the strip');
});

test('recent outcome strip uses W/L/V text and accessible fixture labels rather than color alone', () => {
  const { context, document } = createHarness();
  context.__fixtures = fixtures;
  vm.runInContext('settledResultsCache = __fixtures;', context);
  context.renderOutcomeStrip();
  const strip = document.elements['outcome-strip'].innerHTML;
  ['outcome-item void', 'outcome-item loss', 'outcome-item win'].forEach(className => assert.match(strip, new RegExp(className)));
  ['Gamma versus Gamma Away — void', 'Beta versus Beta Away — loss', 'Alpha versus Alpha Away — win'].forEach(label => assert.match(strip, new RegExp(label)));
  assert.ok(strip.indexOf('Gamma') < strip.indexOf('Beta') && strip.indexOf('Beta') < strip.indexOf('Alpha'));
});

test('recent ticket table shows whole-accumulator outcomes and excludes single-leg tickets', () => {
  const { context, document } = createHarness();
  context.__ticketRows = [
    { id: 1, ticket_id: 20, ticket_date: '2026-11-07', outcome: 'win', odds: 1.5 },
    { id: 2, ticket_id: 20, ticket_date: '2026-11-07', outcome: 'win', odds: 2 },
    { id: 3, ticket_id: 21, ticket_date: '2026-11-08', outcome: 'win', odds: 1.5 },
    { id: 4, ticket_id: 21, ticket_date: '2026-11-08', outcome: 'loss', odds: 2 },
    { id: 5, ticket_id: 22, ticket_date: '2026-11-08', outcome: 'win', odds: 2 },
    { id: 6, ticket_id: 23, ticket_date: '2026-11-09', outcome: 'win', odds: 2 },
    { id: 7, ticket_id: 23, ticket_date: '2026-11-09', outcome: 'pending', odds: null }
  ];
  context.renderTicketResults(context.__ticketRows);
  const rendered = document.elements['ticket-results'].innerHTML;
  assert.match(rendered, /#20[\s\S]*?3\.00[\s\S]*?tag win[\s\S]*?\+2\.00 u/);
  assert.match(rendered, /#21[\s\S]*?tag loss[\s\S]*?-1\.00 u/);
  assert.match(rendered, /#23[\s\S]*?tag pending/);
  assert.doesNotMatch(rendered, /#22/);
  assert.ok(rendered.indexOf('#23') < rendered.indexOf('#21') && rendered.indexOf('#21') < rendered.indexOf('#20'));
});

test('payment stepper never activates access before provider success', () => {
  const { context, document } = createHarness();
  const steps = ['payment-step-request', 'payment-step-prompt', 'payment-step-confirm', 'payment-step-access'].map(id => document.elements[id]);
  context.setPaymentStage('awaiting');
  assert.ok(steps[0].classList.contains('is-complete'));
  assert.ok(steps[1].classList.contains('is-complete'));
  assert.ok(steps[2].classList.contains('is-active'));
  assert.equal(steps[2].getAttribute('aria-current'), 'step');
  assert.equal(steps[3].getAttribute('aria-label'), 'Access activated: pending');
  assert.equal(steps[3].classList.contains('is-complete'), false);

  context.setPaymentStage('failed');
  assert.ok(steps[2].classList.contains('is-error'));
  assert.equal(steps[3].classList.contains('is-complete'), false);

  context.setPaymentStage('error');
  assert.ok(steps[0].classList.contains('is-error'));
  assert.equal(steps[3].classList.contains('is-complete'), false);

  context.setPaymentStage('success');
  steps.forEach(step => assert.ok(step.classList.contains('is-complete')));
  assert.equal(steps[3].getAttribute('aria-label'), 'Access activated: complete');
});


test('daily picks renderer displays all six selections from a published ticket', async () => {
  const grid = new FakeElement('picks-grid');
  const picks = Array.from({ length: 6 }, (_, index) => ({
    ticket_id: 900,
    ticket_date: '2026-12-08',
    fixture_id: 1000 + index,
    home_team: `Home ${index + 1}`,
    away_team: `Away ${index + 1}`,
    league: 'Test League',
    kickoff_utc: '2026-12-08T18:00:00Z',
    final_confidence: 0.65,
    market: 'Home win',
    odds: 1.8,
    rationale: 'Test rationale',
    is_unlocked: true
  }));

  const picksSource = mainScript.slice(
    mainScript.indexOf('  function uniquePublishedSelections(rows){'),
    mainScript.indexOf('  /* =================== END STEP 3/6 ADDITION =================== */')
  );
  assert.ok(picksSource.includes('async function renderPicks()'), 'the real daily-picks renderer must be present');

  const context = vm.createContext({
    document: { getElementById: id => id === 'picks-grid' ? grid : null },
    sb: { rpc: async name => {
      assert.equal(name, 'get_daily_picks');
      return { data: picks, error: null };
    } },
    getEATDateKey: () => '2026-12-08',
    escapeHTML,
    formatDisplayDate: value => value,
    window: { FixtureTime: null },
    PublicInsights,
    console
  });
  vm.runInContext('let picksRequestSequence = 0;', context);
  vm.runInContext(picksSource, context);

  await context.renderPicks();

  const rendered = grid.innerHTML;
  assert.equal((rendered.match(/<article class="card"/g) || []).length, 6);
  for (let index = 1; index <= 6; index += 1) {
    assert.match(rendered, new RegExp(`Home ${index}`));
    assert.match(rendered, new RegExp(`Away ${index}`));
  }
  assert.equal(grid.getAttribute('aria-busy'), 'false');
});


test('customer performance page leads with four headline metrics and tucks diagnostics into disclosures', () => {
  const performanceStart = html.indexOf('<section class="page" id="page-performance"');
  const pricingStart = html.indexOf('<section class="page" id="page-pricing"', performanceStart);
  assert.ok(performanceStart >= 0 && pricingStart > performanceStart, 'performance page boundaries must exist');
  const section = html.slice(performanceStart, pricingStart);

  assert.match(section, /<h2 class="section-title" id="performance-title">Performance<\/h2>/);
  assert.match(section, /class="stats-grid performance-primary-stats"/);
  ['acca-total', 'acca-rate', 'acca-roi', 'acca-net-units'].forEach(id => {
    assert.match(section, new RegExp('id="' + id + '"'));
  });
  assert.match(section, /<details class="performance-disclosure">[\s\S]*?Explore detailed statistics/);
  assert.match(section, /<details class="performance-disclosure methodology-disclosure">[\s\S]*?How performance is calculated/);
  assert.match(section, /id="performance-acca-monthly"/);
  assert.match(section, /id="performance-monthly"/);
  assert.match(section, /id="performance-leagues"/);
  assert.match(section, /id="bars"/);

  const ids = [...section.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size, 'all performance DOM IDs must remain unique for existing renderers');
  assert.match(section, /id="perf-total"/, 'individual selection metrics remain available in the detailed view');
  assert.match(section, /id="acca-average-odds"/, 'secondary accumulator metrics remain available in the detailed view');
});


test('footer exposes published competitions and links open a public competition record', () => {
  assert.match(html, /id="footer-competitions-title">Published competitions/);
  assert.match(html, /id="footer-competition-links"/);
  assert.match(html, /id="page-competitions"/);
  assert.match(html, /id="competition-index"/);
  assert.match(html, /id="competition-detail"/);
  ['competition-total', 'competition-won', 'competition-lost', 'competition-pending'].forEach(id => {
    assert.match(html, new RegExp('id="' + id + '"'));
  });
  ['all', 'win', 'loss', 'pending', 'void'].forEach(outcome => {
    assert.match(html, new RegExp('data-competition-filter="' + outcome + '"'));
  });
});

test('competition history reads only the published safe view and includes unsettled selections', () => {
  const competitionStart = mainScript.indexOf('  /* Public competition history:');
  const performanceStart = mainScript.indexOf('  /* ===================================================================\n     STEP 4 ADDITION: live Performance page', competitionStart);
  assert.ok(competitionStart >= 0 && performanceStart > competitionStart);
  const source = mainScript.slice(competitionStart, performanceStart);
  assert.match(source, /from\('ticket_selections_safe'\)/);
  assert.match(source, /select\('id,ticket_id,fixture_id,ticket_date,home_team,away_team,league,market,outcome,home_score,away_score'\)/);
  assert.match(source, /competitionOutcome/);
  assert.match(source, /pending/);
  assert.doesNotMatch(source, /model_prediction_logs|service_role|prediction_tickets_safe/);
});
