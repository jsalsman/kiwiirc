import { createExecutionContext } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { Preview } from '../src/index.js';

const PAGE = 'https://example.com/post';
let limit;

beforeEach(() => {
    limit = vi.fn(async () => ({ success: true }));
});
afterEach(() => {
    vi.restoreAllMocks();
});

const html = (body, type = 'text/html; charset=utf-8', init = {}) => () => new Response(body, {
    ...init,
    headers: { 'Content-Type': type, ...init.headers },
});
const redirect = (to, status = 302) => () => new Response('moved', { status, headers: { Location: to } });

// pages is a map of URL to a function returning the response
function mockPages(pages) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        if (!pages[url]) {
            throw new Error(`unexpected fetch of ${url}`);
        }
        return pages[url](init);
    });
}

async function preview(target = PAGE, { headers, vars, method, path = '/preview' } = {}) {
    const url = `https://preview.example.net${path}?url=${encodeURIComponent(target)}`;
    const response = await worker.fetch(
        new Request(url, { method, headers: { 'CF-Connecting-IP': '192.0.2.1', ...headers } }),
        { ...env, ALLOWED_ORIGINS: '', RATE_LIMITER: { limit }, ...vars },
        { exports: { Preview: new Preview(createExecutionContext(), env) } },
    );
    return { response, status: response.status, headers: response.headers, body: await response.json() };
}

describe('metadata', () => {
    it('returns the title and allowlisted tags only', async () => {
        mockPages({
            [PAGE]: html(`<!doctype html><html><head>
                <title> Page &amp;
                    title &#x1F600;</title>
                <meta property="og:title" content="OG &quot;title&quot; &eacute;">
                <meta name="OG:Site_Name" content="Site">
                <meta name="description" content="About">
                <meta name="twitter:card" content="summary">
                <meta property="og:image" content="/a.png?x=1&amp;y=2">
                <meta name="csrf-token" content="secret">
                <meta name="title" content="secret">
                <meta name="constructor" content="secret">
                </head><body>secret <meta name="twitter:title" content="late"></body></html>`),
        });
        const { status, headers, body } = await preview();
        expect(status).toBe(200);
        expect(body).toEqual({
            url: PAGE,
            title: 'Page & title 😀',
            meta: {
                'og:title': 'OG "title" é',
                'og:site_name': 'Site',
                'description': 'About',
                'twitter:card': 'summary',
                'og:image': '/a.png?x=1&y=2',
            },
        });
        expect(headers.get('Cache-Control')).toBe('public, max-age=86400');
        expect(headers.get('Content-Type')).toContain('application/json');
    });

    it('keeps the first non-empty duplicate', async () => {
        mockPages({
            [PAGE]: html(`<title>One</title><title>Two</title>
                <meta property="og:title" content=" "><meta property="og:title" content="First">
                <meta property="og:title" content="Second">`),
        });
        const { body } = await preview();
        expect(body.title).toBe('One');
        expect(body.meta).toEqual({ 'og:title': 'First' });
    });

    it('returns an empty title for a page with no metadata', async () => {
        mockPages({ [PAGE]: html('<p>hi') });
        const { status, body } = await preview();
        expect(status).toBe(200);
        expect(body).toEqual({ url: PAGE, title: '', meta: {} });
    });

    it('limits the length of text without splitting characters', async () => {
        mockPages({ [PAGE]: html(`<title>a${'😀'.repeat(5000)}</title>`) });
        const { body } = await preview();
        expect(body.title).toBe(`a${'😀'.repeat(149)}`);
    });

    it.each([
        'javascript:alert(1)', 'data:image/png;base64,AAAA', 'http://192.168.1.1/a.png',
        '//localhost/a.png', 'http://[::1]/a.png', `https://example.com/${'a'.repeat(3000)}`,
    ])('drops image %s', async (src) => {
        mockPages({ [PAGE]: html(`<title>a</title><meta property="og:image" content="${src}">`) });
        expect((await preview()).body.meta).toEqual({});
    });

    const sjis = new Uint8Array([0x93, 0xfa, 0x96, 0x7b]); // 日本
    const join = (...parts) => new Blob(parts);
    it.each([
        ['the header', 'text/html; charset=Shift_JIS', ''],
        ['a meta tag', 'text/html', '<meta charset="shift_jis">'],
        ['a http-equiv tag', 'text/html', '<meta http-equiv=Content-Type content="text/html; charset=shift_jis">'],
    ])('decodes the charset given by %s', async (_, type, tag) => {
        mockPages({ [PAGE]: html(join(tag, '<title>', sjis, '</title>'), type) });
        expect((await preview()).body.title).toBe('日本');
    });

    it.each(['text/html', 'text/html; charset=nonsense', 'text/html; charset=utf-16'])(
        'falls back to UTF-8 for %s', async (type) => {
            mockPages({ [PAGE]: html('<meta charset="what"><title>日本</title>', type) });
            expect((await preview()).body.title).toBe('日本');
        });
});

