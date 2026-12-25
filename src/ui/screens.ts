import { type Settlement } from '../economy/settle';
import { MAX_LEVEL, TOOLS, TOOL_IDS, type ToolId, nextPrice, refineText } from '../economy/tools';
import { ALL_ITEMS, CHAPTERS, CLUES, LEVELS, type LevelDef, PAGES, chapterOf, levelById } from '../levels';
import { GRADES, isEndless, offerId, offers, rankTitle } from '../levels/endless';
import { endlessOpen, rerollPrice } from '../save/apply';
import { clueCount, pageCount, unreadCount, visibleMails } from '../levels/story';
import type { Quality, SaveData, Settings } from '../save/schema';
import { button, h, icon, money, stars } from './dom';

export type Tab = 'jobs' | 'mail' | 'shop' | 'files';

export interface UiHost {
  save(): SaveData;
  play(level: string, sandbox: boolean): void;
  buy(id: ToolId): boolean;
  reroll(): void;
  readMail(id: string): void;
  setSettings(p: Partial<Settings>): void;
  exportSave(): void;
  importSave(text: string): Promise<string | null>;
  resetSave(): Promise<void>;
  menu(): void;
  terminal(tab?: Tab): void;
  click(): void;
}

export const unlocked = (s: SaveData, i: number): boolean => i === 0 || (s.levels[LEVELS[i - 1].id]?.stars ?? 0) > 0;
export const totalStars = (s: SaveData): number => LEVELS.reduce((n, l) => n + (s.levels[l.id]?.stars ?? 0), 0);

/** 每关一张示意立面图，由同一份建筑数据绘出 */
const thumbCache = new Map<string, string>();
export function thumb(L: LevelDef): HTMLElement {
  let url = thumbCache.get(L.id);
  if (!url) {
    const { bp } = L.build();
    const W = 320, H = 200, c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = '#1f4663'; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,.09)'; g.lineWidth = 1;
    for (let x = 0; x < W; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let y = 0; y < H; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    let top = 0, left = 0, right = 0;
    for (const m of bp.members) { top = Math.max(top, m.pos.y + m.half.y); left = Math.min(left, m.pos.x - 1); right = Math.max(right, m.pos.x + 1); }
    const k = Math.min((H - 44) / top, (W - 24) / (right - left)), ox = W / 2 - ((left + right) / 2) * k, oy = H - 20;
    const ms = [...bp.members].sort((a, b) => a.pos.z - b.pos.z);
    for (const m of ms) {
      const main = m.group === 'main';
      const load = m.kind === 'column' || m.kind === 'wall' || m.kind === 'leg' || m.kind === 'ring';
      g.save();
      g.translate(ox + m.pos.x * k, oy - m.pos.y * k);
      const q = m.q ?? { x: 0, y: 0, z: 0, w: 1 };
      const ux = 2 * (q.x * q.y - q.w * q.z), uy = 1 - 2 * (q.x * q.x + q.z * q.z);
      g.rotate(Math.atan2(-ux, uy) * -1);
      const w = Math.max(1.5, 2 * k * (Math.abs(1 - 2 * (q.y * q.y + q.z * q.z)) * m.half.x + Math.abs(2 * (q.x * q.z + q.w * q.y)) * m.half.z)), hh = Math.max(1.5, 2 * m.half.y * k * Math.max(0.2, Math.hypot(ux, uy)));
      g.fillStyle = main ? (load ? 'rgba(244,192,33,.30)' : 'rgba(255,255,255,.10)') : 'rgba(120,220,170,.10)';
      g.strokeStyle = main ? (load ? '#f4c021' : 'rgba(255,255,255,.6)') : 'rgba(130,225,180,.7)';
      g.fillRect(-w / 2, -hh / 2, w, hh);
      g.strokeRect(-w / 2, -hh / 2, w, hh);
      g.restore();
    }
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(8, oy); g.lineTo(W - 8, oy); g.stroke();
    url = c.toDataURL('image/png');
    if (thumbCache.size > 60) thumbCache.delete(thumbCache.keys().next().value!);
    thumbCache.set(L.id, url);
  }
  return h('img', { class: 'thumb', src: url, alt: `${L.tag}立面示意`, width: 320, height: 200 });
}

