(function () {
  'use strict';
  var root = document.getElementById('app');
  if (!root) return;
  function start(data) {

  var params = new URLSearchParams(window.location.search);
  var state = {
    view: params.get('view') === 'detail' ? 'detail' : 'board',
    slug: params.get('slug') || '',
    query: '',
    category: 'all',
    chain: 'all',
    watchlistOnly: params.get('watchlist') === '1',
    sort: 'rank',
    direction: 1
  };
  var watchlist = new Set(data.watchlist);

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }
  function money(value) {
    if (!Number.isFinite(value)) return '—';
    var abs = Math.abs(value);
    var sign = value < 0 ? '-' : '';
    if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(0) + 'K';
    return sign + '$' + Math.round(abs).toLocaleString('en-US');
  }
  function percent(value) {
    if (value === null || value === undefined) return '—';
    return (value > 0 ? '+' : '') + (value * 100).toFixed(1) + '%';
  }
  function ratio(value) {
    return Number(value).toFixed(3) + '×';
  }
  function number(value) {
    return Number(value).toLocaleString('en-US');
  }
  function url(view, slug) {
    var next = new URLSearchParams();
    next.set('view', view);
    if (slug) next.set('slug', slug);
    if (state.watchlistOnly) next.set('watchlist', '1');
    return window.location.pathname + '?' + next.toString();
  }
  function showBoard() {
    state.view = 'board';
    state.slug = '';
    window.history.pushState(null, '', url('board'));
    render();
  }
  function openDetail(slug) {
    state.view = 'detail';
    state.slug = slug;
    window.history.pushState(null, '', url('detail', slug));
    render();
    window.scrollTo(0, 0);
  }
  function header() {
    var bar = node('header', 'masthead');
    var identity = node('div', 'identity');
    var sigil = node('span', 'sigil');
    sigil.setAttribute('aria-hidden', 'true');
    sigil.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.1"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4M4.2 4.2l2.8 2.8m10 10 2.8 2.8m0-15.6L17 7m-10 10-2.8 2.8"/></svg>';
    var label = node('div');
    label.appendChild(node('span', 'wordmark', 'TOKEN RADAR'));
    label.appendChild(node('span', 'tagline', 'Pre-token valuation signals'));
    identity.appendChild(sigil);
    identity.appendChild(label);
    bar.appendChild(identity);
    bar.appendChild(node('div', 'asof', 'SNAPSHOT  /  ' + data.as_of));
    return bar;
  }
  function metrics() {
    var top = data.rows.slice().sort(function (a, b) { return a.rank - b.rank; });
    var leadersValue = top.slice(0, data.summary_top_count).reduce(function (sum, row) {
      return sum + row.implied_value_usd;
    }, 0);
    var strip = node('section', 'metrics');
    [
      ['Protocols scanned', number(data.scanned_count)],
      ['Pre-token records', number(data.pretoken_count)],
      ['Watchlist covered', number(data.watchlist_size)],
      ['Top ' + number(data.summary_top_count) + ' implied total', money(leadersValue)]
    ].forEach(function (item) {
      var metric = node('div', 'metric');
      metric.appendChild(node('span', 'metric-label', item[0]));
      metric.appendChild(node('strong', 'metric-value', item[1]));
      strip.appendChild(metric);
    });
    return strip;
  }
  function hero() {
    var section = node('section', 'hero');
    var copy = node('div');
    copy.appendChild(node('div', 'eyebrow', 'A market-derived launch watch'));
    copy.appendChild(node('h1', '', 'Find the protocols before the ticker.'));
    copy.appendChild(node('p', 'hero-copy', 'A ranked radar of protocols with no recorded token. Each estimate starts with live market-cap-to-TVL peers, then adjusts for recent momentum and time tracked. Figures are signals, not forecasts.'));
    section.appendChild(copy);
    var signal = node('aside', 'signal');
    signal.appendChild(node('span', 'signal-label', 'Radar coverage'));
    signal.appendChild(node('strong', 'signal-value', number(data.board_size) + ' / ' + number(data.scanned_count)));
    signal.appendChild(node('span', 'signal-note', 'ranked from the snapshot universe'));
    section.appendChild(signal);
    return section;
  }
  function records() {
    var query = state.query.trim().toLowerCase();
    return data.rows.filter(function (row) {
      if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && row.chains.indexOf(state.chain) < 0) return false;
      if (state.watchlistOnly && !watchlist.has(row.slug)) return false;
      if (!query) return true;
      return [row.name, row.slug, row.category || '', row.chains.join(' ')].join(' ').toLowerCase().indexOf(query) >= 0;
    }).sort(function (a, b) {
      var left;
      var right;
      if (state.sort === 'rank') { left = a.rank; right = b.rank; }
      else if (state.sort === 'tvl') { left = a.tvl_usd; right = b.tvl_usd; }
      else if (state.sort === 'change') {
        left = a.change_7d === null ? -Infinity : a.change_7d;
        right = b.change_7d === null ? -Infinity : b.change_7d;
      } else { left = a.implied_value_usd; right = b.implied_value_usd; }
      return state.direction * (left - right) || a.rank - b.rank;
    });
  }
  function selectField(labelText, values, selected, onChange, className) {
    var field = node('div', 'field' + (className ? ' ' + className : ''));
    var id = 'filter-' + labelText.toLowerCase().replace(/[^a-z]+/g, '-');
    var label = node('label', '', labelText);
    label.htmlFor = id;
    var select = node('select');
    select.id = id;
    values.forEach(function (item) {
      var option = node('option', '', item.label);
      option.value = item.value;
      option.selected = item.value === selected;
      select.appendChild(option);
    });
    select.addEventListener('change', function () { onChange(select.value); render(); });
    field.appendChild(label);
    field.appendChild(select);
    return field;
  }
  function toolbar() {
    var controls = node('section', 'toolbar');
    var searchField = node('div', 'field search-field');
    var searchLabel = node('label', '', 'Search');
    searchLabel.htmlFor = 'board-search';
    var input = node('input');
    input.id = 'board-search';
    input.type = 'search';
    input.placeholder = 'Name, category, chain or slug';
    input.value = state.query;
    input.setAttribute('aria-label', 'Search protocols');
    input.addEventListener('input', function () {
      var start = input.selectionStart;
      state.query = input.value;
      render();
      var refreshed = document.getElementById('board-search');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(start, start);
      }
    });
    searchField.appendChild(searchLabel);
    searchField.appendChild(input);
    controls.appendChild(searchField);
    var categories = Array.from(new Set(data.rows.map(function (row) { return row.category || 'Other'; }))).sort();
    controls.appendChild(selectField('Category',
      [{ label: 'Every category', value: 'all' }].concat(categories.map(function (value) { return { label: value, value: value }; })),
      state.category, function (value) { state.category = value; }));
    var chains = Array.from(new Set(data.rows.reduce(function (all, row) { return all.concat(row.chains); }, []))).sort();
    controls.appendChild(selectField('Chain',
      [{ label: 'Every chain', value: 'all' }].concat(chains.map(function (value) { return { label: value, value: value }; })),
      state.chain, function (value) { state.chain = value; }));
    controls.appendChild(selectField('Sort by', [
      { label: 'Board rank', value: 'rank' },
      { label: 'Implied value', value: 'value' },
      { label: 'TVL', value: 'tvl' },
      { label: '7d change', value: 'change' }
    ], state.sort, function (value) { state.sort = value; state.direction = value === 'rank' ? 1 : -1; }));
    var toggleLabel = node('label', 'toggle');
    var toggle = node('input');
    toggle.type = 'checkbox';
    toggle.checked = state.watchlistOnly;
    toggle.addEventListener('change', function () {
      state.watchlistOnly = toggle.checked;
      window.history.replaceState(null, '', url('board'));
      render();
    });
    toggleLabel.appendChild(toggle);
    toggleLabel.appendChild(node('span', '', 'Watchlist only'));
    controls.appendChild(toggleLabel);
    return controls;
  }
  function sortableHeader(title, sortKey) {
    var th = node('th');
    var button = node('button', '', title + (state.sort === sortKey ? (state.direction > 0 ? ' ↑' : ' ↓') : ''));
    button.type = 'button';
    button.addEventListener('click', function () {
      if (state.sort === sortKey) state.direction *= -1;
      else {
        state.sort = sortKey;
        state.direction = sortKey === 'rank' ? 1 : -1;
      }
      render();
    });
    th.appendChild(button);
    return th;
  }
  function tableView() {
    var list = records();
    var section = node('section');
    var summary = node('div', 'resultline');
    summary.appendChild(node('span', '', 'Showing ' + number(list.length) + ' of ' + number(data.board_size) + ' ranked records'));
    summary.appendChild(node('span', '', 'Select a row to inspect the model and field plan'));
    section.appendChild(summary);
    var shell = node('div', 'table-shell');
    var scroll = node('div', 'table-scroll');
    var table = node('table');
    var head = node('thead');
    var heading = node('tr');
    [sortableHeader('Rank', 'rank'), node('th', '', 'Protocol'), node('th', '', 'Category'), node('th', '', 'Chains'),
      sortableHeader('TVL', 'tvl'), sortableHeader('7d change', 'change'), sortableHeader('Implied value', 'value'), node('th', '', 'Radar score')
    ].forEach(function (cell) { heading.appendChild(cell); });
    head.appendChild(heading);
    table.appendChild(head);
    var body = node('tbody');
    list.forEach(function (row) {
      var tr = node('tr');
      tr.tabIndex = 0;
      tr.setAttribute('aria-label', row.name + ', rank ' + row.rank);
      tr.addEventListener('click', function () { openDetail(row.slug); });
      tr.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openDetail(row.slug); }
      });
      tr.appendChild(node('td', 'rank', String(row.rank).padStart(String(data.board_size).length, '0')));
      var name = node('td', 'name-cell');
      name.appendChild(node('span', 'protocol-name', row.name));
      name.appendChild(node('span', 'slug', row.slug));
      tr.appendChild(name);
      var categoryCell = node('td');
      categoryCell.appendChild(node('span', 'pill', row.category || 'Other'));
      tr.appendChild(categoryCell);
      tr.appendChild(node('td', 'chain-cell', row.chains.join(', ') || '—'));
      tr.appendChild(node('td', 'num', money(row.tvl_usd)));
      tr.appendChild(node('td', 'num ' + (row.change_7d === null ? '' : row.change_7d >= 0 ? 'positive' : 'negative'), percent(row.change_7d)));
      tr.appendChild(node('td', 'num positive', money(row.implied_value_usd)));
      var scoreCell = node('td', 'score-cell');
      var score = node('div', 'score');
      var track = node('span', 'score-track');
      var fill = node('span', 'score-fill');
      fill.style.width = Math.max(2, row.radar_score) + '%';
      track.appendChild(fill);
      score.appendChild(track);
      score.appendChild(node('span', 'score-text', String(row.radar_score)));
      scoreCell.appendChild(score);
      tr.appendChild(scoreCell);
      body.appendChild(tr);
    });
    if (!list.length) {
      var empty = node('tr');
      var cell = node('td', 'empty', 'No protocols match these filters.');
      cell.colSpan = 8;
      empty.appendChild(cell);
      body.appendChild(empty);
    }
    table.appendChild(body);
    scroll.appendChild(table);
    shell.appendChild(scroll);
    section.appendChild(shell);
    section.appendChild(method());
    return section;
  }
  function method() {
    var section = node('section', 'method');
    var description = node('div');
    description.appendChild(node('h2', '', 'Reading the radar'));
    description.appendChild(node('p', '', 'Radar score (0–100) is a log-scaled relative signal, not a probability. Value starts from live market-cap / TVL peers, then adjusts for momentum, age, category evidence, tracked-chain breadth and token-value accrual; it is a proxy, not a price target.'));
    section.appendChild(description);
    section.appendChild(node('div', 'formula', 'TVL × peer ratio × momentum × age × peer evidence × chain breadth × accrual; bounded to ' + ratio(data.model.tvl_ratio_floor) + '–' + ratio(data.model.tvl_ratio_ceiling) + ' of TVL.'));
    return section;
  }
  function stat(label, value) {
    var item = node('div');
    item.appendChild(node('span', 'stat-label', label));
    item.appendChild(node('strong', 'stat-value', value));
    return item;
  }
  function breakdownRow(label, value) {
    var row = node('div', 'break-row');
    row.appendChild(node('span', 'break-label', label));
    row.appendChild(node('strong', 'break-value', value));
    return row;
  }
  function detailView() {
    var row = data.rows.find(function (item) { return item.slug === state.slug; });
    if (!row) {
      var absent = node('section', 'not-found');
      absent.appendChild(node('h2', '', 'Protocol not found in this radar'));
      var back = node('button', 'back', '← Back to board');
      back.addEventListener('click', showBoard);
      absent.appendChild(back);
      return absent;
    }
    var page = node('section');
    var back = node('a', 'back', '← All protocols');
    back.href = url('board');
    back.addEventListener('click', function (event) { event.preventDefault(); showBoard(); });
    page.appendChild(back);
    var title = node('header', 'detail-top');
    var titleBlock = node('div');
    titleBlock.appendChild(node('div', 'eyebrow', row.category || 'Other'));
    titleBlock.appendChild(node('h1', 'detail-title', row.name));
    titleBlock.appendChild(node('p', 'detail-sub', row.chains.join(', ') || 'Chains not recorded'));
    titleBlock.appendChild(node('p', 'thesis', row.thesis));
    title.appendChild(titleBlock);
    title.appendChild(node('span', 'detail-rank', 'RANK ' + row.rank + ' / ' + data.board_size));
    page.appendChild(title);
    var grid = node('div', 'detail-grid');
    var statsCard = node('section', 'card');
    statsCard.appendChild(node('h2', '', 'Snapshot signals'));
    var stats = node('div', 'stats');
    [
      ['Total value locked', money(row.tvl_usd)],
      ['Seven-day change', percent(row.change_7d)],
      ['Listed age', row.model.age_days === null ? 'Not recorded' : number(row.model.age_days) + ' days'],
      ['Tracked chain count', number(row.model.chain_count)],
      ['Radar score', number(row.radar_score) + ' / 100'],
      ['Implied value', money(row.implied_value_usd)],
      ['Watchlist status', watchlist.has(row.slug) ? 'On watchlist' : 'Early radar']
    ].forEach(function (item) { stats.appendChild(stat(item[0], item[1])); });
    statsCard.appendChild(stats);
    grid.appendChild(statsCard);
    var valueCard = node('section', 'card');
    valueCard.appendChild(node('h2', '', 'Value model breakdown'));
    var rows = node('div', 'breakdown');
    [
      ['Comparable basis', row.model.peer_basis + ' median'],
      ['Comparable protocols', number(row.model.peer_count)],
      ['Same-category peers', number(row.model.category_peer_count)],
      ['Peer market-cap / TVL', ratio(row.model.peer_tvl_value_ratio)],
      ['TVL baseline', money(row.model.tvl_baseline_usd)],
      ['Momentum factor', ratio(row.model.momentum_factor)],
      ['Seasoning factor', ratio(row.model.seasoning_factor)],
      ['Peer-evidence factor', ratio(row.model.peer_evidence_factor)],
      ['Tracked chains', number(row.model.chain_count)],
      ['Chain-diversification factor', ratio(row.model.chain_diversification_factor)],
      ['Token-accrual factor', ratio(row.model.token_accrual_factor)],
      ['Before sanity bound', money(row.model.unclamped_value_usd)],
      ['Bound applied', row.model.clamp_applied ? 'Yes' : 'No'],
      ['Rank tie-break adjustment', money(row.model.rank_tiebreak_usd)],
      ['Model estimate', money(row.implied_value_usd)]
    ].forEach(function (item) { rows.appendChild(breakdownRow(item[0], item[1])); });
    valueCard.appendChild(rows);
    valueCard.appendChild(node('p', 'model-note', 'A live market-cap-to-TVL median stands in for FDV because the snapshot has no fully diluted valuations. Momentum is capped at ±' + (data.model.momentum_cap * 100).toFixed(0) + '%; age, peer evidence, chain breadth and category-level token accrual are disclosed above.'));
    grid.appendChild(valueCard);
    var plan = node('section', 'card plan');
    plan.appendChild(node('h2', '', 'Field plan  /  actions, indicative costs and time'));
    plan.appendChild(node('p', 'model-note', row.name + ' · ' + (row.category || 'Other') + ' · ' + (row.chains.join(', ') || 'chain not recorded')));
    var list = node('ol');
    row.farm_steps.forEach(function (step) {
      var item = node('li');
      item.appendChild(node('span', 'plan-text', step));
      list.appendChild(item);
    });
    plan.appendChild(list);
    grid.appendChild(plan);
    page.appendChild(grid);
    return page;
  }
  function render() {
    root.textContent = '';
    root.appendChild(header());
    if (state.view === 'board') {
      root.appendChild(hero());
      root.appendChild(metrics());
      root.appendChild(toolbar());
      root.appendChild(tableView());
    } else {
      root.appendChild(detailView());
    }
    root.setAttribute('aria-busy', 'false');
  }
  window.addEventListener('popstate', function () {
    var current = new URLSearchParams(window.location.search);
    state.view = current.get('view') === 'detail' ? 'detail' : 'board';
    state.slug = current.get('slug') || '';
    state.watchlistOnly = current.get('watchlist') === '1';
    render();
  });
  render();
  }
  if (window.RADAR) start(window.RADAR);
  else if (window.RADAR_READY) {
    window.RADAR_READY.then(start).catch(function (error) {
      root.textContent = 'Radar data could not be decoded: ' + String(error);
      root.setAttribute('aria-busy', 'false');
    });
  } else {
    root.textContent = 'Radar data is missing.';
    root.setAttribute('aria-busy', 'false');
  }
})();
