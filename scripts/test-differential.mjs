import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { blake2b as nobleBlake2b } from '@noble/hashes/blake2.js';
import { base58, base58xrp, bech32, bech32m } from '@scure/base';
import { validateAddress, detectBlockchain, addChecksum, COSMOS_CHAINS } from '../dist/index.mjs';

// Test the internal primitives independently without adding public API surface.
async function sourceModule(name) {
    const source = readFileSync(new URL(`../src/utils/${name}.ts`, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext } });
    return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
}
const { keccak256 } = await sourceModule('keccak256');
const { sha256 } = await sourceModule('sha256');
const { encodeBase58, decodeBase58 } = await sourceModule('base58');
const { decodeBech32 } = await sourceModule('bech32');
const { blake2b } = await sourceModule('blake2b');
let checks = 0;
function equal(actual, expected, message) { assert.deepEqual(actual, expected, message); checks++; }
function bytes(length, seed = 0) { return Uint8Array.from({ length }, (_, i) => (i * 71 + seed * 37) & 255); }
function sha(data) { return createHash('sha256').update(data).digest(); }
function checked(data) { return base58.encode(Uint8Array.from([...data, ...sha(sha(data)).subarray(0, 4)])); }

// Exercise HRP expansion, the last separator, and the six checksum words independently of chain syntax.
for (const hrp of ['a', 'a1z', '?~', 'a'.repeat(83)]) {
    for (const length of new Set([0, 1, 32, 90 - hrp.length - 7])) {
        if (hrp.length + 7 + length > 90) continue;
        const data = Array.from({ length }, (_, i) => (i * 13 + length) & 31);
        for (const [encoding, codec] of [['bech32', bech32], ['bech32m', bech32m]]) {
            const encoded = codec.encode(hrp, data);
            equal(decodeBech32(encoded.toUpperCase()), { hrp, data, encoding }, `${encoding} HRP and payload`);
            const mutation = encoded.slice(0, -1) + (encoded.endsWith('q') ? 'p' : 'q');
            equal(decodeBech32(mutation), null, `${encoding} checksum mutation`);
        }
    }
}

for (let length = 0; length <= 300; length++) {
    const input = bytes(length);
    equal(Buffer.from(sha256(input)), sha(input), `SHA-256 length ${length}`);
    const text = 'a'.repeat(length);
    equal(keccak256(text), Buffer.from(keccak_256(new TextEncoder().encode(text))).toString('hex'), `Keccak length ${length}`);
    equal(encodeBase58(input), base58.encode(input), `Base58 encoding length ${length}`);
    equal(decodeBase58(base58.encode(input)), input, `Base58 decoding length ${length}`);
}
for (const text of ['é', '中文', '🙂', '\ud800', '🙂'.repeat(100)]) {
    equal(keccak256(text), Buffer.from(keccak_256(new TextEncoder().encode(text))).toString('hex'), 'Keccak UTF-8');
}
for (let seed = 0; seed < 100; seed++) {
    const lower = Buffer.from(bytes(20, seed)).toString('hex');
    const hash = Buffer.from(keccak_256(new TextEncoder().encode(lower))).toString('hex');
    const checksum = '0x' + [...lower].map((c, i) => parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c).join('');
    equal(addChecksum('0x' + lower, 'ethereum'), checksum, 'EIP-55 independent checksum');
    equal(validateAddress(checksum, 'ethereum', { strict: true }).valid, true, 'EIP-55 strict');
}