export function mainMenu(u: UiHost, note: string | null): HTMLElement {
  const s = u.save();
  const fresh = Object.keys(s.levels).length === 0;
  const unread = unreadCount(s);
  return h('main', { class: 'screen menu' },
    h('div', { class: 'brand' }, h('p', null, '铁砧拆除公司'), h('h1', null, '拆除模拟器'), h('div', { class: 'hazard' })),
    note ? h('p', { class: 'note warn', role: 'alert' }, note) : null,
    h('nav', null,
      button(fresh ? '开始营业' : '回公司', () => u.terminal(fresh ? 'mail' : 'jobs'), { cls: 'big primary', icon: 'play', id: 'start' }),
      button('沙盒拆除', () => { u.click(); document.querySelector('.sandpick')?.toggleAttribute('hidden'); }, { cls: 'big', icon: 'box', id: 'sandbox' }),
      h('div', { class: 'sandpick', hidden: true }, h('p', null, '全部工具满级，不计费，也没有奖励。挑一栋：'), CHAPTERS.map((c) => h('div', null, h('b', null, c.name), c.levels.map((l) => button(l.tag, () => u.play(l.id, true), { cls: 'small', id: `sand-${l.id}` })))),
        h('div', null, h('b', null, '碰运气'), button('随机一栋', () => u.play(offerId(4 + Math.floor(Math.random() * 20), 1, Math.floor(Math.random() * 2 ** 31)), true), { cls: 'small wide', icon: 'refresh', id: 'sand-random' }))),
      button('设置', () => openSettings(u), { cls: 'big', icon: 'gear', id: 'settings' })),
    h('footer', null, fresh ? h('span', null, '账上零元，一把大锤，从一间老砖房开始。') : [h('span', null, icon('coin'), money(s.money)), h('span', null, icon('star'), `${totalStars(s)}/${LEVELS.length * 3}`), unread ? h('span', null, icon('mail'), `${unread} 封未读`) : null]));
}

export function terminal(u: UiHost, tab: Tab, pick?: string): HTMLElement {
  const s = u.save();
  const tabs: [Tab, string, string][] = [['jobs', '合同', 'folder'], ['mail', '邮件', 'mail'], ['shop', '装备', 'hammer'], ['files', '档案', 'box']];
  const body = h('div', { class: `tabbody t-${tab}` });
  if (tab === 'jobs') jobs(u, body, pick);
  else if (tab === 'mail') mail(u, body, pick);
  else if (tab === 'shop') shop(u, body);
  else files(u, body);
  const unread = unreadCount(u.save()); // 打开邮件页会顺带标记已读，所以放在正文之后数
  return h('main', { class: 'screen terminal' },
    h('header', { class: 'bar' },
      button('主菜单', () => u.menu(), { icon: 'back', cls: 'ghost', id: 'to-menu' }),
      h('nav', { class: 'tabs', role: 'tablist' }, tabs.map(([k, t, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : '', id: `tab-${k}`, onclick: () => u.terminal(k) }, icon(ic), h('span', null, t), k === 'mail' && unread ? h('b', null, unread) : null))),
      h('div', { class: 'purse' }, h('span', { id: 'money' }, icon('coin'), money(s.money)), h('span', null, icon('star'), `${totalStars(s)}/${LEVELS.length * 3}`))),
    body);
}

