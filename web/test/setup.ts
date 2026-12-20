// テストはブラウザの外（Node）で動かすので、言葉の切りかえが使う localStorage を、まねたものに置きかえる。
// ほかの import より先に読むこと（言葉の設定は、読み込んだときに localStorage を見るため）
const store = new Map<string, string>([["meguri.lang", "ja"]]);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
});