// EVM results against a direct reading of EIP-55. `details.checksum` reports whether the input
// equals its EIP-55 form; mixed case or strict mode additionally requires it. Mutations keep
// the length so they reach the checksum path (embedded or repeated prefixes, case flips, non-hex).
function eip55(hex) {
    const lower = hex.toLowerCase();
    const hash = Buffer.from(keccak_256(new TextEncoder().encode(lower))).toString('hex');
    return [...lower].map((c, i) => parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c).join('');
}
function referenceEvm(input, strict) {
    const hex = input.startsWith('0x') ? input.slice(2) : input;
    if (hex.length !== 40) return { valid: false, errorCode: 'INVALID_LENGTH' };
    if (!/^[0-9a-fA-F]{40}$/.test(hex)) return { valid: false, errorCode: 'INVALID_CHARACTERS' };
    if (/^0+$/.test(hex)) return { valid: false, errorCode: 'BURN_ADDRESS' };
    const checksum = hex === eip55(hex);
    const mixed = hex !== hex.toLowerCase() && hex !== hex.toUpperCase();
    return (strict || mixed) && !checksum ? { valid: false, errorCode: 'INVALID_CHECKSUM' } : { valid: true, checksum };
}
const evmSeeds = ['0x' + '0'.repeat(40), '0x' + '1'.repeat(40), '0xde709f2102306220921060314715629080e2fb77', '0x52908400098527886E0F7030069857D2E4169EE7'];
for (let seed = 0; seed < 40; seed++) {
    const hex = Buffer.from(bytes(20, seed)).toString('hex');
    evmSeeds.push('0x' + eip55(hex), '0x' + hex, '0x' + hex.toUpperCase(), eip55(hex));
}
for (const seed of evmSeeds) {
    const variants = new Set([seed]);
    for (let i = 0; i + 2 <= seed.length; i++) {
        for (const piece of ['0x', '0X', 'x0', 'zz']) variants.add(seed.slice(0, i) + piece + seed.slice(i + 2));
        const c = seed[i];
        variants.add(seed.slice(0, i) + (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()) + seed.slice(i + 1));
    }
    for (const input of variants) {
        for (const strict of [false, true]) {
            const expected = referenceEvm(input, strict);
            const actual = validateAddress(input, 'ethereum', { strict });
            const result = actual.valid ? { valid: true, checksum: actual.details?.checksum } : { valid: false, errorCode: actual.details?.errorCode };
            equal(result, expected, `EVM reference ${input} strict=${strict}`);
        }
    }
}

for (const [chain, hrp] of [['bitcoin', 'bc'], ['bitcoin', 'tb'], ['litecoin', 'ltc'], ['litecoin', 'tltc']]) {
    for (let version = 0; version <= 17; version++) {
        for (let length = 0; length <= 41; length++) {
            for (const codec of [bech32, bech32m]) {
                const address = codec.encode(hrp, [version, ...codec.toWords(bytes(length))]);
                const valid = version <= 16 && length >= 2 && length <= 40 &&
                    (version !== 0 || length === 20 || length === 32) && codec === (version === 0 ? bech32 : bech32m);
                equal(validateAddress(address, chain).valid, valid, `${chain} v${version} length ${length}`);
            }
        }
    }
}
const versions = { bitcoin: [0, 5, 111, 196], litecoin: [48, 50, 5, 111, 58, 196], dogecoin: [30, 22, 113, 196], tron: [65] };
// Both alphabets encode each leading zero byte as one copy of their first character.
for (let leadingZeros = 0; leadingZeros <= 20; leadingZeros++) {
    const payload = new Uint8Array(21);
    payload.set(bytes(20 - leadingZeros, 1), 1 + leadingZeros);
    const checksum = sha(sha(payload)).subarray(0, 4);
    const raw = Uint8Array.from([...payload, ...checksum]);
    for (const [chain, codec] of [['bitcoin', base58], ['ripple', base58xrp]]) {
        equal(validateAddress(codec.encode(raw), chain).valid, true, `${chain} with ${leadingZeros} leading account zero bytes`);
        for (let i = 0; i < checksum.length; i++) {
            const corrupted = raw.slice();
            corrupted[payload.length + i] ^= 1;
            equal(validateAddress(codec.encode(corrupted), chain).details?.errorCode, 'INVALID_CHECKSUM', `${chain} checksum byte ${i}`);
        }
    }
}
for (let version = 0; version < 256; version++) {
    const address = checked(Uint8Array.from([version, ...bytes(20, 3)]));
    for (const [chain, allowed] of Object.entries(versions)) equal(validateAddress(address, chain).valid, allowed.includes(version), `${chain} Base58 version ${version}`);
}

const prefixes = { cosmos: 'cosmos', osmosis: 'osmo', celestia: 'celestia', injective: 'inj', sei: 'sei' };
for (const chain of COSMOS_CHAINS) {
    for (let length = 0; length <= 40; length++) {
        const address = bech32.encode(prefixes[chain], bech32.toWords(bytes(length)));
        const valid = length === 20 || (length === 32 && !['celestia', 'injective'].includes(chain));
        equal(validateAddress(address, chain).valid, valid, `${chain} length ${length}`);
        equal(validateAddress(bech32m.encode(prefixes[chain], bech32.toWords(bytes(length))), chain).valid, false, 'Reject Bech32m accounts');
        if (valid) {
            equal(detectBlockchain(address), chain, 'Cosmos detection');
            equal(validateAddress(address.toUpperCase(), chain).valid, true, 'Uppercase Bech32');
            equal(validateAddress(address, chain, { network: 'testnet' }).valid, true, 'Network not encoded');
            equal(validateAddress(address.slice(0, -1) + (address.endsWith('q') ? 'p' : 'q'), chain).valid, false, 'Checksum mutation');
        }
    }
    equal(validateAddress(bech32.encode(prefixes[chain] + 'valoper', bech32.toWords(bytes(20))), chain).valid, false, 'Reject operator prefix');
}

