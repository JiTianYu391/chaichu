import { type SaveData, SaveError, newSave, parseSave } from './schema';

const DB = 'chaichu-demolition';
const STORE = 'saves';
const MAIN = 'main';
const BACKUP = 'backup';

export type LoadStatus =
  | { kind: 'ok' | 'new' }
  | { kind: 'restored' | 'broken' | 'newer' | 'memory'; message: string };

/**
 * IndexedDB 存储。约定：
 *  - 每次写入前把上一份完好的存档移到 backup；
 *  - 主存档读不出来时用 backup 恢复，坏数据另存一份，不直接覆盖；
 *  - rev 用于发现其他标签页写入，避免旧数据盖掉新数据。
 */
export class SaveStore {
  private db: IDBDatabase | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** 遇到更新版本的存档时只读，绝不覆盖 */
  readOnly = false;
  data: SaveData = newSave();
  onConflict: ((s: SaveData) => void) | null = null;
  onError: ((msg: string) => void) | null = null;

  constructor(private idb: IDBFactory | undefined = globalThis.indexedDB, private name = DB) {}

  private open(): Promise<IDBDatabase> {
    return new Promise((res, rej) => {
      if (!this.idb) { rej(new Error('no idb')); return; }
      const r = this.idb.open(this.name, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('blocked'));
    });
  }

  private get(key: string): Promise<unknown> {
    return new Promise((res, rej) => {
      const q = this.db!.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  }

  private put(entries: [string, unknown][]): Promise<void> {
    return new Promise((res, rej) => {
      const tx = this.db!.transaction(STORE, 'readwrite');
      for (const [k, v] of entries) tx.objectStore(STORE).put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  }

  async load(): Promise<LoadStatus> {
    try { this.db = await this.open(); } catch {
      this.db = null;
      return { kind: 'memory', message: '浏览器禁止了本地存储，本次进度关闭页面后不会保留。可以在设置里导出存档。' };
    }
    let raw: unknown;
    try { raw = await this.get(MAIN); } catch { raw = null; }
    if (raw === undefined) {
      const bk = await this.get(BACKUP).catch(() => undefined);
      if (bk === undefined) { this.data = newSave(); return { kind: 'new' }; }
    }
    try {
      this.data = parseSave(raw);
      return { kind: 'ok' };
    } catch (e) {
      if (e instanceof SaveError && e.code === 'newer') {
        this.readOnly = true;
        this.data = newSave();
        return { kind: 'newer', message: `${e.message}。为避免损坏，本次不会写入存档；请刷新到最新版本。` };
      }
      if (raw !== undefined) await this.put([[`corrupt-${Date.now()}`, raw]]).catch(() => undefined);
      try {
        this.data = parseSave(await this.get(BACKUP));
        await this.put([[MAIN, this.data]]);
        return { kind: 'restored', message: '主存档损坏，已从自动备份恢复到上一次的进度。' };
      } catch {
        this.data = newSave();
        return { kind: 'broken', message: '存档损坏且没有可用备份，已重新开始。损坏的数据另外保留了一份，没有删除。' };
      }
    }
  }

  /** 修改并保存。fn 收到最新数据，返回新数据；返回原对象则不写入 */
  update(fn: (s: SaveData) => SaveData): Promise<void> {
    const next = fn(this.data);
    if (next === this.data) return this.queue.then(() => undefined);
    this.data = next;
    this.queue = this.queue.then(() => this.write(fn)).catch(() => { this.onError?.('存档写入失败，进度暂时只保留在内存里。请在设置里导出存档。'); });
    return this.queue.then(() => undefined);
  }

  /** 单个读写事务内完成“比对版本 → 备份 → 写入” */
  private write(fn: (s: SaveData) => SaveData): Promise<void> {
    if (!this.db || this.readOnly) return Promise.resolve();
    return new Promise((res, rej) => {
      const tx = this.db!.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      const q = st.get(MAIN);
      let conflict: SaveData | null = null;
      q.onsuccess = () => {
        let stored: SaveData | null = null;
        try { stored = q.result === undefined ? null : parseSave(q.result); } catch { stored = null; }
        let out = this.data;
        if (stored && stored.rev > this.data.rev) {
          // 其他标签页写过更新的数据：以它为准，再套用本次修改（结算按编号去重，不会重复发放）
          out = fn(stored);
          conflict = out;
        }
        out = { ...out, rev: Math.max(out.rev, stored?.rev ?? 0) + 1, updatedAt: Date.now() };
        if (conflict) conflict = out;
        this.data = conflict ? out : { ...this.data, rev: out.rev, updatedAt: out.updatedAt };
        if (stored) st.put(stored, BACKUP);
        st.put(out, MAIN);
      };
      tx.oncomplete = () => { if (conflict) this.onConflict?.(conflict); res(); };
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  }

  /** 用导入的存档整体替换（调用方已确认）；旧存档进入 backup */
  replace(s: SaveData): Promise<void> {
    return this.update((cur) => ({ ...s, rev: cur.rev }));
  }

  /** 重置进度，保留设置；旧存档进入 backup */
  reset(): Promise<void> {
    return this.update((cur) => ({ ...newSave(), settings: cur.settings, rev: cur.rev }));
  }

  flush(): Promise<void> { return this.queue.then(() => undefined); }
  close(): void { this.db?.close(); this.db = null; }
}
