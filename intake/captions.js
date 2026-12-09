import { absent, batchOf, conflict, identify, invalid, programOf, revision, text, windowOf } from './contracts.js';

function readCaption(input) {
  return {
    id: identify(input?.id, '片段编号'),
    rev: revision(input.rev),
    ...windowOf(input),
    text: text(input.text, '转录内容', 1200),
  };
}

export function captionHistory(state, program, id) {
  programOf(program);
  const history = state.captions[program].find(item => item.id === id);
  if (!history) throw absent('caption', '片段不存在');
  return history.versions;
}

export function currentCaption(state, program, id) {
  return captionHistory(state, program, id).at(-1);
}

function newestFirst(left, right) {
  return left.start - right.start || left.end - right.end || left.id.localeCompare(right.id);
}

function citationsFor(state, program, id) {
  return state.cases
    .filter(record => record.program === program)
    .flatMap(record => record.decisions.flatMap(decision => {
      const marker = decision.evidence.find(item => item.id === id);
      return marker ? [{ caseId: record.id, caseRev: decision.caseRev, rev: marker.rev }] : [];
    }));
}

function searchMatch(state, program, entry, needle) {
  const current = entry.versions.at(-1);
  const matched = entry.versions.slice().reverse()
    .find(item => item.text.toLocaleLowerCase().includes(needle));
  if (!matched) return null;
  return {
    ...current,
    matched: { ...matched },
    citations: citationsFor(state, program, current.id),
  };
}

function needleOf(q) {
  if (q === undefined || q === null) return null;
  if (typeof q !== 'string') throw invalid('query', '查找词须为文字');
  const trimmed = q.trim();
  if (!trimmed) return null;
  if (trimmed.length > 200) throw invalid('query', '查找词最多 200 字');
  return trimmed.toLocaleLowerCase();
}

export function listing(state, program, { from = 0, limit = 100, after = null, to, q } = {}) {
  programOf(program);
  const needle = needleOf(q);
  const entries = state.captions[program]
    .map(item => ({ item, current: item.versions.at(-1) }))
    .filter(entry => entry.current.end > from && (to === undefined || entry.current.start < to))
    .sort((left, right) => newestFirst(left.current, right.current));
  const rows = needle === null ? entries.map(entry => ({ ...entry.current }))
    : entries.map(entry => searchMatch(state, program, entry.item, needle)).filter(Boolean);
  const index = after ? rows.findIndex(item => item.id === after) : -1;
  if (after && index < 0) throw absent('cursor', '片段定位点不存在');
  const rest = rows.slice(index + 1);
  const items = rest.slice(0, limit).map(row => ({ ...row }));
  const bounds = state.captions[program].flatMap(entry =>
    [entry.versions[0], entry.versions.at(-1)].map(item => ({ start: item.start, end: item.end })));
  const range = bounds.length ? {
    start: bounds.reduce((low, item) => Math.min(low, item.start), Number.MAX_SAFE_INTEGER),
    end: bounds.reduce((high, item) => Math.max(high, item.end), 0),
  } : null;
  return { items, next: rest.length > items.length ? items.at(-1).id : null, count: rows.length, range };
}

export function acceptCaptions(state, program, input) {
  programOf(program);
  const batch = batchOf(input).map(readCaption);
  const entries = state.captions[program];
  const index = new Map(entries.map(record => [record.id, record]));
  const changed = [];
  const ignored = [];
  for (const next of batch) {
    let entry = index.get(next.id);
    if (!entry) {
      entry = { id: next.id, versions: [] };
      entries.push(entry);
      index.set(next.id, entry);
    }
    const duplicate = entry.versions.find(item => item.rev === next.rev);
    if (duplicate) {
      if (JSON.stringify(duplicate) !== JSON.stringify(next)) {
        throw conflict('caption-version', '同一版转录内容已经收到，不能改写', { id: next.id, rev: next.rev });
      }
      ignored.push({ id: next.id, rev: next.rev, reason: 'duplicate' });
      continue;
    }
    const previous = entry.versions.at(-1);
    if (previous && previous.rev > next.rev) {
      ignored.push({ id: next.id, rev: next.rev, reason: 'older' });
      continue;
    }
    entry.versions.push(next);
    changed.push({ id: next.id, rev: next.rev, previous: previous?.rev ?? null });
  }
  return { changed, ignored };
}

export function readVersions(state, program, id) {
  const rows = captionHistory(state, program, id);
  return rows.slice().reverse();
}
