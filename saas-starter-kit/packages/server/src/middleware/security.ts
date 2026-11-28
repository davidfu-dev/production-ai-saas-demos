import type { RequestHandler } from 'express';

export function securityHeaders(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  };
}

export interface SlidingWindowOptions {
  windowMs: number;
  max: number;
  message: string;
}

export function createSlidingWindowLimiter({ windowMs, max, message }: SlidingWindowOptions): RequestHandler {
  const hits = new Map<string, number[]>();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [ip, timestamps] of hits) {
        const active = timestamps.filter(timestamp => timestamp > now - windowMs);
        if (active.length) hits.set(ip, active);
        else hits.delete(ip);
      }
      if (hits.size > 5000) hits.delete(hits.keys().next().value!);
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const active = (hits.get(ip) || []).filter(timestamp => timestamp > now - windowMs);
    if (active.length >= max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((active[0]! + windowMs - now) / 1000))));
      res.status(429).json({ error: message });
      return;
    }
    active.push(now);
    hits.set(ip, active);
    next();
  };
}

export function redactSecrets(value: string): string {
  return value
    .replace(/sk_(?:test|live)_[A-Za-z0-9]+/g, '[REDACTED]')
    .replace(/whsec_[A-Za-z0-9]+/g, '[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
}
