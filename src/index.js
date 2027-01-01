import { WorkerEntrypoint } from 'cloudflare:workers';
import { clientKey } from './clientKey.js';
import { PreviewError } from './error.js';
import { fetchPage } from './fetchPage.js';
import { readMetadata } from './metadata.js';
import { parseTarget } from './target.js';

const PREVIEW_PATH = '/preview';
// Covers all redirects and reading the page. Must be shorter than the client's own timeout
const TIMEOUT_MS = 8000;
const SUCCESS_TTL = 24 * 60 * 60;
const FAILURE_TTL = 5 * 60;

// Runs for every request. Checks that it is allowed, then passes it on to Preview below.
//
// Cloudflare's cache sits between the two, not in front of both. It spreads requests over many
// machines by URL, and the rate limiter can't add up a client's requests if they are spread out
export default {
    async fetch(request, env, ctx) {
        const cors = corsHeaders(request, env.ALLOWED_ORIGINS);
        let response;
        try {
            const target = await checkRequest(request, env, cors);
            const url = new URL(PREVIEW_PATH, request.url);
            url.searchParams.set('url', target.href);
            response = await ctx.exports.Preview.fetch(new Request(url));
        } catch (err) {
            response = errorResponse(err, 0);
        }

        const headers = new Headers(response.headers);
        Object.entries(cors || { Vary: 'Origin' }).forEach(([name, val]) => headers.set(name, val));
        return new Response(response.body, { status: response.status, headers });
    },
};

// Cached by Cloudflare, following the Cache-Control header of each response
export class Preview extends WorkerEntrypoint {
    async fetch(request) {
        const { host, searchParams } = new URL(request.url);
        const signal = AbortSignal.timeout(TIMEOUT_MS);
        try {
            const target = parseTarget(searchParams.get('url'));
            const { url, response } = await fetchPage(target, host, signal);
            return json(200, await readMetadata(response, url, signal), SUCCESS_TTL);
        } catch (err) {
            if (err instanceof PreviewError) {
                return errorResponse(err, FAILURE_TTL);
            }
            return errorResponse(signal.aborted
                ? new PreviewError(504, 'The page took too long to respond')
                : new PreviewError(502, 'The page could not be fetched'), FAILURE_TTL);
        }
    }
}

async function checkRequest(request, env, cors) {
    const { pathname, searchParams } = new URL(request.url);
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

    const key = clientKey(request.headers.get('CF-Connecting-IP') || '');
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) {
        throw new PreviewError(429, 'Too many requests');
    }

    return target;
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

function errorResponse(err, ttl) {
    if (err instanceof PreviewError) {
        return json(err.status, { error: err.message }, ttl);
    }
    // Logs the type only, as messages could include the URL being previewed
    console.error('Unexpected error:', err?.name);
    return json(500, { error: 'Internal error' }, 0);
}

function json(status, body, ttl) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store',
        },
    });
}
