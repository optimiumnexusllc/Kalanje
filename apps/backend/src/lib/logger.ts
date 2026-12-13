import { config } from '../config.js';

/** Journal structuré (JSON, une ligne par événement) : lisible par `kalanjectl logs` et les collecteurs. */
export const log = (level: string, msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, node: config.nodeId, ...extra }));
