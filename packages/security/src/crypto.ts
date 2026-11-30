import { fromHex, toHex, utf8, type Bytes } from './hash.ts';

/**
 * AUTH-004: authentication profiles are encrypted at rest with AES-256-GCM.
 * The additional authenticated data binds a ciphertext to one repository,
 * environment and profile, so a blob copied to another row fails to decrypt.
 */
export interface EncryptedBlob {
  v: 1;
  keyVersion: string;
  iv: string;
  ciphertext: string;
}

export const profileAad = (repository: string, environment: string, profileId: string) =>
  [repository, environment, profileId].join('|');

async function importKey(keyHex: string): Promise<CryptoKey> {
  const raw = fromHex(keyHex);
  if (raw.length !== 32) throw new Error('profile encryption key must be 32 bytes (64 hex characters)');
  return crypto.subtle.importKey('raw', raw as Bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptBlob(keyHex: string, keyVersion: string, aad: string, plaintext: string): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as Bytes, additionalData: utf8(aad) as Bytes },
    await importKey(keyHex),
    utf8(plaintext) as Bytes,
  );
  return { v: 1, keyVersion, iv: toHex(iv), ciphertext: toHex(ct) };
}

export async function decryptBlob(keyHex: string, aad: string, blob: EncryptedBlob): Promise<string> {
  if (blob.v !== 1) throw new Error('unsupported blob version');
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromHex(blob.iv) as Bytes, additionalData: utf8(aad) as Bytes },
    await importKey(keyHex),
    fromHex(blob.ciphertext) as Bytes,
  );
  return new TextDecoder().decode(pt);
}

export const generateKeyHex = (): string => toHex(crypto.getRandomValues(new Uint8Array(32)));
