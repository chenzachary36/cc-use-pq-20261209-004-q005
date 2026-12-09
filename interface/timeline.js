import { actions, button, el, label, marked, note, timecode, version } from './controls.js';

const PAGE = {
  limit: 12,
};

function storeKey(id) {
  return 'review:timeline:' + id;
}

function restore(id) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storeKey(id)));
    if (!saved || typeof saved !== 'object') return null;
    const from = Number.isSafeInteger(saved.from) && saved.from >= 0 ? saved.from : null;
    const to = Number.isSafeInteger(saved.to) && saved.to > 0 ? saved.to : null;
    const q = typeof saved.q === 'string' ? saved.q : '';
    return { from, to, q };
  } catch {
    return null;
  }
}

function persist(id, state) {
  try {
    sessionStorage.setItem(storeKey(id), JSON.stringify(state));
  } catch {
    // 无法使用会话存储时仍可继续当前办理。
  }
}

function changeLabel(matched, current) {
  const changes = [];
  if (matched.start !== current.start || matched.end !== current.end) changes.push('时段发生变化');
  if (matched.text !== current.text) changes.push('转录正文发生变化');
  return changes.length ? changes.join(' · ') : '时段与正文一致';
}

function currentPart(caption) {
  return { id: caption.id, rev: caption.rev, start: caption.start, end: caption.end, text: caption.text };
}

function matchedNote(caption, role = 'status') {
  if (!caption.matched || caption.matched.rev === caption.rev) return null;
  return note('命中 ' + version(caption.matched.rev) + ' · 当前时间线为 ' + version(caption.rev) + ' · ' +
    changeLabel(caption.matched, caption), role);
}

