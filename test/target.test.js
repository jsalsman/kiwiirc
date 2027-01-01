import { describe, expect, it } from 'vitest';
import { parseTarget } from '../src/target.js';

describe('parseTarget', () => {
    it.each([
        ['https://example.com/a?b=c', 'https://example.com/a?b=c'],
        ['http://example.com:8080/', 'http://example.com:8080/'],
        ['https://bücher.example/', 'https://xn--bcher-kva.example/'],
        ['https://10.example.com/', 'https://10.example.com/'],
        ['https://localhost.example.com/', 'https://localhost.example.com/'],
    ])('accepts %s', (str, expected) => {
        expect(parseTarget(str).href).toBe(expected);
    });

    it('resolves relative URLs against the base', () => {
        expect(parseTarget('../b', 'https://example.com/a/c').href).toBe('https://example.com/b');
    });

    it.each([
        '', 'example.com', 'ftp://example.com/', 'file:///etc/passwd', 'javascript:alert(1)',
        'data:text/html,hi', 'blob:https://example.com/x',
        'https://user:pass@example.com/', 'https://user@example.com/', 'https://:pass@example.com/',
        'http://localhost/', 'http://LOCALHOST:8080/', 'http://localhost./', 'http://a.localhost/',
        'http://router/', 'http://printer.local/', 'http://metadata.google.internal/',
        // IPv4: private, loopback, link-local, unspecified and public
        'http://10.0.0.1/', 'http://172.16.0.1/', 'http://192.168.1.1/', 'http://127.0.0.1/',
        'http://169.254.169.254/latest/meta-data/', 'http://0.0.0.0/', 'http://100.64.0.1/',
        'http://8.8.8.8/',
        // IPv4 in disguise
        'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/',
        'http://0x7f.1/', 'http://127.0.0.1./', 'http://%31%32%37.0.0.1/', 'http://１２７.0.0.1/',
        'http://127。0。0。1/',
        // IPv6: loopback, unspecified, unique local, link-local, IPv4-mapped, NAT64 and public
        'http://[::1]/', 'http://[::]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/',
        'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a00:1]/',
        'http://[64:ff9b::7f00:1]/', 'http://[2606:4700:4700::1111]/',
    ])('rejects "%s"', (str) => {
        expect(() => parseTarget(str)).toThrow(expect.objectContaining({ status: 400 }));
    });
});
