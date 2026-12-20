/**
 * 投稿の回数の制限（無料で、アプリの中で行う）。
 * 同じ人（IP）から、1分間に決めた回数を超えて投稿が来たら、429（少し待ってください）を返す。
 *
 * 注意：記録は、Lambda の1つの実行環境の中にだけある。複数の環境が立ち上がると、回数は環境ごとに数えられる。
 * 本格的な制限（有料の WAF など）の代わりに、大量の投稿を「減らす」ためのもの。
 */
export type Limiter = { allow(key: string, now?: number): boolean };

export function createLimiter(opts: { limit: number; windowMs: number; maxKeys?: number }): Limiter {
  const hits = new Map<string, { start: number; n: number }>();
  const maxKeys = opts.maxKeys ?? 10000;
  return {
    allow(key, now = Date.now()) {
      const cur = hits.get(key);
      if (!cur || now - cur.start >= opts.windowMs) {
        // 記録が増えすぎたら、古いものを捨てる（メモリを使いすぎないように）
        if (!cur && hits.size >= maxKeys) hits.clear();
        hits.set(key, { start: now, n: 1 });
        return true;
      }
      cur.n += 1;
      return cur.n <= opts.limit;
    },
  };
}