function jobs(u: UiHost, el: HTMLElement, pick?: string): void {
  const s = u.save();
  let last = 0;
  LEVELS.forEach((_, i) => { if (unlocked(s, i)) last = i; });
  const E = s.endless, free = endlessOpen(s), board = free ? offers(E.rank, E.seed) : [];
  // 战役打完后默认停在随机合同上
  const cur = (pick && (LEVELS.some((l) => l.id === pick) || board.includes(pick)) ? levelById(pick) : free ? levelById(board[1]) : undefined) ?? LEVELS[last];
  const rand = isEndless(cur.id), at = rand ? -1 : chapterOf(cur.id);
  const choose = (id: string) => (): void => { u.click(); el.replaceChildren(); jobs(u, el, id); el.scrollTop = 0; el.closest('.terminal')?.classList.add('detail'); };
  // 只展开当前章；还没到的章只露个名字
  const list = h('div', { class: 'joblist' }, CHAPTERS.map((c, k) => {
    const first = LEVELS.indexOf(c.levels[0]), open = unlocked(s, first), n = c.levels.reduce((q, l) => q + (s.levels[l.id]?.stars ?? 0), 0);
    return h('details', { open: k === at, class: open ? '' : 'locked', id: `ch-${k}` },
      h('summary', null, h('i', null, `第${'一二三四五'[k]}章`), h('b', null, c.name), h('small', null, open ? c.blurb : `完成${CHAPTERS[k - 1].name}章后开放`), open ? h('span', { class: 'cs' }, icon('star'), `${n}/${c.levels.length * 3}`) : icon('lock', 'lk')),
      h('ul', null, c.levels.map((l, j) => {
        const ok = unlocked(s, first + j), r = s.levels[l.id];
        return h('li', null, h('button', { type: 'button', id: `job-${l.id}`, class: `${l === cur ? 'on' : ''} ${ok ? '' : 'locked'}`, onclick: choose(l.id) },
          h('span', { class: 'no' }, first + j + 1), h('span', { class: 'nm' }, h('b', null, l.name), h('small', null, ok ? `${l.tag} · ${money(l.fee)}` : '完成上一份合同后开放')), ok ? stars(r?.stars ?? 0) : icon('lock', 'lk')));
      })));
  }));
  const price = rerollPrice(s);
  list.append(h('details', { open: rand, class: free ? 'free' : 'locked', id: 'ch-x' },
    h('summary', null, h('i', null, '第六章'), h('b', null, '接单不停'), h('small', null, free ? `${rankTitle(E.rank)} · 资质 ${E.rank}` : '完成废墟章后开放'), free ? h('span', { class: 'cs' }, icon('folder'), String(E.done)) : icon('lock')),
    free ? h('ul', null, board.map((id, g) => { const l = levelById(id)!; return h('li', null, h('button', { type: 'button', id: `job-x${g}`, class: l === cur ? 'on' : '', onclick: choose(id) },
      h('span', { class: `gr g${g}` }, GRADES[g]), h('span', { class: 'nm' }, h('b', null, l.name), h('small', null, [l.tag, money(l.fee), ...(l.twists ?? [])].join(' · '))))); }),
      h('li', { class: 'reroll' }, h('span', null, E.streak > 1 ? `连续完成 ${E.streak} 单，最长 ${E.bestStreak} 单` : '做成一份就换一批'), button(`换一批 ${money(price)}`, () => u.reroll(), { cls: 'sm', id: 'reroll', icon: 'refresh', disabled: s.money < price }))) : ''));
  const idx = LEVELS.indexOf(cur), short = rand && (cur.deposit ?? 0) > s.money, open = rand ? !short : unlocked(s, idx), rec = s.levels[cur.id];
  const detail = h('article', { class: 'sheet' },
    thumb(cur),
    h('div', { class: 'sheethead' }, h('h2', null, cur.name), h('p', { class: 'from' }, `委托方：${cur.client}`)),
    cur.twists?.length ? h('p', { class: 'twists' }, cur.twists.map((t) => h('b', null, t))) : null,
    h('p', { class: 'brief' }, cur.brief),
    h('p', { class: 'tipbox' }, h('b', null, '段姨批注'), cur.tip),
    h('dl', { class: 'terms' },
      h('div', null, h('dt', null, '合同款'), h('dd', null, money(rec?.stars ? cur.fee * 0.6 : cur.fee), rec?.stars ? h('small', null, '重复合同六折') : null)),
      cur.deposit ? h('div', null, h('dt', null, '保证金'), h('dd', null, money(cur.deposit), h('small', null, '达标退回，否则不退'))) : null,
      h('div', null, h('dt', null, '限时'), h('dd', null, cur.alarm ? `警报后 ${cur.alarm} 秒` : '不限时')),
      h('div', null, h('dt', null, '邻楼'), h('dd', null, cur.neighborCost ? `损坏按比例赔，最高 ${money(cur.neighborCost)}` : '周围没有要保护的楼'))),
    h('h3', null, '目标'),
    h('ul', { class: 'req' }, cur.goals.map((g) => h('li', null, h('i', { class: 'sq' }), g.text)), cur.extras.map((g, i) => { const had = !rand && !!((rec?.got ?? 0) & (1 << i)); return h('li', { class: had ? 'ex had' : 'ex' }, icon(had ? 'check' : 'star'), g.text, h('em', null, had ? '已达成' : `+${money(g.reward ?? 0)}`)); })),
    rand ? null : h('p', { class: 'best' }, '附加目标可以分几次做，做到过的一直算数，凑齐就是三星。'),
    rec ? h('p', { class: 'best' }, `做过 ${rec.plays} 次 · 最多赚 ${money(rec.bestNet)} · 最高拆除 ${Math.floor(rec.bestPercent * 100)}%${rec.bestTime ? ` · 最快 ${Math.round(rec.bestTime)} 秒离场` : ''}`) : null,
    h('div', { class: 'cta' }, button('合同列表', () => el.closest('.terminal')?.classList.remove('detail'), { cls: 'ghost onlyphone', icon: 'back' }), button(open ? '出发' : short ? '保证金不够' : '还没开放', () => u.play(cur.id, false), { cls: 'primary big', icon: open ? 'truck' : 'lock', disabled: !open, id: 'go' })));
  el.append(list, detail);
}

