// Builds the WebAssembly program that searches a proof of work.
//
// One try is the sha3-256 hash of a nonce (8 bytes) and the hash of a block (32 bytes). The nonce
// is good if the first eight bytes of the result, as a number, reach a target. The program of the
// SDK makes one try after the other. This one makes two or three at the same time.

// The instructions, with their names in the WebAssembly specification.
const I32 = 0x7f, I64 = 0x7e, V128 = 0x7b;
const LOOP = 0x03, IF = 0x04, END = 0x0b, BR_IF = 0x0d, RETURN = 0x0f, NO_RESULT = 0x40;
const LOCAL_GET = 0x20, LOCAL_SET = 0x21, LOCAL_TEE = 0x22;
const I32_CONST = 0x41, I32_GT_S = 0x4a, I32_SUB = 0x6b;
const I64_CONST = 0x42, I64_GE_U = 0x5a, I64_ADD = 0x7c, I64_AND = 0x83, I64_XOR = 0x85, I64_ROTL = 0x89;
const V128_CONST = [0xfd, 0x0c], V128_ANDNOT = [0xfd, 0x4f], V128_OR = [0xfd, 0x50], V128_XOR = [0xfd, 0x51];
const I64X2_SPLAT = [0xfd, 0x12], I64X2_EXTRACT_LANE = [0xfd, 0x1d];
const I64X2_SHL = [0xfd, 0xcb, 0x01], I64X2_SHR_U = [0xfd, 0xcd, 0x01], I64X2_ADD = [0xfd, 0xce, 0x01];

/** An integer in the variable length that WebAssembly uses. */
function int(value) {
  const bytes = [];
  for (let rest = BigInt.asIntN(64, BigInt(value)); ;) {
    const byte = Number(rest & 0x7fn);
    rest >>= 7n;
    if (rest === (byte & 0x40 ? -1n : 0n)) return [...bytes, byte];
    bytes.push(byte | 0x80);
  }
}
function eightBytes(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}
const get = local => [LOCAL_GET, ...int(local)], set = local => [LOCAL_SET, ...int(local)];

// The parameters of `search`: the first nonce, how many to try, the hash as four numbers, the target.
const PARAMETERS = [I64, I32, I64, I64, I64, I64, I64], START = 0, TRIES = 1, HASH = 2, TARGET = 6;

/** One try, in ordinary numbers. */
const SINGLE = {
  tries: 1,
  type: I64,
  copies: [],
  nonces: first => [...get(START), I64_CONST, ...int(first), I64_ADD],
  result: () => [],
  constant: value => [I64_CONST, ...int(value)],
  xor: [I64_XOR],
  notAnd: (a, b) => [...a, I64_CONST, ...int(-1), I64_XOR, ...b, I64_AND],
  rotate: (value, bits) => [...value, I64_CONST, ...int(bits), I64_ROTL],
};

/** Two tries, in vectors of two numbers. Vectors have no rotation, so two shifts do it. */
const PAIR = {
  tries: 2,
  type: V128,
  copies: I64X2_SPLAT,
  nonces: first => [
    ...get(START), ...I64X2_SPLAT, ...V128_CONST, ...eightBytes(first), ...eightBytes(first + 1), ...I64X2_ADD,
  ],
  result: index => [...I64X2_EXTRACT_LANE, index],
  constant: value => [...V128_CONST, ...eightBytes(value), ...eightBytes(value)],
  xor: V128_XOR,
  notAnd: (a, b) => [...b, ...a, ...V128_ANDNOT],
  rotate: (value, bits, spare) => [
    ...value, LOCAL_TEE, ...int(spare), I32_CONST, ...int(bits), ...I64X2_SHL,
    ...get(spare), I32_CONST, ...int(64 - bits), ...I64X2_SHR_U, ...V128_OR,
  ],
};

// The constants of Keccak, the function inside of sha3, computed as FIPS 202 defines them.
const ROUND_CONSTANTS = Array.from({ length: 24 }, () => 0n), ROTATIONS = Array.from({ length: 25 }, () => 0);
for (let bit = 0, register = 1; bit < 24 * 7; bit += 1) {
  if (register & 1) ROUND_CONSTANTS[Math.floor(bit / 7)] |= 1n << BigInt(2 ** (bit % 7) - 1);
  register = (register << 1) ^ ((register >> 7) * 0x171);
}
for (let step = 1, x = 1, y = 0; step <= 24; step += 1) {
  ROTATIONS[x + 5 * y] = (step * (step + 1) / 2) % 64;
  [x, y] = [y, (2 * x + 3 * y) % 5];
}
const FIVE = [0, 1, 2, 3, 4];

