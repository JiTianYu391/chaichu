import './ui/style.css';
import { initKernel } from './sim/kernel';
import { h } from './ui/dom';

const ui = document.getElementById('ui')!;
const load = document.getElementById('load')!;
const step = (t: string): void => { load.querySelector('p')!.textContent = t; };

function fail(title: string, text: string): void {
  load.remove();
  ui.replaceChildren(h('div', { class: 'fatal', role: 'alert' }, h('h1', null, title), h('p', null, text), h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, h('span', null, '重新加载'))));
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  step('正在装车：图形');
  const THREE = await import('three');
  let renderer: import('three').WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    fail('这台设备打不开三维画面', '浏览器没有可用的 WebGL 2。请更新浏览器，或在浏览器设置里打开硬件加速后再试。');
    return;
  }
  step('正在装车：物理引擎');
  const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
  await Promise.all([RAPIER.init(), initKernel()]);
  step('正在翻账本');
  const [{ SaveStore }, { App }, { releaseDeposit }] = await Promise.all([import('./save/store'), import('./app'), import('./save/apply')]);
  const store = new SaveStore();
  const status = await store.load();
  // 上次作业中途关掉了页面：保证金退回来
  if (store.data.endless.held) void store.update((s) => releaseDeposit(s, true));
  step('正在装车：材质');
  const { loadTextures } = await import('./render/assets');
  // 网络慢就先开门营业，贴图到了自动换上
  await Promise.race([loadTextures(store.data.settings.quality), new Promise((r) => setTimeout(r, 9000))]);
  const app = new App(RAPIER, renderer, store, status, ui);
  load.remove();
  if (new URLSearchParams(location.search).has('e2e')) (window as unknown as { __game: unknown }).__game = { app, THREE };
}

let shownError = false;
const onError = (e: unknown): void => {
  if (shownError) return;
  shownError = true;
  console.error(e);
  fail('出了点故障', '游戏遇到意外错误，已完成的进度都在存档里。重新加载就能继续。');
};
addEventListener('unhandledrejection', (e) => onError(e.reason));
addEventListener('error', (e) => { if (e.error) onError(e.error); });
boot().catch((e: unknown) => {
  console.error(e);
  fail('加载没有完成', '可能是网络中断，或浏览器版本太旧。检查网络后重新加载；存档不会受影响。');
});
