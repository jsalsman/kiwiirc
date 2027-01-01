// Assembles the test site from a built Kiwi client, in a new folder:
// node test-deploy/build.js <path to dist> <new folder> [--static]
//
// With --static, the site needs no Worker and uses Kiwi's default link preview settings. Without it,
// Kiwi must be a version with the linkPreview.endpoint setting
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dist, out, mode] = process.argv.slice(2);
const isStatic = mode === '--static';
if (!dist || !out || existsSync(out)) {
    console.error('Usage: node test-deploy/build.js <path to Kiwi dist> <new folder> [--static]');
    process.exit(1);
}

const here = import.meta.dirname;
cpSync(dist, out, { recursive: true, filter: (src) => !src.endsWith('.map') });
cpSync(join(here, 'site'), out, { recursive: true });
mkdirSync(join(out, 'mock'));
cpSync(join(here, '../mock/mock.svg'), join(out, 'mock/mock.svg'));

const configPath = join(out, 'static/config.json');
const config = JSON.parse(readFileSync(configPath));
config.plugins = [];
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 4));

// The normal client, previewing through this Worker. It connects straight to a public test network,
// as the gateway in Kiwi's sample config may not be available
write(configPath, {
    ...config,
    startupOptions: {
        server: 'testnet.ergo.chat',
        port: 443,
        tls: true,
        direct: true,
        direct_path: '/webirc',
        channel: '#kiwi-preview-test',
        nick: 'kiwi-n?',
    },
    ...(!isStatic && { linkPreview: { endpoint: '/preview' } }),
});

// The sample pages. Both endpoints go through /cards-preview, which uses the mock for example.com
const say = (text, i) => ({ nick: ['alice', 'bob', 'carol'][i % 3], text });
const mock = [
    ['full card', 'full'],
    ['Twitter tags only', 'twitter-only'],
    ['title only', 'title-only'],
    ['hostile values, shown as text', 'malicious'],
    ['image fails to load', 'broken-image'],
    ['no metadata, so no card', 'empty'],
    ['slow, gives up after 10 seconds', 'slow'],
    ['HTTP 500, so no card', 'error-500'],
].map(([label, name]) => `${label}: https://example.com/${name}`);
const live = [
    'https://en.wikipedia.org/wiki/Internet_Relay_Chat',
    'https://github.com/kiwiirc/kiwiirc',
    'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    'https://www.bbc.com/news',
    'https://kiwiirc.com/',
];
const links = [
    'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    'https://en.wikipedia.org/wiki/Internet_Relay_Chat',
    'https://github.com/kiwiirc/kiwiirc',
    'https://github.com/kiwiirc/kiwiirc/pull/1960',
    'https://vimeo.com/76979871',
    'https://mastodon.social/@Mastodon',
    'https://pages.github.com/',
    'shown by Embedly, as browsers can not read it: https://www.bbc.com/news',
    'shown by Embedly: https://arxiv.org/abs/1706.03762',
    'nothing to show: https://www.nytimes.com/',
];
for (const layout of ['modern', 'compact', 'inline', 'viewer']) {
    for (const { name } of config.themes) {
        write(join(out, `static/config_cards-${layout}-${name.toLowerCase()}.json`), {
            ...config,
            theme: name,
            startupScreen: 'cards',
            startupOptions: { state_key: false },
            ...(!isStatic && { linkPreview: { endpoint: '/cards-preview' } }),
            buffers: {
                messageLayout: layout === 'viewer' ? 'modern' : layout,
                inline_link_auto_previews: layout !== 'viewer',
                inline_link_auto_previews_query: layout !== 'viewer',
            },
            plugins: [{ name: 'cards', url: 'cards-plugin.js' }],
            cards: {
                layout,
                groups: isStatic ? [{ buffer: '#links', messages: links.map(say) }] : [
                    { buffer: '#mock', messages: mock.map(say) },
                    { buffer: '#live', messages: live.map(say) },
                ],
            },
        });
    }
}
if (isStatic) {
    const page = join(out, 'cards.html');
    writeFileSync(page, readFileSync(page, 'utf8').replace(
        /#mock uses[^.]*\./,
        'Your browser makes the previews where sites allow it, and Embedly makes the rest.',
    ));
}
console.log(`Built ${out}`);