describe('fetching', () => {
    it('sends no details about the reader', async () => {
        const fetch = mockPages({ [PAGE]: html('<title>a</title>') });
        await preview(`${PAGE}#frag`, { headers: { 'Cookie': 'a=b', 'Referer': 'https://kiwi.example/', 'User-Agent': 'x' } });
        expect(fetch.mock.calls[0][0]).toBe(PAGE);
        expect(Object.keys(fetch.mock.calls[0][1].headers)).toEqual(['Accept', 'User-Agent']);
        expect(fetch.mock.calls[0][1].headers['User-Agent']).not.toBe('x');
    });

    it('follows redirects and returns the final URL', async () => {
        mockPages({
            'https://example.com/post': redirect('/2', 301),
            'https://example.com/2': redirect('https://www.example.org/3', 307),
            'https://www.example.org/3': html('<title>a</title>'),
        });
        expect((await preview()).body.url).toBe('https://www.example.org/3');
    });

    it.each([
        'http://127.0.0.1/', 'http://[fe80::1]/', '//localhost/', 'file:///etc/passwd',
        'https://u:p@example.com/', 'https://preview.example.net/preview?url=x',
    ])('refuses a redirect to %s', async (to) => {
        const fetch = mockPages({ [PAGE]: redirect(to) });
        expect((await preview()).status).toBe(400);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('limits the number of redirects', async () => {
        const fetch = mockPages({ [PAGE]: redirect(PAGE) });
        const { status, body } = await preview();
        expect([status, body]).toEqual([502, { error: 'Too many redirects' }]);
        expect(fetch).toHaveBeenCalledTimes(6);
    });

    it('refuses to fetch itself', async () => {
        const fetch = mockPages({});
        expect((await preview('https://preview.example.net/preview?url=x')).status).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        ['text/plain', 415], ['image/png', 415], ['application/json', 415], ['text/htmlx', 415],
        ['TEXT/HTML', 200], ['application/xhtml+xml; charset=utf-8', 200],
    ])('handles a page of type %s with %i', async (type, expected) => {
        mockPages({ [PAGE]: html('<title>a</title>', type) });
        expect((await preview()).status).toBe(expected);
    });

    it('caches failures for less time', async () => {
        mockPages({ [PAGE]: html('<title>Not found</title>', 'text/html', { status: 404 }) });
        const { status, headers, body } = await preview();
        expect([status, body]).toEqual([502, { error: 'The page returned HTTP 404' }]);
        expect(headers.get('Cache-Control')).toBe('public, max-age=300');
    });

    it('hides the details of network errors', async () => {
        mockPages({});
        expect((await preview()).body).toEqual({ error: 'The page could not be fetched' });
    });

    const endless = (first, chunk, state) => () => new Response(new ReadableStream({
        start: (c) => c.enqueue(new TextEncoder().encode(first)),
        pull: (c) => {
            state.sent += chunk.length;
            c.enqueue(chunk);
        },
        cancel: () => {
            state.cancelled = true;
        },
    }), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    const filler = new Uint8Array(65536).fill(32);

    it('stops reading at the end of the head', async () => {
        const state = { sent: 0 };
        mockPages({ [PAGE]: endless('<head><title>a</title></head>', filler, state) });
        expect((await preview()).body.title).toBe('a');
        expect(state.sent).toBeLessThan(65536 * 4);
        await vi.waitFor(() => expect(state.cancelled).toBe(true));
    });

    it('does not wait for more once the head has ended', async () => {
        mockPages({
            [PAGE]: () => new Response(new ReadableStream({
                start: (c) => c.enqueue(new TextEncoder().encode('<title>a</title><body>')),
            }), { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
        });
        expect((await preview()).body.title).toBe('a');
    }, 2000);

    it('accepts a response with no body', async () => {
        mockPages({ [PAGE]: html(null) });
        expect((await preview()).body).toEqual({ url: PAGE, title: '', meta: {} });
    });

    it('stops reading at the size limit', async () => {
        const state = { sent: 0 };
        mockPages({ [PAGE]: endless('<head><title>a</title>', filler, state) });
        expect((await preview()).body.title).toBe('a');
        expect(state.sent).toBeLessThan(65536 * 20);
        await vi.waitFor(() => expect(state.cancelled).toBe(true));
    });

    it.each([
        ['to respond', ({ signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason));
        })],
        ['to send its first byte', () => new Response(new ReadableStream({}), {
            headers: { 'Content-Type': 'text/html' },
        })],
        ['part way through', () => new Response(new ReadableStream({
            start: (c) => c.enqueue(new TextEncoder().encode('<head><title>a</title>')),
        }), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })],
    ])('times out when a page is too slow %s', async (_, page) => {
        vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
            const controller = new AbortController();
            setTimeout(() => controller.abort(new Error('timeout')), 50);
            return controller.signal;
        });
        mockPages({ [PAGE]: page });
        expect((await preview()).status).toBe(504);
    });
});

