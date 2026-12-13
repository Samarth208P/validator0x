import { validateAddress, validateBatch, detectBlockchain, formatAddress, isSupportedChain, SUPPORTED_CHAINS, ValidationError } from '../src';
import { NanoValidator } from '../src/validators/nano';

// Genesis account and the all-zero burn account, as published in the Nano documentation:
// https://docs.nano.org/protocol-design/ledger/ and https://docs.nano.org/integration-guides/the-basics/
const GENESIS = 'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3';
const BURN = 'nano_1111111111111111111111111111111111111111111111111111hifc8npp';
// All-ones public key, encoded independently with Python's hashlib.blake2b(digest_size=5).
const ONES = 'nano_3zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzc3yoon41';
const ALPHABET = '13456789abcdefghijkmnopqrstuwxyz';

function replaceAt(address: string, index: number): string {
    const next = ALPHABET[(ALPHABET.indexOf(address[index]) + 1) % 32];
    return address.slice(0, index) + next + address.slice(index + 1);
}

describe('Nano', () => {
    test('is a supported chain', () => {
        expect(isSupportedChain('nano')).toBe(true);
        expect(SUPPORTED_CHAINS).toContain('nano');
    });

    test.each([GENESIS, BURN, ONES])('accepts %s and its legacy xrb_ spelling', address => {
        const result = validateAddress(address, 'nano');
        expect(result).toEqual({ valid: true, blockchain: 'nano', details: { format: 'standard', checksum: true } });
        const legacy = 'xrb_' + address.slice(5);
        expect(validateAddress(legacy, 'nano')).toEqual({ valid: true, blockchain: 'nano', details: { format: 'legacy', checksum: true } });
        expect(validateAddress(' ' + address + ' ', 'nano').valid).toBe(true);
        expect(new NanoValidator().validate(address).valid).toBe(true);
    });

    test('network option does not reject Nano addresses, which encode no network', () => {
        expect(validateAddress(GENESIS, 'nano', { network: 'mainnet' }).valid).toBe(true);
        expect(validateAddress(GENESIS, 'nano').details?.network).toBeUndefined();
    });

    test('rejects every single-character change in the key or checksum', () => {
        for (let index = 6; index < GENESIS.length; index++) {
            const result = validateAddress(replaceAt(GENESIS, index), 'nano');
            expect(result.valid).toBe(false);
            expect(result.details?.errorCode).toBe(ValidationError.INVALID_CHECKSUM);
        }
    });

    test('rejects a key with padding bits set', () => {
        for (const first of ALPHABET.slice(2)) {
            const result = validateAddress('nano_' + first + GENESIS.slice(6), 'nano');
            expect(result.valid).toBe(false);
            expect(result.details?.errorCode).toBe(ValidationError.INVALID_FORMAT);
        }
    });

    test.each([
        ['nano3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3', ValidationError.INVALID_FORMAT],
        ['ban_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3', ValidationError.INVALID_FORMAT],
        ['NANO_3T6K35GI95XU6TERGT6P69CK76OGMITSA8MNIJTPXM9FKCM736XTONCUOHR3', ValidationError.INVALID_FORMAT],
        ['nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr', ValidationError.INVALID_LENGTH],
        ['nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr33', ValidationError.INVALID_LENGTH],
        ['nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuoh03', ValidationError.INVALID_CHARACTERS],
        ['nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohl3', ValidationError.INVALID_CHARACTERS],
        ['nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohv3', ValidationError.INVALID_CHARACTERS],
        ['nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuOhr3', ValidationError.INVALID_CHARACTERS],
    ])('rejects %s', (address, errorCode) => {
        const result = validateAddress(address, 'nano');
        expect(result.valid).toBe(false);
        expect(result.details?.errorCode).toBe(errorCode);
    });

    test('rejects unsafe and non-string input', () => {
        expect(validateAddress(GENESIS + '​', 'nano').details?.errorCode).toBe(ValidationError.UNSAFE_INPUT);
        expect(validateBatch([GENESIS, 42, null], 'nano').map(result => result.valid)).toEqual([true, false, false]);
    });

    test('detection names Nano alone for both prefixes', () => {
        expect(detectBlockchain(GENESIS)).toBe('nano');
        // The legacy spelling is 64 characters and also matches the NEAR named-account syntax.
        expect(detectBlockchain('xrb_' + GENESIS.slice(5))).toBe('nano');
        expect(detectBlockchain(replaceAt(GENESIS, 20))).toBeNull();
    });

    test('formats like other plain addresses', () => {
        expect(formatAddress(GENESIS, 'nano')).toBe(GENESIS);
        expect(formatAddress(GENESIS, 'nano', { shorten: true, shortenLength: 6 })).toBe('nano_3...cuohr3');
    });
});
