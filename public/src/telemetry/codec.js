// Compact forms for the usage log: a board is one character per cell (0-9, a-z), pairs are [axis, child] lists.

export const encodeBoard = (b) => (b ? Array.from(b, (v) => v.toString(36)).join('') : null);

export const decodeBoard = (s) => (s ? Uint8Array.from(s, (c) => parseInt(c, 36)) : null);

export const encodePairs = (pairs) => pairs.map((p) => [p.axis, p.child]);

export const decodePairs = (list) => list.map(([axis, child]) => ({ axis, child }));
