import type { AuthUser } from './tokens.js';
declare global {
  namespace Express {
    interface Request { user?: AuthUser }
  }
}
export {};
