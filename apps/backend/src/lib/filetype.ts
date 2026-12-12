import fs from 'node:fs/promises';

/**
 * Vérifie que le contenu réel d'un fichier correspond au type déclaré (signatures binaires).
 * Empêche le dépôt d'un exécutable ou d'un script renommé en .pdf ou .jpg.
 */
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  // Formats Office récents = archives ZIP ; anciens = conteneur OLE
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': (b) => b[0] === 0x50 && b[1] === 0x4b,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': (b) => b[0] === 0x50 && b[1] === 0x4b,
  'application/msword': (b) => b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])),
  'application/vnd.ms-excel': (b) => b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])),
  // Texte : pas d'octet nul ni de balise exécutable
  'text/plain': (b) => !b.includes(0) && !/<script|<\?php|<html/i.test(b.toString('latin1')),
  'text/csv': (b) => !b.includes(0) && !/<script|<\?php|<html/i.test(b.toString('latin1')),
};

export async function contentMatchesType(filePath: string, mimeType: string) {
  const check = SIGNATURES[mimeType];
  if (!check) return false;
  const fh = await fs.open(filePath, 'r');
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(4096), 0, 4096, 0);
    return bytesRead > 0 && check(buffer.subarray(0, bytesRead));
  } finally { await fh.close(); }
}
