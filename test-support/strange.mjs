// Random answers that make no sense, for tests of what a program does with them.

/** What nobody expects at this place. */
export const JUNK = [null, 0, 1, -1, 1e30, '', 'text', '0', '\0', true, [], [null], {}, { a: null }, 'a'.repeat(64), 'constructor', '__proto__'];

/** Gives the same numbers again for the same seed. */
export function createDice(seed) {
  const roll = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), seed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const pick = list => list[Math.floor(roll() * list.length)];
  /** A copy in which one value somewhere is missing or is something else. */
  function spoil(value) {
    const places = [], copy = value === null || typeof value !== 'object' ? value : JSON.parse(JSON.stringify(value));
    const walk = node => {
      if (node === null || typeof node !== 'object') return;
      for (const key of Object.keys(node)) {
        places.push([node, key]);
        walk(node[key]);
      }
    };
    walk(copy);
    if (places.length === 0) return pick(JUNK);
    const [node, key] = pick(places);
    if (roll() < 0.3) delete node[key];
    else node[key] = pick(JUNK);
    return copy;
  }
  return { roll, pick, spoil };
}