describe('access', () => {
    it('allows any origin by default', async () => {
        mockPages({ [PAGE]: html('<title>a</title>') });
        const { headers } = await preview(PAGE, { headers: { Origin: 'https://any.example' } });
        expect(headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(headers.get('Vary')).toBeNull();
    });

    it('sends the CORS header with errors', async () => {
        expect((await preview('x')).headers.get('Access-Control-Allow-Origin')).toBe('*');
    });

    it('can be restricted to listed origins', async () => {
        const fetch = mockPages({ [PAGE]: html('<title>a</title>') });
        const vars = { ALLOWED_ORIGINS: 'https://a.example, https://b.example' };
        const from = (Origin) => preview(PAGE, { vars, headers: Origin && { Origin } });

        const listed = await from('https://b.example');
        expect(listed.status).toBe(200);
        expect(listed.headers.get('Access-Control-Allow-Origin')).toBe('https://b.example');
        expect(listed.headers.get('Vary')).toBe('Origin');

        const sameOrigin = await from(undefined);
        expect(sameOrigin.status).toBe(200);
        expect(sameOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expect(sameOrigin.headers.get('Vary')).toBe('Origin');

        fetch.mockClear();
        const other = await from('https://evil.example');
        expect(other.status).toBe(403);
        expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expect(other.headers.get('Cache-Control')).toBe('no-store');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('limits requests by client', async () => {
        const fetch = mockPages({});
        limit.mockResolvedValue({ success: false });
        const { status, headers } = await preview();
        expect(status).toBe(429);
        expect(headers.get('Cache-Control')).toBe('no-store');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        ['192.0.2.1', '192.0.2.1'],
        ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
        ['2001:db8:1:2::1', '2001:db8:1:2'],
        ['2001:db8::1', '2001:db8:0:0'],
        ['::1', '0:0:0:0'],
    ])('keys the limit for %s as %s', async (ip, key) => {
        mockPages({ [PAGE]: html('') });
        await preview(PAGE, { headers: { 'CF-Connecting-IP': ip } });
        expect(limit).toHaveBeenCalledWith({ key });
    });

    it('has a working limiter in the real configuration', async () => {
        mockPages({ [PAGE]: html('') });
        const statuses = [];
        for (let i = 0; i < 122; i++) {
            statuses.push((await preview(PAGE, { vars: { RATE_LIMITER: env.RATE_LIMITER } })).status);
        }
        expect(statuses[0]).toBe(200);
        expect(statuses.at(-1)).toBe(429);
    });

    it('works through the real entrypoints', async () => {
        mockPages({ [PAGE]: html('<title>a</title>') });
        const response = await exports.default.fetch(`https://preview.example.net/preview?url=${PAGE}`);
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(await response.json()).toEqual({ url: PAGE, title: 'a', meta: {} });
    });

    it('rejects other paths and methods', async () => {
        expect((await preview(PAGE, { path: '/other' })).status).toBe(404);
        expect((await preview(PAGE, { method: 'POST' })).status).toBe(405);
    });
});
