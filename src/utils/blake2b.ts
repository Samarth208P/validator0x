// BLAKE2b (RFC 7693), unkeyed, with 64-bit words held as little-endian pairs of 32-bit halves.
const IV = Uint32Array.from([
    0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
    0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);
const SIGMA = Uint8Array.from([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
    11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4,
    7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8,
    9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13,
    2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9,
    12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11,
    13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10,
    6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5,
    10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0,
]);
const v = new Uint32Array(32);
const m = new Uint32Array(32);

// v[a] += v[b] + m[x] for the 64-bit word at 32-bit index a.
function add(a: number, b: number, x: number): void {
    const lo = v[a] + v[b] + m[x];
    v[a + 1] = v[a + 1] + v[b + 1] + m[x + 1] + Math.floor(lo / 0x100000000);
    v[a] = lo;
}
function addWords(a: number, b: number): void {
    const lo = v[a] + v[b];
    v[a + 1] = v[a + 1] + v[b + 1] + (lo > 0xffffffff ? 1 : 0);
    v[a] = lo;
}
// v[d] = rotr64(v[d] ^ v[s], n) for 0 < n < 32, or n = 32.
function xorRotate(d: number, s: number, n: number): void {
    const lo = v[d] ^ v[s];
    const hi = v[d + 1] ^ v[s + 1];
    if (n === 32) {
        v[d] = hi;
        v[d + 1] = lo;
    } else {
        v[d] = (lo >>> n) | (hi << (32 - n));
        v[d + 1] = (hi >>> n) | (lo << (32 - n));
    }
}
function mix(a: number, b: number, c: number, d: number, x: number, y: number): void {
    add(a, b, x);
    xorRotate(d, a, 32);
    addWords(c, d);
    xorRotate(b, c, 24);
    add(a, b, y);
    xorRotate(d, a, 16);
    addWords(c, d);
    // Rotating right by 63 is rotating left by 1.
    const lo = v[b] ^ v[c];
    const hi = v[b + 1] ^ v[c + 1];
    v[b] = (lo << 1) | (hi >>> 31);
    v[b + 1] = (hi << 1) | (lo >>> 31);
}

function compress(h: Uint32Array, block: Uint8Array, offset: number, counter: number, last: boolean): void {
    v.set(h);
    v.set(IV, 16);
    v[24] ^= counter >>> 0;
    v[25] ^= Math.floor(counter / 0x100000000);
    if (last) {
        v[28] = ~v[28];
        v[29] = ~v[29];
    }
    for (let i = 0; i < 32; i++) {
        const j = offset + i * 4;
        m[i] = block[j] | (block[j + 1] << 8) | (block[j + 2] << 16) | (block[j + 3] << 24);
    }
    for (let round = 0; round < 12; round++) {
        const s = (round % 10) * 16;
        mix(0, 8, 16, 24, SIGMA[s] * 2, SIGMA[s + 1] * 2);
        mix(2, 10, 18, 26, SIGMA[s + 2] * 2, SIGMA[s + 3] * 2);
        mix(4, 12, 20, 28, SIGMA[s + 4] * 2, SIGMA[s + 5] * 2);
        mix(6, 14, 22, 30, SIGMA[s + 6] * 2, SIGMA[s + 7] * 2);
        mix(0, 10, 20, 30, SIGMA[s + 8] * 2, SIGMA[s + 9] * 2);
        mix(2, 12, 22, 24, SIGMA[s + 10] * 2, SIGMA[s + 11] * 2);
        mix(4, 14, 16, 26, SIGMA[s + 12] * 2, SIGMA[s + 13] * 2);
        mix(6, 8, 18, 28, SIGMA[s + 14] * 2, SIGMA[s + 15] * 2);
    }
    for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
}

/** BLAKE2b digest of `data` with an output length of 1 to 64 bytes. */
export function blake2b(data: Uint8Array, outputLength: number): Uint8Array {
    if (!Number.isInteger(outputLength) || outputLength < 1 || outputLength > 64) throw new RangeError('Invalid BLAKE2b output length');
    const h = IV.slice();
    h[0] ^= 0x01010000 ^ outputLength;
    // Every full block except the last is compressed as it is read; the final block is zero-padded.
    let offset = 0;
    while (data.length - offset > 128) {
        compress(h, data, offset, offset + 128, false);
        offset += 128;
    }
    const tail = new Uint8Array(128);
    tail.set(data.subarray(offset));
    compress(h, tail, 0, data.length, true);
    const out = new Uint8Array(outputLength);
    for (let i = 0; i < outputLength; i++) out[i] = h[i >> 2] >>> (8 * (i & 3));
    return out;
}
