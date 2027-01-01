import { PreviewError } from './error.js';
import { fetchPage } from './fetchPage.js';
import { readMetadata } from './metadata.js';
import { parseTarget } from './target.js';

const PREVIEW_PATH = '/preview';
// Covers all redirects and reading the page. Must be shorter than the client's own timeout
const TIMEOUT_MS = 8000;
const SUCCESS_TTL = 24 * 60 * 60;
const FAILURE_TTL = 5 * 60;

export default {
    async fetch(request, env) {
        const cors = corsHeaders(request, env.ALLOWED_ORIGINS);

        try {
            const preview = await handle(request, env, cors);
            return json(200, preview, SUCCESS_TTL, cors);
        } catch (err) {
            if (!(err instanceof PreviewError)) {
                // Logs the type only, as messages could include the URL being previewed
                console.error('Unexpected error:', err?.name);
                return json(500, { error: 'Internal error' }, 0, cors);
            }

            // Only failures to do with the page are worth remembering. The others depend on who
            // is asking
            const isCacheable = ![403, 404, 405, 429].includes(err.status);
            return json(err.status, { error: err.message }, isCacheable ? FAILURE_TTL : 0, cors);
        }
    },
};

async function handle(request, env, cors) {
    const { pathname, searchParams, host } = new URL(request.url);
    if (pathname !== PREVIEW_PATH) {
        throw new PreviewError(404, 'Not found');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        throw new PreviewError(405, 'Method not allowed');
    }
    if (!cors) {
        throw new PreviewError(403, 'Origin not allowed');
    }

    const target = parseTarget(searchParams.get('url') || '');
    target.hash = '';

    // Cached responses are returned by Cloudflare before reaching here, so don't count
    const { success } = await env.RATE_LIMITER.limit({ key: clientKey(request) });
    if (!success) {
        throw new PreviewError(429, 'Too many requests');
    }

    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
        const { url, response } = await fetchPage(target, host, signal);
        return await readMetadata(response, url, signal);
    } catch (err) {
        if (err instanceof PreviewError) {
            throw err;
        }
        throw signal.aborted
            ? new PreviewError(504, 'The page took too long to respond')
            : new PreviewError(502, 'The page could not be fetched');
    }
}

// Returns null if the request came from an origin that is not allowed. Browsers leave out Origin
// for same-origin requests, so a missing one is always accepted
function corsHeaders(request, allowedOrigins) {
    const allowed = (allowedOrigins || '').split(/[\s,]+/).filter(Boolean);
    if (!allowed.length) {
        return { 'Access-Control-Allow-Origin': '*' };
    }

    const origin = request.headers.get('Origin');
    if (!origin) {
        return { Vary: 'Origin' };
    }
    return allowed.includes(origin)
        ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' }
        : null;
}

// IPv6 users control a whole /64, so limit by that rather than by single address
function clientKey(request) {
    const ip = request.headers.get('CF-Connecting-IP') || '';
    if (!ip.includes(':')) {
        return ip;
    }
    const [start, end] = ip.split('::');
    const groups = start.split(':').filter(Boolean);
    if (end !== undefined) {
        const tail = end.split(':').filter(Boolean);
        while (groups.length + tail.length < 8) {
            groups.push('0');
        }
        groups.push(...tail);
    }
    return groups.slice(0, 4).join(':');
}

function json(status, body, ttl, cors) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store',
            ...(cors || { Vary: 'Origin' }),
        },
    });
}
