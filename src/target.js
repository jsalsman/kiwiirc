import { PreviewError } from './error.js';

const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

// Parses a URL that the Worker has been asked to fetch, including every redirect target.
//
// All IP literals are rejected rather than only the private ranges. Cloudflare refuses to fetch
// any of them, so nothing is lost and there is no list of ranges to get wrong. The URL parser
// has already normalised forms such as 127.1, 0x7f000001 and [::ffff:10.0.0.1] by this point.
//
// A hostname that resolves to a private address passes this check, and is then refused by
// Cloudflare when fetched: developers.cloudflare.com/workers/runtime-apis/fetch/
export function parseTarget(str, base) {
    let url;
    try {
        url = new URL(str, base);
    } catch {
        throw new PreviewError(400, 'Invalid URL');
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new PreviewError(400, 'Only http and https URLs are supported');
    }
    if (url.username || url.password) {
        throw new PreviewError(400, 'URLs containing credentials are not supported');
    }

    const host = url.hostname.replace(/\.+$/, '');
    const isIp = host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host);
    const isLocal = !host.includes('.') || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix));
    if (isIp || isLocal) {
        throw new PreviewError(400, 'This host is not allowed');
    }

    return url;
}