function mail(u: UiHost, el: HTMLElement, pick?: string): void {
  const s = u.save();
  const ms = visibleMails(s).slice().reverse();
  const cur = ms.find((m) => m.id === pick) ?? ms.find((m) => !s.mailsRead.includes(m.id)) ?? ms[0];
  const reading = !!pick;
  el.append(
    h('ul', { class: 'mails' }, ms.map((m) => h('li', null, h('button', { type: 'button', class: `${m === cur ? 'on' : ''} ${s.mailsRead.includes(m.id) ? '' : 'new'}`, onclick: () => { u.click(); u.readMail(m.id); el.replaceChildren(); mail(u, el, m.id); el.closest('.terminal')?.classList.add('detail'); const b = document.querySelector('#tab-mail b'); const n = unreadCount(u.save()); if (b) { if (n) b.textContent = String(n); else b.remove(); } } }, h('b', null, m.subject), h('small', null, `${m.from} · ${m.role}`))))),
    h('article', { class: 'letter' }, h('h2', null, cur.subject), h('p', { class: 'from' }, `${cur.from}（${cur.role}）`), cur.body.map((p) => h('p', null, p)),
      h('div', { class: 'cta' }, button('邮件列表', () => el.closest('.terminal')?.classList.remove('detail'), { cls: 'ghost onlyphone', icon: 'back' }), button('看合同', () => u.terminal('jobs'), { icon: 'folder', id: 'mail-jobs' }))));
  if (!reading) u.readMail(cur.id);
}

