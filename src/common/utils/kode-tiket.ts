import { randomInt } from 'crypto';

/** Alphabet tanpa karakter mudah tertukar (0/O, 1/I/L) untuk kode tampilan. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const KODE_TIKET_PREFIX = 'IGATE-';
const KODE_UNDANGAN_PREFIX = 'UND-';
export const KODE_TIKET_LENGTH = 6;

function randomCode(length = KODE_TIKET_LENGTH): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Kode unik tampilan per tiket (opsi 2): `IGATE-XXXXXX` — acak, bukan rahasia
 * (rahasia check-in tetap qrToken). Dipanggil dengan retry unique-violation di pemanggil.
 */
export function generateKodeTiket(): string {
  return `${KODE_TIKET_PREFIX}${randomCode()}`;
}

/** Kode unik tampilan per tiket tamu undangan: `UND-XXXXXX`. */
export function generateKodeUndangan(): string {
  return `${KODE_UNDANGAN_PREFIX}${randomCode()}`;
}
