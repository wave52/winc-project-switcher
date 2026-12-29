'use strict';
const { t } = require('./i18n.cjs');
const { id, key, groupId, label, display, icon } = require('./projects.cjs');
const text = (value, muted = false) => ({ type: 'text', text: value, muted });
// Winc uses text for accessibility and tooltip as the native hover title.
const button = (id, icon, tooltip, extra = {}) => ({
  type: 'button',
  id,
  icon,
  compact: true,
  subtle: true,
  text: tooltip,
  tooltip,
  ...extra,
});
const input = (id, placeholder, value = '') => ({ type: 'input', id, placeholder, value });
const row = (children, gap = 6) => ({ type: 'box', direction: 'row', gap, children });
const col = (children, gap = 3) => ({ type: 'box', direction: 'column', gap, children });
const labelFont = process.platform === 'win32' ? 'Consolas' : 'Menlo';
const matches = (p, q) =>
  [p.name, p.group, display(p)].join(' ').toLowerCase().includes(q.trim().toLowerCase());
// Winc reveals a whole box at once. Keep the label on the parent backdrop
// and span the full row with a hover box, including the label's edit target.
function managementRow(v, p, title, tip, pic, active, index, count, atTop) {
  const k = p.k,
    confirming = v.removing === k;
  const action = (name, caption, disabled = false) =>
    button(name + k, name + '.svg', t(caption) + ' · ' + title, { disabled });
  const controls = confirming
    ? [
        button('confirm' + k, 'winc:check', t('confirm'), { primary: true, subtle: false }),
        action('cancel', 'cancel'),
      ]
    : [
        action('up', 'up', index === 0),
        action('down', 'down', index === count - 1),
        action('first', 'first', atTop),
        action('trash', 'trash'),
      ];
  const width = Math.floor(v.width || 200);
  const showIcon = pic && width >= 205;
  const gap = width < 200 ? 0 : 2;
  const labelWidth = Math.max(1, width - 1 - controls.length * (28 + gap));
  const inset = showIcon ? 18 + gap : 0;
  const room = labelWidth - inset;
  const caption = confirming ? t('removeQuestion', { name: title }) : title;
  const edit = 'edit' + k;
  const tooltip = tip + '\n' + t('edit');
  // Preserve a distinctive suffix when many projects have the same prefix.
  const chars = Array.from(caption);
  const weight = (c) => (c.codePointAt(0) > 255 ? 2 : 1);
  const max = Math.max(1, Math.floor((room - 3) / 7.5));
  let short = caption;
  if (chars.reduce((a, c) => a + weight(c), 0) > max) {
    let left = '',
      right = '',
      budget = max - 2;
    while (chars.length && budget > 0) {
      const head = left.length <= right.length;
      const ch = head ? chars.shift() : chars.pop();
      if (weight(ch) > budget) break;
      if (head) left += ch;
      else right = ch + right;
      budget -= weight(ch);
    }
    short = left + '…' + right;
  }
  const escaped = short
    .replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
    .replace(/[\x00-\x1f]/g, ' ');
  const fill = confirming ? '#ed6969' : active ? '#549bff' : 'currentColor';
  const image = showIcon
    ? `<image x="0" y="5" width="18" height="18" href="data:image/png;base64,${pic.data}"/>`
    : '';
  const backdrop = {
    type: 'svg',
    width,
    height: 28,
    alt: caption,
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="28">${image}<text x="${
      inset + 2
    }" y="18.5" font-family="${labelFont}" font-size="12" fill="${fill}">${escaped}</text></svg>`,
  };
  // Backdrops can't receive clicks. A transparent SVG keeps the native
  // hotspot and tooltip without drawing a second copy of the label.
  const target = {
    type: 'svg',
    width: labelWidth,
    height: 28,
    alt: caption,
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${labelWidth}" height="28"/>`,
    hotspots: [{ id: edit, x: 0, y: 0, w: labelWidth, h: 28, tooltip }],
  };
  const actions = { ...row([target, ...controls], gap), reveal: 'hover' };
  return { ...col([actions], 0), id: 'line' + k, backdrop };
}
function view(v, { items, list, current, state }) {
  const nodes = [],
    quick = v.page === 'quick',
    edit = v.mode === 'manage';
  const selected = items.find((p) => p.k === v.edit);
  const ids = new Set(items.map((p) => p.k));
  const back = button('home', 'back.svg', t('back'));
  const manage = button('manage', 'winc:settings', t('manage'));
  const plus = button('add', 'winc:add', t('add'));
  const result = (children) => {
    v.actions = new Set();
    function scan(n) {
      if (n.id && !n.disabled) v.actions.add(n.id);
      for (const h of n.hotspots || []) v.actions.add(h.id);
      for (const child of n.children || []) scan(child);
    }
    children.forEach(scan);
    return children;
  };
  if (v.mode === 'add') {
    const toolbar = [back];
    if (key(current) && !ids.has(id(current)))
      toolbar.push(button('here', 'here.svg', t('here') + ' · ' + display(current)));
    if (process.platform === 'darwin' || process.platform === 'win32')
      toolbar.push(button('browse', 'winc:folder', t('browse')));
    toolbar.push(button('savepath', 'winc:check', t('savepath')));
    nodes.push(row(toolbar), input('path' + v.seq, t('path'), v.path));
    const recent = new Map(list.filter((p) => key(p) && !ids.has(id(p))).map((p) => [id(p), p]));
    if (recent.size)
      nodes.push(
        text(t('recent'), true),
        col(
          Array.from(recent, ([k, p]) => {
            const name = (p.remote ? p.remote.host + ' · ' : '') + label(p);
            return row([
              button('pick' + k, 'winc:add', t('pick', { name }) + '\n' + display(p)),
              text(name),
            ]);
          })
        )
      );
    return result(nodes);
  }
  if (v.mode === 'edit' && selected) {
    const groups = [...new Set(items.map((p) => p.group).filter(Boolean))];
    nodes.push(
      row(
        [
          button('manage', 'back.svg', t('back')),
          button('save', 'winc:save', t('save')),
          button('new', 'window.svg', t('new')),
          button('icon', 'picture.svg', t('icon')),
          button('reset', 'winc:refresh', t('reset')),
          ...(v.confirm ? [] : [button('ask', 'trash.svg', t('trash'))]),
        ],
        3
      )
    );
    if (v.confirm)
      nodes.push(
        text(t('removeInfo'), true),
        row([
          button('remove', 'winc:check', t('confirm'), { primary: true, subtle: false }),
          button('cancel', 'cancel.svg', t('cancel')),
        ])
      );
    nodes.push(
      text(display(selected), true),
      text(t('displayName'), true),
      input('name' + v.seq, t('defaultName'), v.name),
      text(t('group'), true),
      input('group' + v.seq, t('groupHint'), v.group)
    );
    if (groups.length)
      nodes.push(
        col(
          groups.map((name) =>
            row([button('use' + groupId(name), 'winc:tag', t('use', { name })), text(name)])
          )
        )
      );
    return result(nodes);
  }
  if (edit) nodes.push(row([button('home', 'winc:check', t('done')), plus]));
  else if (!quick) nodes.push(row([plus, manage]));
  if (edit || !quick) nodes.push(input('search' + v.seq, t('search'), v.q));
  const groups = new Map();
  for (const p of items.filter((p) => matches(p, v.q))) {
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group).push(p);
  }
  const grid = quick && !edit;
  if (grid)
    nodes.push(
      row([
        plus,
        manage,
        ...(items.some((p) => p.k === id(current))
          ? [text(items.find((p) => p.k === id(current)).name, true)]
          : []),
      ])
    );
  if (!groups.size) nodes.push(text(t(v.q ? 'none' : 'empty'), true));
  for (const [name, rows] of groups) {
    const g = groupId(name),
      closed = !!state.collapsed[g] && !v.q && !edit;
    if (name || groups.size > 1)
      nodes.push({
        ...row([
          text((closed ? '▸  ' : '▾  ') + (name || t('ungrouped')) + '   ' + rows.length, true),
        ]),
        id: 'fold' + g,
        click: !edit && !v.q,
      });
    if (closed && (name || groups.size > 1)) continue;
    const first = items.find((p) => p.group === name);
    const children = rows.map((p, index) => {
      const active = key(p) === key(current),
        title = (p.remote ? p.remote.host + ' · ' : '') + p.name;
      const tip = (active ? t('current') + ' · ' : '') + title + '\n' + display(p);
      const action = (edit ? 'edit' : 'open') + p.k,
        size = grid ? 28 : 20;
      const data = icon(p);
      const pic = data && {
        type: 'image',
        mime: 'image/png',
        data: data.toString('base64'),
        width: size,
        height: size,
        alt: title,
        hotspots: grid ? [{ id: action, x: 0, y: 0, w: size, h: size, tooltip: tip }] : [],
      };
      if (edit)
        return managementRow(v, p, title, tip, pic, active, index, rows.length, p === first);
      if (grid)
        return (
          pic ||
          button(
            action,
            p.remote ? 'winc:server' : 'winc:folder',
            t('open', { name: title }) + '\n' + tip,
            { primary: active, subtle: !active }
          )
        );
      return {
        ...row([...(pic ? [pic] : []), text(title)], 7),
        id: action,
        click: true,
        selected: active,
      };
    });
    nodes.push(grid ? row(children, 7) : col(children, 1));
  }
  return result(nodes);
}
module.exports = { view, matches };