function shop(u: UiHost, el: HTMLElement): void {
  const s = u.save();
  el.append(h('div', { class: 'shop' }, TOOL_IDS.map((id) => {
    const t = TOOLS[id], lv = s.tools[id], price = nextPrice(id, lv, endlessOpen(s)), fine = lv >= MAX_LEVEL && price !== null;
    const can = price !== null && s.money >= price;
    return h('article', { class: `ware ${lv ? '' : 'unowned'}` },
      h('div', { class: 'wh' }, icon(id), h('div', null, h('h3', null, t.name), h('small', null, t.cost)), h('span', { class: 'lv' }, Array.from({ length: MAX_LEVEL }, (_, i) => h('i', { class: i < lv ? 'on' : '' })))),
      h('p', null, t.desc),
      h('ul', { class: 'steps' }, t.levels.map((x, i) => h('li', { class: i < lv ? 'own' : i === lv ? 'next' : '' }, x)), fine ? h('li', { class: 'next fine' }, `精修 ${lv - MAX_LEVEL + 1}：${refineText(id, lv + 1)}`) : lv > MAX_LEVEL ? h('li', { class: 'own fine' }, `精修 ${lv - MAX_LEVEL}：${refineText(id, lv)}`) : null),
      price === null ? h('p', { class: 'max' }, icon('check'), '已满级') : button(`${fine ? '精修' : lv ? '升级' : '购买'} ${money(price)}`, () => { if (u.buy(id)) u.terminal('shop'); }, { cls: can ? 'primary' : '', disabled: !can, id: `buy-${id}`, icon: can ? undefined : 'lock' }),
      !can && price !== null ? h('small', { class: 'short' }, `还差 ${money(price - s.money)}`) : null);
  })));
}

function files(u: UiHost, el: HTMLElement): void {
  const s = u.save();
  const n = clueCount(s);
  el.append(h('div', { class: 'files' },
    h('section', null, h('h2', null, '东厂案线索'), h('p', { class: 'from' }, `已集齐 ${n}/${CLUES.length}。线索藏在拆除现场，没找到可以重做合同回去找。`),
      h('ul', { class: 'clues' }, CHAPTERS[0].levels.map((l, i) => { const c = l.items.find((x) => x.clue)!; const got = s.found.includes(c.id); return h('li', { class: got ? 'got' : '' }, icon(got ? 'check' : 'lock'), h('b', null, got ? c.name : '未找到'), h('small', null, unlocked(s, i) ? `${l.name}${got ? '' : ` · ${c.hint}`}` : '合同未开放')); }))),
    unlocked(s, CHAPTERS[0].levels.length) ? h('section', null, h('h2', null, '舅舅的笔记'), h('p', { class: 'from' }, `已捡到 ${pageCount(s)}/${PAGES.length} 页。`),
      h('ul', { class: 'pages' }, LEVELS.slice(CHAPTERS[0].levels.length).map((l, i) => { const c = l.items.find((x) => x.clue)!, got = s.found.includes(c.id), ok = unlocked(s, CHAPTERS[0].levels.length + i); return h('li', { class: got ? 'got' : '' }, h('b', null, `第 ${i + 1} 页`), h('small', null, ok ? l.name : '合同未开放'), h('p', null, got ? c.text ?? '' : ok ? `还没找到：${c.hint}` : '……')); }))) : null,
    h('section', null, h('h2', null, '寻获的财物'), h('ul', { class: 'clues' }, ALL_ITEMS.filter((x) => !x.clue && unlocked(s, LEVELS.indexOf(CHAPTERS[chapterOf(x.level)].levels[0]))).map((x) => { const got = s.found.includes(x.id); const li = LEVELS.findIndex((l) => l.id === x.level); return h('li', { class: got ? 'got' : '' }, icon(got ? 'check' : 'box'), h('b', null, got ? x.name : '？'), h('small', null, unlocked(s, li) ? `${LEVELS[li].name} · ${x.hint}` : '合同未开放'), h('em', null, money(x.value))); }))),
    s.lastSettlement ? h('section', null, h('h2', null, '上一单'), h('p', { class: 'from' }, levelById(s.lastSettlement.levelId)?.name ?? ''), bill(s.lastSettlement)) : null));
}

export function bill(st: Settlement): HTMLElement {
  return h('table', { class: 'bill' }, h('tbody', null, st.lines.map((l) => h('tr', { class: l.amount < 0 ? 'neg' : '' }, h('td', null, l.label, l.note ? h('small', null, l.note) : null), h('td', null, `${l.amount > 0 ? '+' : ''}${money(l.amount)}`)))),
    h('tfoot', null, h('tr', { class: st.net < 0 ? 'neg' : '' }, h('td', null, '本单净收入'), h('td', { id: 'net' }, money(st.net)))));
}

