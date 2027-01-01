import { decodeHTML, decodeHTMLAttribute } from 'entities';
import { PreviewError } from './error.js';
import { parseTarget } from './target.js';

// Counted after decompression
const MAX_PAGE_BYTES = 1024 * 1024;
const READ_BYTES = 64 * 1024;
const MAX_IMAGE_URL = 2048;
const MAX_TITLE = 300;
// Longest text returned for each tag. Tags which are not listed are ignored
const TEXT_LIMITS = {
    'description': 1000,
    'og:title': 300,
    'og:description': 1000,
    'og:site_name': 100,
    'twitter:card': 50,
    'twitter:title': 300,
    'twitter:description': 1000,
};
const IMAGE_TAGS = new Set([
    'og:image',
    'og:image:url',
    'og:image:secure_url',
    'twitter:image',
    'twitter:image:src',
]);

// Reads the title and allowlisted meta tags from the head of a page
export async function readMetadata(response, pageUrl, signal) {
    const meta = {};
    let rawTitle = null;
    let titleDone = false;
    let headDone = false;
    let endHead;
    const headEnd = new Promise((resolve) => {
        endHead = () => {
            headDone = true;
            resolve({ done: true });
        };
    });

    const rewriter = new HTMLRewriter()
        .on('title', {
            element() {
                // Only the first title counts
                titleDone = rawTitle !== null;
                rawTitle ??= '';
            },
            text({ text }) {
                // Handlers see HTML source, so leave room for entities to shrink when decoded
                if (!titleDone && rawTitle.length < MAX_TITLE * 10) {
                    rawTitle += text;
                }
            },
        })
        .on('meta', {
            element(el) {
                const name = (el.getAttribute('property') || el.getAttribute('name') || '')
                    .trim()
                    .toLowerCase();
                const isKnown = Object.hasOwn(TEXT_LIMITS, name) || IMAGE_TAGS.has(name);
                if (!isKnown || meta[name]) {
                    return;
                }

                const raw = el.getAttribute('content') || '';
                const value = IMAGE_TAGS.has(name)
                    ? cleanImage(raw, pageUrl)
                    : cleanText(decodeHTMLAttribute, raw, TEXT_LIMITS[name]);
                if (value) {
                    meta[name] = value;
                }
            },
        })
        .on('head', {
            element(el) {
                el.onEndTag(endHead);
            },
        })
        .on('body', {
            element: endHead,
        });

    const aborted = new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const source = await Promise.race([withCharset(response), aborted]);
    const reader = rewriter.transform(source).body?.getReader({ mode: 'byob' });

    // The rewriter's output is the unmodified page. It is only read to drive the parser and to
    // count bytes, then thrown away. Reading large pieces at a time uses far less CPU, and waiting
    // for headEnd too means that a slow page isn't held up until a piece is full
    try {
        for (let bytes = 0; reader && !headDone && bytes < MAX_PAGE_BYTES;) {
            const { done, value } = await Promise.race([
                reader.readAtLeast(READ_BYTES, new Uint8Array(READ_BYTES)),
                aborted,
                headEnd,
            ]);
            if (done) {
                break;
            }
            bytes += value.byteLength;
        }
    } finally {
        // Not awaited, as a stalled page could hold this up
        reader?.cancel().catch(() => {});
    }

    return {
        url: pageUrl.href,
        title: cleanText(decodeHTML, rawTitle || '', MAX_TITLE),
        meta,
    };
}

function cleanText(decode, raw, limit) {
    return decode(raw.slice(0, limit * 10))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, limit)
        // Don't leave half of a surrogate pair at the end
        .replace(/[\uD800-\uDBFF]$/, '');
}

// Drops images that readers' browsers should not be sent to, such as private addresses
function cleanImage(raw, pageUrl) {
    if (raw.length > MAX_IMAGE_URL) {
        return '';
    }
    const src = decodeHTMLAttribute(raw).trim();
    try {
        return src && parseTarget(src, pageUrl) ? src : '';
    } catch (err) {
        if (err instanceof PreviewError) {
            return '';
        }
        throw err;
    }
}

// HTMLRewriter takes the encoding from Content-Type only. When it isn't there, look for a
// <meta charset> in the first chunk as browsers do
async function withCharset(response) {
    const contentType = response.headers.get('Content-Type');
    if (/charset\s*=/i.test(contentType) || !response.body) {
        return hasKnownCharset(contentType) ? response : asCharset(response.body, 'utf-8');
    }

    const [body, peek] = response.body.tee();
    const reader = peek.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    const start = new TextDecoder('latin1').decode(value?.subarray(0, 1024));
    const charset = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(start)?.[1];
    return asCharset(body, charset && hasKnownCharset(`charset=${charset}`) ? charset : 'utf-8');
}

function asCharset(body, charset) {
    return new Response(body, { headers: { 'Content-Type': `text/html; charset=${charset}` } });
}

function hasKnownCharset(contentType) {
    const charset = /charset\s*=\s*["']?\s*([\w-]+)/i.exec(contentType)?.[1];
    try {
        // The rewriter can't parse UTF-16, which is very rare on the web
        return !new TextDecoder(charset).encoding.startsWith('utf-16');
    } catch {
        return false;
    }
}
