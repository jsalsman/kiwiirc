import { PreviewError } from './error.js';
import { parseTarget } from './target.js';

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const USER_AGENT = 'Mozilla/5.0 (compatible; LinkPreview/1.0)';

// Fetches a page, checking every redirect target before following it
export async function fetchPage(target, ownHost, signal) {
    let url = target;

    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
        if (url.host === ownHost) {
            // Would let a request fan out into more requests to this Worker
            throw new PreviewError(400, 'This host is not allowed');
        }

        const response = await fetch(url.href, {
            redirect: 'manual',
            signal,
            headers: { 'Accept': 'text/html,application/xhtml+xml', 'User-Agent': USER_AGENT },
        });

        const location = response.headers.get('Location');
        if (REDIRECT_STATUSES.includes(response.status) && location) {
            await response.body?.cancel();
            url = parseTarget(location, url);
            continue;
        }

        const problem = findProblem(response);
        if (problem) {
            await response.body?.cancel();
            throw problem;
        }

        return { url, response };
    }

    throw new PreviewError(502, 'Too many redirects');
}

function findProblem(response) {
    if (!response.ok) {
        return new PreviewError(502, `The page returned HTTP ${response.status}`);
    }
    if (!/^(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(response.headers.get('Content-Type'))) {
        return new PreviewError(415, 'The page is not HTML');
    }
    return null;
}