export function settlementScreen(L: LevelDef, st: Settlement, balance: number, o: { replay: (() => void) | null; again: () => void; home: () => void; news: number; rank?: number; /** 累计星数与做到过的附加目标 */ stars?: number; got?: number }): HTMLElement {
  const n = Math.max(st.stars, st.success ? o.stars ?? 0 : 0), main = st.goals.filter((g) => g.main).length, had = (g: Settlement['goals'][number], i: number): boolean => st.success && !g.main && !g.ok && !!((o.got ?? 0) & (1 << (i - main)));
  return h('main', { class: 'screen settle' }, h('article', { class: 'sheet' },
    h('header', null, h('div', null, h('p', { class: 'from' }, L.name), h('h2', { id: 'verdict' }, st.success ? '合同完成' : '合同未达标')), h('div', { class: 'bigstars', id: 'stars', 'data-n': String(n) }, [0, 1, 2].map((i) => icon('star', i < n ? `on d${i}` : 'off')))),
    h('ul', { class: 'req' }, st.goals.map((g, i) => { const was = had(g, i); return h('li', { class: `${g.ok || was ? 'ok' : 'miss'} ${g.main ? '' : 'ex'}` }, icon(g.ok || was ? 'check' : 'close'), g.text, h('b', null, was ? '之前已达成' : g.value)); })),
    st.success && n < 3 && o.stars !== undefined ? h('p', { class: 'from' }, '差的附加目标下次单独做到就行，不用一把全中。') : null,
    bill(st),
    o.rank ? h('p', { class: 'tipbox' }, h('b', null, `资质升到 ${o.rank} · ${rankTitle(o.rank)}`), '合同板换了一批新活。') : null,
    h('p', { class: 'from' }, st.net < 0 && balance === 0 ? '账上见底了，但大锤永远免费，重做小合同就能翻身。' : `公司余额 ${money(balance)}`),
    h('div', { class: 'cta' }, o.replay ? button('看回放', o.replay, { icon: 'camera', id: 'replay' }) : null, button('再拆一次', o.again, { icon: 'refresh', id: 'again' }), button(o.news ? `回公司（${o.news} 封新邮件）` : '回公司', o.home, { cls: 'primary', icon: 'exit', id: 'home' }))));
}

export function sandboxEnd(L: LevelDef, percent: number, o: { replay: (() => void) | null; again: () => void; home: () => void }): HTMLElement {
  return h('main', { class: 'screen settle' }, h('article', { class: 'sheet' },
    h('header', null, h('div', null, h('p', { class: 'from' }, `沙盒 · ${L.tag}`), h('h2', null, `拆了 ${Math.floor(percent * 100)}%`))),
    h('p', { class: 'from' }, '沙盒没有报酬，也不影响合同进度。'),
    h('div', { class: 'cta' }, o.replay ? button('看回放', o.replay, { icon: 'camera', id: 'replay' }) : null, button('再拆一次', o.again, { icon: 'refresh', id: 'again' }), button('主菜单', o.home, { cls: 'primary', icon: 'exit', id: 'home' }))));
}

// ───────────── 对话框 ─────────────

export function dialog(title: string, body: (Node | string)[], actions: { text: string; cls?: string; id?: string; run: () => void | Promise<void>; keep?: boolean }[], onClose?: () => void): () => void {
  const prev = document.activeElement as HTMLElement | null;
  const close = (): void => { wrap.remove(); prev?.focus?.(); };
  const wrap = h('div', { class: 'veil', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'dialog' }, h('h2', null, title), h('div', { class: 'dbody' }, body), h('div', { class: 'cta' }, actions.map((a) => button(a.text, () => { if (!a.keep) close(); void a.run(); }, { cls: a.cls, id: a.id })))));
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape' && onClose) { e.stopPropagation(); close(); onClose(); } });
  document.getElementById('ui')!.append(wrap);
  (wrap.querySelector('.btn.primary') as HTMLElement | null ?? wrap.querySelector('button'))?.focus();
  return close;
}