/** The instructions for one round of Keccak, as a list of steps. */
function round({ xor, notAnd, rotate, constant, state, moved, parity, effect, spare }, number) {
  const all = (...values) => values.flatMap((value, index) => (index === 0 ? value : [...value, ...xor]));
  return [
    // theta
    ...FIVE.map(x => [...all(...FIVE.map(y => get(state[x + 5 * y]))), ...set(parity[x])]),
    ...FIVE.map(x => [
      ...all(get(parity[(x + 4) % 5]), rotate(get(parity[(x + 1) % 5]), 1, spare)), ...set(effect[x]),
    ]),
    // rho and pi
    ...state.map((local, index) => {
      const x = index % 5, y = Math.floor(index / 5), value = all(get(local), get(effect[x]));
      return [
        ...(index === 0 ? value : rotate(value, ROTATIONS[index], spare)), ...set(moved[y + 5 * ((2 * x + 3 * y) % 5)]),
      ];
    }),
    // chi and iota
    ...state.map((local, index) => {
      const x = index % 5, at = column => get(moved[index - x + (column % 5)]);
      return [
        ...all(at(x), notAnd(at(x + 1), at(x + 2)), ...(index === 0 ? [constant(ROUND_CONSTANTS[number])] : [])),
        ...set(local),
      ];
    }),
  ];
}

/**
 * A program whose function `search` returns the first good nonce, or -1 after enough tries.
 * Its loop makes the tries of all `kinds` at once: their steps take turns, so that a processor
 * can work on several of them at the same time.
 */
function build(kinds) {
  const types = [], local = type => PARAMETERS.length + types.push(type) - 1;
  let tries = 0;
  const lanes = kinds.map(kind => {
    const locals = count => Array.from({ length: count }, () => local(kind.type)), first = tries;
    tries += kind.tries;
    return {
      ...kind, first, hash: locals(4), state: locals(25), moved: locals(25), parity: locals(5), effect: locals(5),
      spare: local(kind.type),
    };
  });
  const code = [
    ...lanes.flatMap(({ copies, hash }) => (
      hash.flatMap((word, index) => [...get(HASH + index), ...copies, ...set(word)])
    )),
    LOOP, NO_RESULT,
    // The 40 bytes, then what ends every message: a 6, zeros, and the last bit of the block.
    ...lanes.flatMap(({ first, nonces, constant, hash, state }) => {
      const zero = constant(0n), message = [nonces(first), ...hash.map(get), constant(6n)];
      message[16] = constant(1n << 63n);
      return state.flatMap((word, index) => [...(message[index] ?? zero), ...set(word)]);
    }),
    ...ROUND_CONSTANTS.flatMap((_, number) => {
      const steps = lanes.map(lane => round(lane, number));
      return steps[0].flatMap((_step, index) => steps.flatMap(list => list[index]));
    }),
    ...lanes.flatMap(({ first, tries: count, result, state }) => Array.from({ length: count }, (_, index) => [
      ...get(state[0]), ...result(index), ...get(TARGET), I64_GE_U,
      IF, NO_RESULT, ...get(START), I64_CONST, ...int(first + index), I64_ADD, RETURN, END,
    ]).flat()),
    ...get(START), I64_CONST, ...int(tries), I64_ADD, ...set(START),
    ...get(TRIES), I32_CONST, ...int(tries), I32_SUB, LOCAL_TEE, TRIES, I32_CONST, 0, I32_GT_S, BR_IF, 0,
    END,
    I64_CONST, ...int(-1),
    END,
  ];
  const body = [...int(types.length), ...types.flatMap(type => [1, type]), ...code];
  const section = (id, bytes) => [id, ...int(bytes.length), ...bytes];
  return Uint8Array.from([
    0, ...Buffer.from('asm'), 1, 0, 0, 0,
    ...section(1, [1, 0x60, PARAMETERS.length, ...PARAMETERS, 1, I64]), // the type of the function
    ...section(3, [1, 0]), // one function with this type
    ...section(7, [1, 6, ...Buffer.from('search'), 0, 0]), // its name
    ...section(10, [1, ...int(body.length), ...body]),
  ]);
}

/**
 * The fastest program for this processor. ARM has enough registers for vectors and ordinary
 * numbers at once. Some virtual machines hide the vectors of their processor.
 */
export function searchProgram(processor = process.arch) {
  const program = build(processor === 'arm64' ? [PAIR, SINGLE] : [PAIR]);
  return WebAssembly.validate(program) ? program : build([SINGLE]);
}
