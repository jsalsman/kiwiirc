// The real endpoint at /preview, plus one for the sample page that can also give mock responses
import { mockPreview } from '../mock/cases.js';
import worker from '../src/index.js';

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname !== '/cards-preview') {
            return worker.fetch(request, env);
        }

        const target = url.searchParams.get('url') || '';
        if (!target.startsWith('https://example.com/')) {
            url.pathname = '/preview';
            return worker.fetch(new Request(url, request), env);
        }

        const { status, delay, body } = mockPreview(target, `${url.origin}/mock`);
        await new Promise((resolve) => {
            setTimeout(resolve, delay);
        });
        return new Response(body, {
            status,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    },
};