export function openSettings(u: UiHost, onClose?: () => void): void {
  const s = u.save().settings;
  const range = (label: string, k: 'master' | 'sfx' | 'ambient' | 'sensitivity' | 'shake', max = 1): HTMLElement => {
    const show = (v: number): string => (k === 'shake' && v === 0 ? '关' : `${Math.round(v * 100)}%`);
    const out = h('output', null, show(s[k]));
    const r = h('input', { type: 'range', min: k === 'sensitivity' ? '0.3' : '0', max: String(max), step: '0.05', value: String(s[k]), id: `set-${k}` });
    r.addEventListener('input', () => { out.textContent = show(Number(r.value)); u.setSettings({ [k]: Number(r.value) }); });
    return h('label', { class: 'set' }, h('span', null, label), r, out);
  };
  const check = (label: string, k: 'bob' | 'autoSlowmo'): HTMLElement => { const c = h('input', { type: 'checkbox', checked: s[k], id: `set-${k}` }); c.addEventListener('change', () => u.setSettings({ [k]: c.checked })); return h('label', { class: 'set chk' }, h('span', null, label), c, h('i')); };
  const Q: [Quality, string][] = [['low', '流畅'], ['medium', '均衡'], ['high', '精细']];
  const qual = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '画质' }, Q.map(([q, t]) => { const b = h('button', { type: 'button', role: 'radio', id: `q-${q}`, 'aria-checked': String(s.quality === q), class: s.quality === q ? 'on' : '', onclick: () => { u.setSettings({ quality: q }); for (const x of qual.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); } } }, t); return b; }));
  const msg = h('p', { class: 'note', role: 'status' });
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, id: 'import-file' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    if (f.size > 2_000_000) { msg.className = 'note warn'; msg.textContent = '文件太大，不像是本游戏的存档。当前进度没有改动。'; return; }
    const text = await f.text().catch(() => '');
    dialog('导入存档', ['导入后会替换现在的进度，旧进度会留在自动备份里。'], [
      { text: '取消', run: () => undefined },
      { text: '确认导入', cls: 'primary', id: 'import-yes', run: async () => { const err = await u.importSave(text); msg.className = err ? 'note warn' : 'note good'; msg.textContent = err ? `导入失败：${err}。当前进度没有改动。` : '导入成功。'; if (!err) { close(); openSettings(u, onClose); } } },
    ]);
  });
  const reset = (): void => {
    dialog('重置进度？', ['金钱、装备、星级、线索都会清零，设置保留。'], [
      { text: '取消', cls: 'primary', run: () => undefined },
      { text: '继续重置', cls: 'danger', id: 'reset-1', run: () => { dialog('再确认一次', ['确定要从头开始吗？建议先导出存档。'], [{ text: '不重置', cls: 'primary', run: () => undefined }, { text: '确定，清零', cls: 'danger', id: 'reset-2', run: async () => { await u.resetSave(); msg.className = 'note good'; msg.textContent = '进度已重置。'; } }]); } },
    ]);
  };
  const close = dialog('设置', [
    h('div', { class: 'set' }, h('span', null, '画质'), qual),
    range('总音量', 'master'), range('音效', 'sfx'), range('环境声', 'ambient'), range('视角灵敏度', 'sensitivity', 2.5),
    range('镜头震动', 'shake'), check('走路时镜头起伏', 'bob'), check('大倒塌时自动慢动作', 'autoSlowmo'),
    h('h3', null, '存档'),
    h('div', { class: 'row wrap' }, button('导出', () => u.exportSave(), { icon: 'folder', cls: 'small', id: 'export' }), button('导入', () => file.click(), { icon: 'refresh', cls: 'small', id: 'import' }), button('重置进度', reset, { icon: 'trash', cls: 'small danger', id: 'reset' }), file),
    msg,
  ], [{ text: '完成', cls: 'primary', id: 'settings-close', run: () => onClose?.() }], () => onClose?.());
}