// Valid checksums must not make structurally impossible Cardano payloads pass.
for (let type = 0; type < 16; type++) {
    for (let length = 0; length <= 60; length++) {
        const payload = bytes(length);
        if (length) payload[0] = (type << 4) | 1;
        const hrp = type >= 14 ? 'stake' : 'addr';
        const address = bech32.encode(hrp, bech32.toWords(payload), 256);
        const valid = type <= 3 ? length === 57 : [6, 7, 14, 15].includes(type) && length === 29;
        // Pointers are tested using official CIP-19 vectors and explicit malformed encodings below.
        if (type !== 4 && type !== 5) equal(validateAddress(address, 'cardano').valid, valid, `Cardano type ${type} length ${length}`);
    }
}
for (const payload of [Uint8Array.from([0x61, ...bytes(28)]), Uint8Array.from([0x60, ...bytes(28)])]) {
    const wrongHrp = payload[0] === 0x61 ? 'addr_test' : 'addr';
    equal(validateAddress(bech32.encode(wrongHrp, bech32.toWords(payload)), 'cardano').valid, false, 'Cardano network/header mismatch');
    equal(validateAddress(bech32m.encode('addr', bech32.toWords(payload)), 'cardano').valid, false, 'Cardano Bech32m');
}
// Strict ledger pointer widths: slot (32), transaction index (16), certificate index (16).
const maxSlot = [143, 255, 255, 255, 127];
const maxIndex = [131, 255, 127];
for (const [fields, valid] of [
    [[...maxSlot, ...maxIndex, ...maxIndex], true],
    [[144, 128, 128, 128, 0, 0, 0], false],
    [[0, 132, 128, 0, 0], false],
    [[0, 0, 132, 128, 0], false],
]) {
    const payload = Uint8Array.from([0x41, ...bytes(28), ...fields]);
    equal(validateAddress(bech32.encode('addr', bech32.toWords(payload)), 'cardano').valid, valid, 'Pointer field bounds');
}
for (const pointer of [[0], [0, 0], [0, 0, 0, 0], [128, 0, 0, 0], [...new Array(11).fill(255), 0, 0, 0]]) {
    const payload = Uint8Array.from([0x41, ...bytes(28), ...pointer]);
    equal(validateAddress(bech32.encode('addr', bech32.toWords(payload), 256), 'cardano').valid, false, 'Malformed pointer');
}
// BLAKE2b across block boundaries and output lengths, then Nano addresses built from @noble/hashes.
for (let length = 0; length <= 300; length++) {
    const input = bytes(length, 3);
    for (const dkLen of [1, 5, 32, 64]) {
        equal(blake2b(input, dkLen), nobleBlake2b(input, { dkLen }), `BLAKE2b length ${length} output ${dkLen}`);
    }
}
const nanoAlphabet = '13456789abcdefghijkmnopqrstuwxyz';
function nanoAddress(key, prefix = 'nano_') {
    const checksum = nobleBlake2b(key, { dkLen: 5 }).reverse();
    let value = 0n;
    for (const byte of [...key, ...checksum]) value = (value << 8n) | BigInt(byte);
    let text = '';
    for (let i = 59; i >= 0; i--) text += nanoAlphabet[Number((value >> BigInt(5 * i)) & 31n)];
    return prefix + text;
}
for (let seed = 0; seed < 64; seed++) {
    const address = nanoAddress(bytes(32, seed), seed % 2 ? 'xrb_' : 'nano_');
    equal(validateAddress(address, 'nano').valid, true, `Nano reference address ${seed}`);
    equal(detectBlockchain(address), 'nano', `Nano detection ${seed}`);
    const start = address.indexOf('_') + 2;
    for (let i = start; i < address.length; i++) {
        const next = nanoAlphabet[(nanoAlphabet.indexOf(address[i]) + 1 + (seed % 31)) % 32];
        const mutated = address.slice(0, i) + next + address.slice(i + 1);
        equal(validateAddress(mutated, 'nano').details?.errorCode, 'INVALID_CHECKSUM', `Nano mutation ${seed} at ${i}`);
    }
}
console.log(`${checks} independent cryptographic, encoding, and structure comparisons passed.`);