function citationButtons(context, state, caption, target) {
  if (!caption.citations?.length) return null;
  const picked = async citation => {
    target.replaceChildren(note('正在读取正式处置所引的版本 ' + version(citation.rev) + '…'));
    try {
      const { showContext } = await import('./compare-view.js');
      if (!context.active() || !target.isConnected) return;
      await showContext(context, state.program, { id: caption.id, rev: citation.rev }, target);
      if (!context.active() || !target.isConnected) return;
      target.prepend(note('正式处置 ' + citation.caseId + ' ' + version(citation.caseRev) +
        ' 引用 ' + version(citation.rev) + '；上方为当时引用的旧证据'));
    } catch (error) {
      if (context.active()) target.replaceChildren(note(error.message, 'alert'));
    }
  };
  return el('div', { class: 'citations' },
    el('span', {}, '正式处置引用：'),
    caption.citations.map(citation =>
      button(citation.caseId + ' ' + version(citation.caseRev) + ' · 引用 ' + version(citation.rev),
        () => picked(citation)));
}

async function inspectMatched(context, state, caption, target) {
  target.replaceChildren(note('正在定位命中的版本 ' + version(caption.matched.rev) + '…'));
  try {
    const { showContext } = await import('./compare-view.js');
    if (!context.active() || !target.isConnected) return;
    await showContext(context, state.program, caption.matched, target);
    if (!context.active() || !target.isConnected) return;
    target.prepend(note('此处锚定搜索命中的 ' + version(caption.matched.rev) +
      '，相邻片段来自当前时间线'));
    if (caption.matched.rev === caption.rev) return;
    const current = currentPart(caption);
    const adopt = button('采用新版 ' + version(current.rev), () => {
      state.adopt(caption.id, current.rev);
      adopt.disabled = true;
      target.prepend(note('已改选当前 ' + version(current.rev) + '，保存证据后生效'));
    });
    if (state.locked) adopt.disabled = true;
    target.append(el('section', { class: 'paper' }, el('h3', {}, '当前时间线文字'),
      marked(current), note('与命中版相比：' + changeLabel(caption.matched, current)), actions(adopt)));
  } catch (error) {
    if (context.active()) target.replaceChildren(note(error.message, 'alert'));
  }
}

function rowFor(caption, chosen, context, state) {
  const check = el('input', { type: 'checkbox', 'aria-label': '选择 ' + caption.id });
  check.checked = chosen.get(caption.id)?.rev === caption.rev;
  check.disabled = state.locked;
  check.addEventListener('change', () => {
    if (check.checked) chosen.set(caption.id, { id: caption.id, rev: caption.rev });
    else chosen.delete(caption.id);
    state.onChange();
  });
  const history = el('div', { class: 'caption-history' });
  const toggle = button('版本 ' + caption.id, async () => {
    if (history.childElementCount) {
      history.replaceChildren();
      return;
    }
    toggle.disabled = true;
    try {
      const records = await context.request('/api/programs/' + state.program + '/captions/' + caption.id);
      if (!context.active() || !history.isConnected) return;
      history.replaceChildren(el('h3', {}, '已接收版本'), records.map(marked));
      if (records.length > 1) {
        const { attachComparison } = await import('./compare-view.js');
        if (context.active() && history.isConnected) await attachComparison(context, state.program, caption.id, records, history);
      }
    } catch (error) {
      if (context.active()) history.replaceChildren(note(error.message, 'alert'));
    } finally {
      toggle.disabled = false;
    }
  });
  const pinned = el('div', {});
  const showPinned = button('命中上下文 ' + caption.id, async () => {
    if (pinned.childElementCount) {
      pinned.replaceChildren();
      return;
    }
    showPinned.disabled = true;
    try {
      if (context.active()) await inspectMatched(context, state, caption, pinned);
    } finally {
      showPinned.disabled = false;
    }
  });
  const showPinnedOnly = caption.matched && caption.matched.rev !== caption.rev;
  const neighbors = el('div', {});
  const showNeighbors = button('上下文 ' + caption.id, async () => {
    if (neighbors.childElementCount) {
      neighbors.replaceChildren();
      return;
    }
    showNeighbors.disabled = true;
    try {
      const { showContext } = await import('./compare-view.js');
      if (context.active()) await showContext(context, state.program, caption, neighbors);
    } catch (error) {
      if (context.active()) neighbors.replaceChildren(note(error.message, 'alert'));
    } finally {
      showNeighbors.disabled = false;
    }
  });
  const cited = el('div', {});
  const labelText = caption.id + ' · ' + version(caption.rev) + ' · ' + timecode(caption.start) + '–' + timecode(caption.end) +
    (caption.matched && caption.matched.rev !== caption.rev ? ' · 命中 ' + version(caption.matched.rev) : '');
  return el('li', { class: 'caption-row' },
    el('article', { class: 'caption' }, el('div', { class: 'caption-label' }, labelText), el('p', {}, caption.text)),
    matchedNote(caption, 'status'),
    actions(label('纳入证据', check), toggle, showNeighbors,
      showPinnedOnly ? showPinned : null, citationButtons(context, state, caption, cited) ?? null),
    history, neighbors, cited, pinned);
}

export async function buildTimeline(context, record, update, canEdit) {
  const chosen = new Map(record.evidence.map(item => [item.id, { id: item.id, rev: item.rev }]));
  const restored = restore(record.id);
  const root = el('section', { class: 'timeline', 'aria-label': '转录时间线' });
  const list = el('ol', { class: 'captions' });
  const status = el('div', { role: 'status' });
  const more = button('显示后续片段', nextPage);
  const jump = el('input', { type: 'number', min: 0, max: 86400, step: '0.001',
    value: restored?.from === null || restored?.from === undefined ? '' : restored.from / 1000 });
  const finish = el('input', { type: 'number', min: 0, max: 86400, step: '0.001',
    value: restored?.to === null || restored?.to === undefined ? '' : restored.to / 1000 });
  const words = el('input', { type: 'search', maxlength: 200, value: restored?.q ?? '' });
  const scope = button('定位范围', () => search());
  const find = button('查找片段', () => search());
  const selected = el('div', { class: 'chosen' });
  const pinnedBox = el('div', {});
  let next = null;
  let epoch = 0;
  const view = {
    from: restored?.from ?? null,
    to: restored?.to ?? null,
    q: restored?.q ?? '',
  };

  function showSelected() {
    selected.replaceChildren(el('span', {}, '选中 ' + chosen.size + ' 项'), ...[...chosen.values()].map(item =>
      el('span', { class: 'chip' },
        button('移除 ' + item.id + ' ' + version(item.rev), () => {
          chosen.delete(item.id);
          for (const checkbox of list.querySelectorAll('[type=checkbox]')) {
            if (checkbox.getAttribute('aria-label') === '选择 ' + item.id) checkbox.checked = false;
          }
          changed();
        }),
        button('定位 ' + item.id + ' ' + version(item.rev), async () => {
          pinnedBox.replaceChildren(note('正在定位 ' + item.id + ' ' + version(item.rev) + '…'));
          try {
            const { showContext } = await import('./compare-view.js');
            if (!context.active() || !pinnedBox.isConnected) return;
            await showContext(context, record.program, item, pinnedBox);
            if (context.active() && pinnedBox.isConnected) {
              pinnedBox.prepend(note('当前正式证据锚定 ' + version(item.rev) + '，相邻片段来自当前时间线'));
            }
          } catch (error) {
            if (context.active()) pinnedBox.replaceChildren(note(error.message, 'alert'));
          }
        })));
    if (!canEdit) {
      for (const control of selected.querySelectorAll('button')) {
        if (control.textContent.startsWith('移除 ')) control.disabled = true;
      }
    }
  }

  function changed() {
    showSelected();
    update([...chosen.values()]);
  }

  function scopeOfInputs() {
    const start = jump.value.trim();
    const stop = finish.value.trim();
    const from = start === '' ? null : Math.round(Number(start) * 1000);
    const to = stop === '' ? null : Math.round(Number(stop) * 1000);
    return { from, to, q: words.value.trim() };
  }

  function search() {
    const asked = scopeOfInputs();
    if (asked.from !== null && (!Number.isFinite(asked.from) || asked.from < 0)) {
      status.replaceChildren(note('起点须为有效秒数', 'alert'));
      return;
    }
    if (asked.to !== null && (!Number.isFinite(asked.to) || asked.to <= (asked.from ?? 0))) {
      status.replaceChildren(note('终点须晚于起点', 'alert'));
      return;
    }
    fill(null, asked);
  }

  async function fill(after, asked = view) {
    const own = ++epoch;
    more.disabled = true;
    scope.disabled = true;
    find.disabled = true;
    try {
      const query = new URLSearchParams({ limit: String(PAGE.limit) });
      if (asked.from !== null) query.set('from', String(asked.from));
      if (asked.to !== null) query.set('to', String(asked.to));
      if (asked.q) query.set('q', asked.q);
      if (after) query.set('after', after);
      if (!after) {
        list.replaceChildren();
        status.textContent = '正在查找…';
      }
      const result = await context.request('/api/programs/' + record.program + '/captions?' + query);
      if (!context.active() || own !== epoch) return;
      const items = result.items.map(item => rowFor(item, chosen, context,
        { program: record.program, onChange: changed, locked: !canEdit,
          adopt: (id, rev) => {
            chosen.set(id, { id, rev });
            for (const checkbox of list.querySelectorAll('[type=checkbox]')) {
              if (checkbox.getAttribute('aria-label') === '选择 ' + id) {
                checkbox.checked = true;
                checkbox.disabled = false;
              }
            }
            changed();
          } }));
      if (after) list.append(...items);
      else list.replaceChildren(...items);
      if (!after) {
        view.from = asked.from ?? result.range?.start ?? null;
        view.to = asked.to ?? result.range?.end ?? null;
        view.q = asked.q;
        jump.value = view.from === null ? '' : String(view.from / 1000);
        finish.value = view.to === null ? '' : String(view.to / 1000);
        words.value = asked.q;
      }
      const span = view.from === null || view.to === null
        ? '整个节目' : '范围 ' + timecode(view.from) + '–' + timecode(view.to);
      if (asked.q && result.items.some(item => item.matched && item.matched.rev !== item.rev)) {
        status.textContent = span + ' · 命中 “' + asked.q + '” ' + result.count + ' 条 · 已更新片段标注命中版本';
      } else {
        status.textContent = span + (asked.q ? ' · 命中 “' + asked.q + '” ' : ' · ') + result.count + ' 条片段';
      }
      next = result.next;
      more.hidden = !next;
      persist(record.id, { from: view.from, to: view.to, q: view.q });
    } catch (error) {
      if (context.active() && own === epoch) {
        status.replaceChildren(note(error.message, 'alert'));
        if (!after) {
          list.replaceChildren();
          next = null;
          more.hidden = true;
        }
      }
    } finally {
      if (own === epoch) {
        more.disabled = false;
        scope.disabled = false;
        find.disabled = false;
      }
    }
  }

  function nextPage() {
    if (next) return fill(next, view);
  }

  showSelected();
  root.append(el('h2', {}, '转录时间线'),
    actions(label('起点（秒）', jump), label('终点（秒）', finish), scope),
    actions(label('查找文字', words), find),
    status, selected, pinnedBox, list, more);
  await fill(null, view);
  return root;
}
