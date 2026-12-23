import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Settlement } from '../src/economy/settle';
import { applySettlement } from '../src/save/apply';
import { SAVE_VERSION, type SaveData, SaveError, checksum, exportSave, importSave, newSave, parseSave } from '../src/save/schema';
import { SaveStore } from '../src/save/store';

const st = (runId: string, net = 500): Settlement => ({ runId, levelId: 'house', success: true, stars: 2, lines: [{ label: '合同款', amount: net }], net, goals: [], repeat: false, percent: 0.8, items: ['house-box'] });
let idb: IDBFactory;
beforeEach(() => { idb = new IDBFactory(); });
const open = async (): Promise<{ s: SaveStore; status: Awaited<ReturnType<SaveStore['load']>> }> => { const s = new SaveStore(idb); return { s, status: await s.load() }; };
/** 直接改写底层数据，模拟损坏 */
const poke = (key: string, v: unknown): Promise<void> => new Promise((res, rej) => {
  const r = idb.open('chaichu-demolition', 1);
  r.onsuccess = () => { const tx = r.result.transaction('saves', 'readwrite'); tx.objectStore('saves').put(v, key); tx.oncomplete = () => { r.result.close(); res(); }; };
  r.onerror = () => rej(r.error);
});
const keys = (): Promise<string[]> => new Promise((res) => {
  const r = idb.open('chaichu-demolition', 1);
  r.onsuccess = () => { const q = r.result.transaction('saves').objectStore('saves').getAllKeys(); q.onsuccess = () => { r.result.close(); res(q.result as string[]); }; };
});

describe('存档格式', () => {
  it('导出再导入完全一致', () => {
    const a: SaveData = { ...applySettlement(newSave(1), st('a')), money: 4321, mailsRead: ['m1'] };
    a.settings.quality = 'high'; a.settings.shake = false; a.tools.blast = 3;
    expect(importSave(exportSave(a))).toEqual(a);
  });
  it('v1 存档可以升级', () => {
    const s = parseSave({ version: 1, cash: 900, tools: ['hammer', 'ball'], levels: { house: 3 }, settings: { volume: 0.4, quality: 'low', noShake: true } });
    expect(s.version).toBe(SAVE_VERSION);
    expect([s.money, s.tools.ball, s.tools.blast, s.levels.house.stars, s.settings.master, s.settings.shake, s.tutorialDone]).toEqual([900, 1, 0, 3, 0.4, false, true]);
  });
  it.each<[string, () => string, string]>([
    ['乱码', () => 'hello', 'format'],
    ['别的 JSON', () => '{"a":1}', 'format'],
    ['被截断', () => { const o = JSON.parse(exportSave(newSave())); o.data = o.data.slice(0, 50); return JSON.stringify(o); }, 'checksum'],
    ['改过金钱', () => exportSave({ ...newSave(), money: 1 }).replace('money\\":1', 'money\\":9'), 'checksum'],
    ['负数金钱', () => { const data = JSON.stringify({ ...newSave(), money: -5 }); return JSON.stringify({ app: 'chaichu-demolition', version: 2, checksum: checksum(data), data }); }, 'invalid'],
    ['更新的版本', () => { const data = JSON.stringify({ ...newSave(), version: 99 }); return JSON.stringify({ app: 'chaichu-demolition', version: 99, checksum: checksum(data), data }); }, 'newer'],
  ])('拒绝：%s', (_n, make, code) => {
    let err: unknown;
    try { importSave(make()); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(SaveError);
    expect((err as SaveError).code).toBe(code);
  });
});

describe('IndexedDB 存储', () => {
  it('写入后重新打开，进度还在', async () => {
    const { s, status } = await open();
    expect(status.kind).toBe('new');
    await s.update((d) => applySettlement(d, st('a')));
    s.close();
    const b = await open();
    expect(b.status.kind).toBe('ok');
    expect(b.s.data.money).toBe(500);
    expect(b.s.data.found).toEqual(['house-box']);
  });
  it('刷新后重复提交同一笔结算不会再发钱', async () => {
    const { s } = await open();
    await s.update((d) => applySettlement(d, st('a')));
    s.close();
    const b = await open();
    await b.s.update((d) => applySettlement(d, st('a')));
    expect(b.s.data.money).toBe(500);
  });
  it('主存档损坏时从备份恢复，并保留坏数据', async () => {
    const { s } = await open();
    await s.update((d) => applySettlement(d, st('a')));
    await s.update((d) => applySettlement(d, st('b')));
    s.close();
    await poke('main', { version: 2, money: 'NaN' });
    const b = await open();
    expect(b.status.kind).toBe('restored');
    expect(b.s.data.money).toBe(500);
    expect((await keys()).some((k) => k.startsWith('corrupt-'))).toBe(true);
  });
  it('主存档和备份都坏：不崩溃，给出提示', async () => {
    const { s } = await open();
    s.close();
    await poke('main', 42);
    const b = await open();
    expect(b.status.kind).toBe('broken');
    expect('message' in b.status && b.status.message).toContain('损坏');
    expect(b.s.data.money).toBe(0);
  });
  it('遇到更新版本的存档只读，绝不覆盖', async () => {
    const { s } = await open();
    s.close();
    const future = { ...newSave(), version: 99, money: 777 };
    await poke('main', future);
    const b = await open();
    expect(b.status.kind).toBe('newer');
    await b.s.update((d) => ({ ...d, money: 1 }));
    b.s.close();
    const c = await open();
    expect(c.status.kind).toBe('newer');
  });
  it('两个标签页同时打开：后写的一方会合并而不是覆盖', async () => {
    const a = (await open()).s, b = (await open()).s;
    let told = false;
    b.onConflict = () => { told = true; };
    await a.update((d) => applySettlement(d, st('a')));
    await b.update((d) => applySettlement(d, st('b', 300)));
    expect(told).toBe(true);
    expect(b.data.money).toBe(800);
    const c = await open();
    expect(c.s.data.money).toBe(800);
  });
  it('重置后旧存档进入备份，设置保留', async () => {
    const { s } = await open();
    await s.update((d) => ({ ...applySettlement(d, st('a')), settings: { ...d.settings, shake: false } }));
    await s.reset();
    expect([s.data.money, s.data.settings.shake]).toEqual([0, false]);
    s.close();
    await poke('main', null);
    expect((await open()).s.data.money).toBe(500);
  });
  it('没有 IndexedDB 时退回内存模式并提示', async () => {
    const s = new SaveStore(null as unknown as IDBFactory);
    expect((await s.load()).kind).toBe('memory');
    await s.update((d) => ({ ...d, money: 5 }));
    expect(s.data.money).toBe(5);
  });
});
