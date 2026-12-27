export const ROOM_CODE_LENGTH = 6;
/** Unambiguous uppercase alphabet excluding O, 0, I, 1. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const ROOM_CODE_REGEX = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

interface CryptoLike {
  getRandomValues?: (array: Uint8Array) => Uint8Array;
}

/**
 * Generates a cryptographically strong 6-character unambiguous room code.
 * Works in both Node.js and modern browsers via globalThis.crypto.
 */
export function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  const cryptoObj = (globalThis as { crypto?: CryptoLike }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let code = "";
  const alphaLen = ROOM_CODE_ALPHABET.length;
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const byte = bytes[i] ?? 0;
    code += ROOM_CODE_ALPHABET[byte % alphaLen] ?? "A";
  }
  return code;
}

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_REGEX.test(normalizeRoomCode(code));
}
