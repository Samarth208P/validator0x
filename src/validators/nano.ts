import { AddressValidator } from './base';
import { ValidationResult, ValidationError } from '../types';
import { blake2b } from '../utils/blake2b';

const ALPHABET = '13456789abcdefghijkmnopqrstuwxyz';
const BODY = /^[13456789abcdefghijkmnopqrstuwxyz]{60}$/;

// Reads 5-bit characters into bytes. `skip` leading bits must be zero and are dropped.
function decode(text: string, skip: number): Uint8Array | null {
    const out = new Uint8Array((text.length * 5 - skip) / 8);
    let acc = 0;
    let bits = -skip;
    let index = 0;
    for (const char of text) {
        acc = ((acc << 5) | ALPHABET.indexOf(char)) & 0x1fff;
        bits += 5;
        if (index === 0 && bits >= 0 && acc >>> bits !== 0) return null;
        if (bits >= 8) {
            bits -= 8;
            out[index++] = acc >>> bits;
        }
    }
    return out;
}

/**
 * Nano account addresses: `nano_` (or the legacy `xrb_`) and 60 characters of Nano's Base32 alphabet,
 * encoding 4 zero padding bits, a 32-byte Ed25519 public key, and a 5-byte BLAKE2b checksum of the key
 * in reverse byte order.
 */
export class NanoValidator extends AddressValidator {
    protected validateImplementation(address: string): ValidationResult {
        const prefix = address.startsWith('nano_') ? 'nano_' : address.startsWith('xrb_') ? 'xrb_' : null;
        if (!prefix) {
            return { valid: false, error: 'Must start with nano_ or xrb_', details: { errorCode: ValidationError.INVALID_FORMAT } };
        }
        const body = address.slice(prefix.length);
        if (body.length !== 60) {
            return { valid: false, error: 'Invalid length', details: { errorCode: ValidationError.INVALID_LENGTH } };
        }
        if (!BODY.test(body)) {
            return { valid: false, error: 'Invalid Nano Base32 characters', details: { errorCode: ValidationError.INVALID_CHARACTERS } };
        }
        const key = decode(body.slice(0, 52), 4);
        if (!key) {
            return { valid: false, error: 'Invalid public key padding', details: { errorCode: ValidationError.INVALID_FORMAT } };
        }
        const checksum = decode(body.slice(52), 0) as Uint8Array;
        const expected = blake2b(key, 5);
        for (let i = 0; i < 5; i++) {
            if (checksum[i] !== expected[4 - i]) {
                return { valid: false, error: 'Invalid checksum', details: { errorCode: ValidationError.INVALID_CHECKSUM } };
            }
        }
        return { valid: true, blockchain: 'nano', details: { format: prefix === 'xrb_' ? 'legacy' : 'standard', checksum: true } };
    }
}
