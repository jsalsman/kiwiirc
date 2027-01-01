// Stand-in for the real endpoint: node mock/server.js [port]
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { mockPreview } from './cases.js';

const port = Number(process.argv[2]) || 8788;
const svg = readFileSync(new URL('mock.svg', import.meta.url));

createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, `http://localhost:${port}`);
    const send = (status, type, body) => {
        response.writeHead(status, {
            'Content-Type': type,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
        });
        response.end(body);
    };

    if (pathname === '/mock.svg') {
        send(200, 'image/svg+xml', svg);
    } else if (pathname === '/preview') {
        const target = searchParams.get('url');
        const { status, delay, body } = mockPreview(target, `http://localhost:${port}`);
        console.log(status, target);
        setTimeout(() => send(status, 'application/json', body), delay);
    } else {
        send(404, 'text/plain', 'Not found');
    }
}).listen(port, () => console.log(`Mock endpoint: http://localhost:${port}/preview?url=...`));
