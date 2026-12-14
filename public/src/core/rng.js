// Seeded PRNG and the deterministic pair sequence generator.

export function mulberry32(seed) {
  let a = seed >>> 0;
  const rng = {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(n) {
      return Math.floor(rng.next() * n);
    },
    getState() {
      return a;
    },
    setState(s) {
      a = s >>> 0;
    },
  };
  return rng;
}

/** FNV-1a hash of a string to a 32-bit unsigned integer. */
export function hashSeed(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Accepts a number, a numeric string or any other string (hashed). */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return Math.abs(Math.floor(seed)) >>> 0;
  const s = String(seed).trim();
  if (/^\d{1,9}$/.test(s)) return parseInt(s, 10) >>> 0;
  return hashSeed(s);
}

/** Six digit seed that is easy to read and type. */
export function randomSeed() {
  return 100000 + Math.floor(Math.random() * 900000);
}

/**
 * Pair sequence for one game. `numColors` of the 5 colours are chosen
 * (shuffled by the seed); the first two pairs use only 3 of them.
 * pairAt(i) is memoised and fully determined by the seed.
 */
export function createPairSequence(seed, numColors = 4) {
  const rng = mulberry32(normalizeSeed(seed));
  const all = [1, 2, 3, 4, 5];
  for (let i = all.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [all[i], all[j]] = [all[j], all[i]];
  }
  const colors = all.slice(0, numColors);
  const opening = colors.slice(0, Math.min(3, numColors));
  const cache = [];
  return {
    colors,
    pairAt(i) {
      while (cache.length <= i) {
        const pool = cache.length < 2 ? opening : colors;
        cache.push({ axis: pool[rng.int(pool.length)], child: pool[rng.int(pool.length)] });
      }
      return cache[i];
    },
  };
}

/** Fixed pair list (drills, tests). Falls back to `fallback` after the list. */
export function createFixedSequence(pairs, fallback = null) {
  return {
    colors: [...new Set(pairs.flatMap((p) => [p.axis, p.child]))],
    pairAt(i) {
      if (i < pairs.length) return pairs[i];
      if (fallback) return fallback.pairAt(i - pairs.length);
      return pairs[i % pairs.length];
    },
  };
}
