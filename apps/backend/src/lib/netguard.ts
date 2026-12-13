import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config.js';

/*
 * Protection contre la falsification de requêtes côté serveur (SSRF).
 * Les URL de passerelles (paiement, SMS, Signal…) sont saisies par les administrateurs d'établissement :
 * elles ne doivent jamais permettre d'atteindre la base de données, les conteneurs internes, l'API de
 * métadonnées d'un hébergeur ou le serveur lui-même. Les adresses privées ne sont admises que pour les
 * équipements du réseau de l'école (téléphone Android, passerelle Signal) et uniquement sur une instance locale.
 */
export class BlockedUrlError extends Error {}

const INTERNAL_HOSTS = new Set(['localhost', 'db', 'api', 'web', 'admin', 'caddy', 'postgres', 'metadata.google.internal']);

function ipKind(ip: string): 'public' | 'private' | 'forbidden' {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 127 || a === 0 || (a === 169 && b === 254) || a >= 224 || (a === 100 && b >= 64 && b <= 127)) return 'forbidden';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
    return 'public';
  }
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::' || v.startsWith('fe80') || v.startsWith('ff')) return 'forbidden';
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipKind(mapped[1]);
  if (v.startsWith('fc') || v.startsWith('fd')) return 'private';
  return 'public';
}

/** Vérifie une URL sortante : schéma http(s), hôte résolu vers des adresses autorisées. */
export async function assertSafeUrl(raw: string, opts: { allowPrivate?: boolean } = {}) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BlockedUrlError('URL invalide'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new BlockedUrlError('Seules les URL http(s) sont acceptées');
  if (u.username || u.password) throw new BlockedUrlError('Identifiants interdits dans l’URL');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (INTERNAL_HOSTS.has(host) || host.endsWith('.internal') || host.endsWith('.localhost')) throw new BlockedUrlError('Adresse interne refusée');
  const allowPrivate = !!opts.allowPrivate && config.nodeRole === 'edge';
  let ips: string[];
  if (net.isIP(host)) ips = [host];
  else {
    try { ips = (await dns.lookup(host, { all: true })).map((a) => a.address); } catch { return; /* résolution impossible : la requête échouera d'elle-même */ }
  }
  for (const ip of ips) {
    const k = ipKind(ip);
    if (k === 'forbidden' || (k === 'private' && !allowPrivate)) throw new BlockedUrlError(`Adresse ${k === 'private' ? 'privée' : 'interne'} refusée (${host})`);
  }
}

/** Fetch durci : contrôle de l'adresse et aucune redirection suivie (une redirection pourrait viser le réseau interne). */
export async function guardedFetch(url: string, init: RequestInit, opts: { allowPrivate?: boolean } = {}, impl: (u: string, i?: RequestInit) => Promise<Response> = fetch) {
  await assertSafeUrl(url, opts);
  return impl(url, { ...init, redirect: 'manual' });
}
