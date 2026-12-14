// The Content-Security-Policy in public/_headers is enforced: a script written inside a page runs only if its
// SHA-256 is listed. These tests fail when a page gains an inline script or handler the policy doesn't allow.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const pages = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? pages(p) : p.endsWith('.html') ? [p] : [];
});
const headers = readFileSync('public/_headers', 'utf8');
const csp = headers.match(/^\s*Content-Security-Policy: (default-src .*)$/m)?.[1] ?? '';
const directive = (name: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(name + ' ')) ?? '';

describe('content security policy', () => {
  it('is enforced, not only reported', () => {
    expect(csp).toContain("default-src 'self'");
    expect(headers).not.toMatch(/Content-Security-Policy-Report-Only/);
  });

  it("never allows inline scripts in general, eval, or plugins", () => {
    expect(directive('script-src')).not.toContain("'unsafe-inline'");
    expect(directive('script-src')).not.toContain("'unsafe-eval'");
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
  });

  it('lists the hash of every script written inside a page', () => {
    const missing = new Set<string>();
    for (const file of pages('public')) {
      const html = readFileSync(file, 'utf8');
      for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (m[1].includes('ld+json')) continue;   // data, never run
        const hash = `'sha256-${createHash('sha256').update(m[2]).digest('base64')}'`;
        if (!directive('script-src').includes(hash)) missing.add(`${file}: ${hash}`);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('no page uses inline event handlers or javascript: links (the policy would block them)', () => {
    const found = pages('public').filter((f) => /\son[a-z]+\s*=\s*["']|href\s*=\s*["']javascript:/i.test(readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });
});
