// Status filter tabs, a search box and a paginated table (stacked cards on phones), for the pull
// requests, the features I built and the issues I filed. State lives in the URL hash under the
// section's id, e.g. #prs?status=all&q=turso&page=2, so views are shareable and the back button works.
import { $, $$, h, external, newTabNote, logoTile } from './util.js';

// Phones stack each row as a card, so a page there is half as long.
const PAGE_SIZE = window.matchMedia('(max-width: 760px)').matches ? 5 : 10;
const STATUS_ORDER = ['MERGED', 'RESOLVED', 'OPEN', 'IN REVIEW', 'AWAITING MAINTAINERS', 'CLOSED'];
const STATUS_CLASS = {
  'MERGED': 'merged',
  'RESOLVED': 'merged',
  'OPEN': 'review',
  'IN REVIEW': 'review',
  'AWAITING MAINTAINERS': 'awaiting',
  'CLOSED': 'closed',
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sentence = (s) => { const t = String(s).toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
/** "owner/repo#123" that may break after "/" and before "#"; `tail` stays with the number. */
const breakable = (ref, tail = null) => {
  const [, repo, number] = /^([^#]*)(#.*)?$/.exec(String(ref || '')) || [];
  const parts = (repo || '').split(/(?<=\/)/).flatMap((part) => [part, document.createElement('wbr')]);
  return [...parts, h('span', { class: 'nowrap' }, number || '', tail)];
};
/** What the search looks through, in lower case. */
const haystack = (c) => [c.project, c.ref, c.what, typeOf(c), c.status, c.date, c.fix?.ref].filter(Boolean).join(' ').toLowerCase();
const typeOf = (c) => (c.feature ? 'FEATURE' : c.kind === 'comment' ? 'INVESTIGATION' : c.kind === 'issue' ? 'BUG' : 'BUG FIX');

/**
 * @param {HTMLElement} root  the section; its id names the table in the URL hash
 * @param {object[]} contributions  data.contributions, or issues in the same shape
 * @param {object} opts
 * @param {(item:object, name:string)=>{logo:string|null, monogram:string}} opts.resolveProject
 * @param {boolean} opts.animate  GSAP available and motion allowed
 * @param {string} [opts.open]  the tab it opens on: 'merged' unless given
 */
export function createPrTable(root, contributions, { resolveProject, animate, open = 'merged' }) {
  const key = root.id;
  const gsap = window.gsap;
  // Newest first; for equal dates, later entries in data.json come first.
  const items = (contributions || [])
    .map((c, i) => ({ ...c, i, hay: haystack(c) }))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.i - a.i);

  const present = new Set(items.map((c) => c.status).filter(Boolean));
  const statuses = [...STATUS_ORDER.filter((s) => present.has(s)), ...[...present].filter((s) => !STATUS_ORDER.includes(s))];
  const tabsDef = [
    { key: 'all', label: 'All' },
    ...statuses.map((s) => ({ key: slug(s), label: sentence(s) })),
  ];
  const validKeys = new Set(tabsDef.map((t) => t.key));
  // All and the other statuses are a tab away.
  const defaultKey = validKeys.has(open) ? open : 'all';

  const tablist = $('.prt-tabs', root);
  const panel = $('.prt-panel', root);
  const tbody = $('.prt tbody', root);
  const countEl = $('.prt-count', root);
  const pager = $('.pager', root);

  let state = { status: defaultKey, page: 1, q: '' };

  // ---- tabs
  const tabs = tabsDef.map((t) => h('button', {
    type: 'button',
    role: 'tab',
    class: 'prt-tab mono',
    id: `${key}-tab-${t.key}`,
    'aria-controls': `${key}-panel`,
    'aria-selected': 'false',
    tabindex: '-1',
    'data-key': t.key,
  }, h('span', { text: t.label }), h('span', { class: 'prt-tab__n' })));
  tablist.append(...tabs);

  // ---- search
  const noun = $('.sec-head__title', root).textContent.toLowerCase();
  const search = h('input', {
    type: 'search', class: 'prt-search__in mono', id: `${key}-search`, placeholder: 'project, word or #number',
    'aria-label': `Search ${noun}`, autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search', maxlength: '80',
  });
  const bar = h('div', { class: 'prt-bar' });
  tablist.before(bar);
  bar.append(tablist, h('label', { class: 'prt-search' }, h('span', { class: 'prt-search__p mono', 'aria-hidden': 'true', text: 'grep' }), search));
  search.addEventListener('input', () => {
    state = { ...state, q: search.value, page: 1 };
    writeHash({ replace: true });
    render(false, null);
  });

  tablist.addEventListener('click', (e) => {
    const tab = e.target.closest('[role="tab"]');
    if (tab) select(tab.dataset.key);
  });
  tablist.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    tab.focus();
    select(tab.dataset.key);
  });

  function select(key) {
    if (key === state.status) return;
    setState({ ...state, status: key, page: 1 }, { push: true });
  }

  // ---- pager
  pager.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-page]');
    if (!btn || btn.disabled) return;
    const page = Number(btn.dataset.page);
    setState({ ...state, page }, { push: true, focus: btn.dataset.role || 'num' });
    // Keep the top of the table in view when paging from the bottom.
    const top = root.querySelector('.prt-tabs').getBoundingClientRect().top;
    if (top < 0) root.querySelector('.prt-tabs').scrollIntoView({ block: 'start', behavior: animate ? 'smooth' : 'auto' });
  });

  // ---- state
  // Every word typed has to be somewhere in the row.
  const found = () => {
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? items.filter((c) => words.every((w) => c.hay.includes(w))) : items;
  };
  const inTab = (list, tab) => (tab === 'all' ? list : list.filter((c) => slug(c.status) === tab));
  const filtered = () => inTab(found(), state.status);
  const pageCount = () => Math.max(1, Math.ceil(filtered().length / PAGE_SIZE));

  function setState(next, { push = false, focus = null, animateRows = true } = {}) {
    const status = validKeys.has(next.status) ? next.status : defaultKey;
    state = { status, page: 1, q: String(next.q || '').slice(0, 80) };
    if (search.value !== state.q) search.value = state.q;
    state.page = Math.min(Math.max(1, Number(next.page) || 1), pageCount());
    if (push) writeHash();
    render(animateRows, focus);
  }

  function readHash() {
    const [id, query] = location.hash.slice(1).split('?');
    if (id !== key) return null;
    const p = new URLSearchParams(query || '');
    return { status: p.get('status') || defaultKey, page: p.get('page') || 1, q: p.get('q') || '' };
  }

  function writeHash({ replace = false } = {}) {
    const p = new URLSearchParams();
    if (state.status !== defaultKey) p.set('status', state.status);
    if (state.q.trim()) p.set('q', state.q.trim());
    if (state.page > 1) p.set('page', String(state.page));
    const hash = `#${key}${p.toString() ? `?${p}` : ''}`;
    if (location.hash !== hash) history[replace ? 'replaceState' : 'pushState'](null, '', hash);
  }

  window.addEventListener('popstate', () => {
    const fromHash = readHash();
    if (fromHash) setState(fromHash);
    else if (!location.hash) setState({ status: defaultKey, page: 1 });
  });

  // ---- render
  function row(c) {
    const proj = resolveProject(c, c.project);
    const type = typeOf(c);
    return h('tr', { class: 'prt-row', role: 'row' },
      h('td', { class: 'prt-proj', role: 'cell' },
        h('span', { class: 'prt-proj__in' },
          logoTile(proj.logo, proj.monogram, 48),
          h('span', { class: 'prt-proj__name', text: c.project }))),
      h('td', { class: 'prt-what', role: 'cell' },
        h('p', { class: 'prt-what__text', text: c.what }),
        // The pull request of mine that fixes an issue I filed.
        c.fix ? h('p', { class: 'prt-fix mono' }, `${c.fix.merged ? 'fixed' : 'fix in review'}: `,
          h('a', { class: 'prt-ref', ...external(c.fix.url) }, breakable(c.fix.ref), newTabNote())) : null),
      h('td', { class: 'prt-link', role: 'cell' },
        h('a', { class: 'prt-ref mono', ...external(c.url) },
          breakable(c.ref, h('span', { 'aria-hidden': 'true', text: ' ↗' })), newTabNote())),
      h('td', { class: 'prt-status', role: 'cell' },
        h('span', { class: `pill pill--${STATUS_CLASS[c.status] || 'awaiting'}`, text: c.status }),
        h('span', { class: `type type--${slug(type)}`, text: type })),
      h('td', { class: 'prt-date mono', role: 'cell' },
        h('time', { datetime: c.date, text: c.date })),
    );
  }

  function render(animateRows, focus) {
    const hits = found();
    tabs.forEach((t) => {
      const n = inTab(hits, t.dataset.key).length;
      $('.prt-tab__n', t).textContent = String(n);
      t.classList.toggle('is-empty', n === 0);
      const on = t.dataset.key === state.status;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', `${key}-tab-${state.status}`);

    const list = filtered();
    const start = (state.page - 1) * PAGE_SIZE;
    const rows = list.slice(start, start + PAGE_SIZE).map(row);
    tbody.replaceChildren(...rows);
    countEl.textContent = list.length
      ? `Showing ${start + 1}–${start + rows.length} of ${list.length}`
      : hits.length && state.status !== 'all'
        ? `Nothing here matches, but ${hits.length === 1 ? '1 entry does' : `${hits.length} entries do`} under All`
        : 'Nothing matches that search';
    panel.classList.toggle('is-empty', !list.length);

    renderPager(focus);

    if (animateRows && animate && gsap && rows.length) {
      gsap.fromTo(rows, { opacity: 0, y: 10 }, {
        opacity: 1, y: 0, duration: 0.35, stagger: 0.04, ease: 'power2.out', clearProps: 'opacity,transform',
      });
    }
  }

  function pageList(total, cur) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const set = new Set([1, total, cur - 1, cur, cur + 1].filter((p) => p >= 1 && p <= total));
    const out = [];
    [...set].sort((a, b) => a - b).forEach((p, i, arr) => {
      if (i && p - arr[i - 1] > 1) out.push('…');
      out.push(p);
    });
    return out;
  }

  function renderPager(focus) {
    const total = pageCount();
    pager.hidden = total <= 1;
    if (total <= 1) { pager.replaceChildren(); return; }
    const cur = state.page;
    const btn = (label, page, role, extra = {}) => h('button', {
      type: 'button', class: `pager__btn mono${role === 'num' ? '' : ' pager__btn--step'}`,
      'data-page': page, 'data-role': role, ...extra,
    }, label);
    pager.replaceChildren(
      btn([h('span', { 'aria-hidden': 'true', text: '←' }), h('span', { class: 'pager__txt', text: ' Prev' })],
        cur - 1, 'prev', { disabled: cur === 1, 'aria-label': 'Previous page' }),
      h('span', { class: 'pager__nums' },
        pageList(total, cur).map((p) => (p === '…'
          ? h('span', { class: 'pager__gap', 'aria-hidden': 'true', text: '…' })
          : btn(String(p), p, 'num', { 'aria-label': `Page ${p}`, 'aria-current': p === cur ? 'page' : null })))),
      btn([h('span', { class: 'pager__txt', text: 'Next ' }), h('span', { 'aria-hidden': 'true', text: '→' })],
        cur + 1, 'next', { disabled: cur === total, 'aria-label': 'Next page' }),
    );
    if (focus) {
      const target = focus === 'num'
        ? pager.querySelector('[aria-current="page"]')
        : pager.querySelector(`[data-role="${focus}"]:not([disabled])`) || pager.querySelector('[aria-current="page"]');
      if (target) target.focus();
    }
  }

  // ---- initial state (from the URL if it targets this section)
  const initial = readHash();
  setState(initial || { status: defaultKey, page: 1 }, { animateRows: false });

  return { rows: () => $$('.prt-row', tbody) };
}
