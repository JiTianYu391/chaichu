type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown> & { class?: string; onclick?: (e: MouseEvent) => void };

/** 极简 DOM 构造：文本一律走 textNode，不拼 HTML */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k in e && typeof v !== 'string') (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

const P: Record<string, string> = {
  hammer: '<path d="M4 7l5-4 7 6-2.5 3L11 10l-1.6 1.8L4 7z"/><path d="M10.5 11.5l9 8.8-1.7 1.7-9-8.8z"/>',
  breaker: '<path d="M2 18h11v3H2zM3.5 13.5h6L11 17H3z"/><path d="M8 13L11 4l1.8.6L10.4 13zM11.3 3l8 4.5-.9 1.7-8-4.5zM17.5 8h3v5h-3zM18.3 13.5h1.4L19 20z"/>',
  ball: '<path d="M4 2h2v20H4zM4 2h13v2H4zM15 4h1v7h-1z"/><circle cx="15.5" cy="15.5" r="5"/>',
  blast: '<path d="M12 1l2.3 5.5L19.5 4l-1.7 5.3 5.7 1.9-5.4 2.5 2.7 5.3-5.6-1.9L12 23l-2.5-5.9L4 19l2.4-5.3L1 11.2l5.6-1.9L4.8 4l5 2.5z"/>',
  dozer: '<path d="M2 16.5a3 3 0 013-3h9a3 3 0 010 6H5a3 3 0 01-3-3zM5 7h6v5H5zM12 9h4v3h-4zM18.5 10h2c-.8 3 0 6 1.5 9.5h-3.5zM16 14.5h2.5v2H16z"/>',
  spray: '<path d="M7 9h7v13H7zM8.5 5h4v3h-4zM9.5 2.5h3V5h-3z"/><circle cx="16.5" cy="3.5" r="1"/><circle cx="19" cy="2.2" r="1"/><circle cx="19" cy="5" r="1"/><circle cx="21.5" cy="3.6" r="1"/>',
  drone: '<path d="M9 10h6v5H9zM3 7l1-1.5 6 4.5-1 1.5zM21 7l-1-1.5-6 4.5 1 1.5zM1 4h8v1.5H1zM15 4h8v1.5h-8zM8 15l-3 5h1.7l3-5zM16 15l3 5h-1.7l-3-5z"/>',
  person: '<circle cx="12" cy="5" r="3.2"/><path d="M6 21v-6a6 5.5 0 0112 0v6h-3.5v-5h-5v5z"/>',
  stress: '<path d="M4 4h16v4h-3v13h-4V8h-2v13H7V8H4z"/><path d="M1.5 12h3v2h-3zM19.5 12h3v2h-3z"/>',
  slow: '<path d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 2.5a7.5 7.5 0 110 15 7.5 7.5 0 010-15z"/><path d="M11 7h2v5.5l-4 3-1.2-1.6L11 11.5z"/>',
  pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
  play: '<path d="M6 3.5l14 8.5-14 8.5z"/>',
  truck: '<path d="M1.5 9h9l2-4H18l1.5 4 3 1v6h-21zM13.7 6.5l-1.2 2.5h4.8l-.9-2.5z"/><circle cx="6.5" cy="17" r="2.7"/><circle cx="17.5" cy="17" r="2.7"/>',
  star: '<path d="M12 1.8l3.1 6.6 7.1.9-5.2 5 1.3 7.1L12 17.9l-6.3 3.5L7 14.3l-5.2-5 7.1-.9z"/>',
  coin: '<path d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 2.3a7.7 7.7 0 110 15.4 7.7 7.7 0 010-15.4z"/><path d="M8 6.5h2.3L12 10l1.7-3.5H16L13.7 11H16v1.5h-3v1.3h3v1.5h-3V18h-2v-2.7H8v-1.5h3v-1.3H8V11h2.3z"/>',
  mail: '<path d="M2 5h20l-10 8zM2 7.5l10 8 10-8V19H2z"/>',
  lock: '<path d="M7 10V7a5 5 0 0110 0v3h2v11H5V10zm2.3 0h5.4V7a2.7 2.7 0 00-5.4 0z"/>',
  gear: '<path d="M10 2h4l.6 2.6 2 .9 2.3-1.4 2.8 2.8-1.4 2.3.9 2L23.8 12l-2.6 2-.9 2 1.4 2.3-2.8 2.8-2.3-1.4-2 .9L14 22h-4l-.6-2.6-2-.9-2.3 1.4-2.8-2.8 1.4-2.3-.9-2L.2 12l2.6-2 .9-2-1.4-2.3 2.8-2.8 2.3 1.4 2-.9zM12 8a4 4 0 100 8 4 4 0 000-8z" transform="translate(1.1 1.1) scale(.91)"/>',
  back: '<path d="M11 4l1.8 1.8L7.8 11H21v2.5H7.8l5 5.2L11 20.5 2.5 12.2z"/>',
  close: '<path d="M5.5 3.7L12 10.2l6.5-6.5 1.8 1.8-6.5 6.5 6.5 6.5-1.8 1.8-6.5-6.5-6.5 6.5-1.8-1.8 6.5-6.5-6.5-6.5z"/>',
  check: '<path d="M9.5 19.5L2.8 12.8l2-2 4.7 4.7L19.4 5.6l2 2z"/>',
  trash: '<path d="M9 2h6v2h5v2.5H4V4h5zM5.5 8h13l-1 14h-11z"/>',
  hand: '<path d="M7 11V5a1.5 1.5 0 013 0v5h.5V3a1.5 1.5 0 013 0v7h.5V4.5a1.5 1.5 0 013 0V12h.5V8a1.5 1.5 0 013 0v7c0 4-2.5 7-6.5 7-3.5 0-5-1.5-7-5L3.5 12.5c-.7-1.5 1.2-2.7 2.2-1.5z"/>',
  jump: '<path d="M12 2l7 8h-4.5v7h-5v-7H5zM5 19.5h14V22H5z"/>',
  camera: '<path d="M2 6h14v12H2zM17 10l5-3.5v11L17 14z"/>',
  refresh: '<path d="M12 4a8 8 0 017.5 5.3l-2.3.8A5.5 5.5 0 007.7 8.3L10 10.5H3.5V4l2.4 2.5A8 8 0 0112 4zm8.5 9.5V20l-2.4-2.5A8 8 0 014.5 14.7l2.3-.8a5.5 5.5 0 009.5 1.8L14 13.5z"/>',
  bolt: '<path d="M13.5 1L4 14h6.5L9 23l10-13.5h-6.7z"/>',
  left: '<path d="M16 3L7 12l9 9z"/>', right: '<path d="M8 3l9 9-9 9z"/>', up: '<path d="M3 16l9-9 9 9z"/>', down: '<path d="M3 8l9 9 9-9z"/>',
  run: '<circle cx="15" cy="4" r="2.3"/><path d="M8 8l5-1.5 2 4 4 .5v2l-5-.3-1.2-2L11 14l3.5 2.5V22h-2v-4.3L8.5 15l-2 5H4.2L8 9.8 5.5 11v3h-2V9.5z"/>',
  folder: '<path d="M2 4h8l2 3h10v13H2z"/>',
  plus: '<path d="M9.8 3h4.4v6.8H21v4.4h-6.8V21H9.8v-6.8H3V9.8h6.8z"/>',
  box: '<path d="M12 2l9 4.5v11L12 22l-9-4.5v-11zm0 2.6L6.6 7.3 12 10l5.4-2.7zM5 9v7.2l6 3V12z"/>',
  exit: '<path d="M3 3h11v5h-2.5V5.5h-6v13h6V16H14v5H3zM16 7l6 5-6 5v-3.7H8.5v-2.6H16z"/>',
};

export function icon(name: string, cls = ''): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', `ic ${cls}`);
  s.innerHTML = P[name] ?? ''; // 固定的内置图标，不含任何外部内容
  return s;
}

export const money = (x: number): string => `${x < 0 ? '−' : ''}¥${Math.abs(Math.round(x)).toLocaleString('zh-CN')}`;
export const stars = (n: number, cls = ''): HTMLElement => h('span', { class: `stars ${cls}`, 'aria-label': `${n} 星` }, [0, 1, 2].map((i) => icon('star', i < n ? 'on' : 'off')));

export function button(text: string, on: () => void, o: { icon?: string; cls?: string; disabled?: boolean; id?: string; title?: string } = {}): HTMLButtonElement {
  return h('button', { class: `btn ${o.cls ?? ''}`, type: 'button', disabled: !!o.disabled, id: o.id, title: o.title, onclick: on }, o.icon ? icon(o.icon) : null, h('span', null, text));
}
