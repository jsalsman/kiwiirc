import Vue from 'vue';
import LinkPreview from '@/components/LinkPreview';
import { buildRequestUrl, resolveCard } from '@/libs/LinkPreview';

describe('LinkPreview.js', () => {
    const url = 'https://example.com/blog/post';

    describe('resolveCard', () => {
        it('should prefer og tags over twitter tags and the page title', () => {
            expect(resolveCard({
                url,
                title: 'page title',
                meta: {
                    'og:title': 'og title',
                    'og:description': 'og description',
                    'og:site_name': 'og site',
                    'og:image': 'https://img.example.com/og.png',
                    'twitter:title': 'twitter title',
                    'twitter:description': 'twitter description',
                    'twitter:image': 'https://img.example.com/twitter.png',
                    'description': 'description',
                },
            })).toEqual({
                title: 'og title',
                description: 'og description',
                siteName: 'og site',
                host: 'example.com',
                image: 'https://img.example.com/og.png',
            });
        });

        it('should fill each gap independently', () => {
            const card = resolveCard({
                url,
                title: 'page title',
                meta: {
                    'og:title': '  ',
                    'og:description': 'og description',
                    'twitter:title': 'twitter title',
                    'twitter:image': 'https://img.example.com/twitter.png',
                },
            });
            expect(card.title).toEqual('twitter title');
            expect(card.description).toEqual('og description');
            expect(card.image).toEqual('https://img.example.com/twitter.png');
        });

        it('should fall back to the page title and description', () => {
            const card = resolveCard({
                url,
                title: '\n  page\n  title ',
                meta: { description: 'description' },
            });
            expect(card.title).toEqual('page title');
            expect(card.description).toEqual('description');
            expect(card.siteName).toEqual('');
            expect(card.image).toEqual('');
        });

        it('should return null when there is no title', () => {
            expect(resolveCard({ url, title: '', meta: { 'og:description': 'foo' } })).toBeNull();
            expect(resolveCard({ url, title: ' ', meta: {} })).toBeNull();
        });

        it('should return null for malformed responses', () => {
            [null, undefined, '', 'foo', 1, [], {}, { meta: null }, { meta: 'foo' }, {
                title: { foo: 'bar' },
                meta: { 'og:title': ['foo'] },
            }].forEach((response) => expect(resolveCard(response)).toBeNull());
        });

        it('should drop a site name that repeats the host', () => {
            const siteName = (name, pageUrl) => resolveCard({
                url: pageUrl,
                title: 'foo',
                meta: { 'og:site_name': name },
            }).siteName;
            expect(siteName('Example.com', 'https://www.example.com/')).toEqual('');
            expect(siteName('www.example.com', 'https://example.com/')).toEqual('');
            expect(siteName('Example', 'https://example.com/')).toEqual('Example');
            expect(siteName('example.org', 'https://example.com/')).toEqual('example.org');
        });

        const imageTests = [
            ['/img/a.png', 'https://example.com/img/a.png'],
            ['a.png', 'https://example.com/blog/a.png'],
            ['//cdn.example.com/a.png', 'https://cdn.example.com/a.png'],
            ['http://cdn.example.com/a.png', 'http://cdn.example.com/a.png'],
            // eslint-disable-next-line no-script-url
            ['javascript:alert(1)', ''],
            ['data:image/svg+xml,<svg onload=alert(1)>', ''],
            ['blob:https://example.com/foo', ''],
            ['file:///etc/passwd', ''],
            ['http://', ''],
        ];
        imageTests.forEach(([image, expected]) => {
            it(`should resolve image "${image}" to "${expected}"`, () => {
                const response = { url, title: 'foo', meta: { 'og:image': image } };
                expect(resolveCard(response).image).toEqual(expected);
            });
        });

        it('should try the next image when one is not usable', () => {
            expect(resolveCard({
                url,
                title: 'foo',
                meta: { 'og:image': 'data:,', 'twitter:image': '/a.png' },
            }).image).toEqual('https://example.com/a.png');
        });

        it('should ignore relative images when the final url is not usable', () => {
            // eslint-disable-next-line no-script-url
            const card = resolveCard({ url: 'javascript:1', title: 'a', meta: { 'og:image': '/a' } });
            expect(card.image).toEqual('');
            expect(card.host).toEqual('');
        });
    });

    describe('buildRequestUrl', () => {
        it('should encode the url and drop its fragment', () => {
            expect(buildRequestUrl('/preview', 'https://example.com/?a=1&b=2#secret'))
                .toEqual('/preview?url=https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2');
        });

        it('should append to an existing query', () => {
            expect(buildRequestUrl('https://p.example.com/?k=1', 'http://example.com/'))
                .toEqual('https://p.example.com/?k=1&url=http%3A%2F%2Fexample.com%2F');
        });

        it('should return null for other protocols', () => {
            expect(buildRequestUrl('/preview', 'irc://example.com/foo')).toBeNull();
            expect(buildRequestUrl('/preview', 'not a url')).toBeNull();
        });
    });
});

describe('LinkPreview.vue', () => {
    const flush = async() => {
        for (let i = 0; i < 20; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };
    const respond = (title, meta = {}) => ({
        ok: true,
        json: async() => ({ url: 'https://example.com/', title, meta }),
    });

    let requests;
    let vm;
    let emitted;

    const component = {
        extends: LinkPreview,
        computed: {
            $t: () => (key) => key,
            $state: () => ({ setting: () => '/preview' }),
        },
    };
    const mount = (props) => {
        emitted = [];
        const on = {};
        ['close', 'setHeight', 'setMaxHeight'].forEach((name) => {
            on[name] = (val) => emitted.push([name, val]);
        });
        vm = new Vue({
            data: { url: props.url },
            render(h) {
                return h(component, { props: { ...props, url: this.url }, on });
            },
        }).$mount();
    };

    beforeEach(() => {
        requests = [];
        global.fetch = jest.fn((url, { signal }) => new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
            requests.push({ url, signal, resolve, reject });
        }));
    });

    afterEach(() => {
        vm.$destroy();
        jest.useRealTimers();
        delete global.fetch;
    });

    it('should render metadata as text only', async() => {
        mount({ url: 'https://example.com/', showPin: true });
        requests[0].resolve(respond('<img src=x onerror=alert(1)>', { 'og:image': '/a.png' }));
        await flush();
        expect(vm.$el.querySelector('.kiwi-linkpreview-title').textContent)
            .toEqual('<img src=x onerror=alert(1)>');
        expect(vm.$el.querySelectorAll('img').length).toEqual(1);
        expect(vm.$el.querySelector('img').src).toEqual('https://example.com/a.png');
        expect([...vm.$el.querySelectorAll('a')].map((el) => el.href))
            .toEqual(['https://example.com/a.png', 'https://example.com/']);
        expect(emitted).toEqual([['setHeight', 'auto']]);
    });

    it('should hide images that fail to load', async() => {
        mount({ url: 'https://example.com/', showPin: true });
        requests[0].resolve(respond('foo', { 'og:image': '/a.png' }));
        await flush();
        vm.$el.querySelector('img').dispatchEvent(new Event('error'));
        await flush();
        expect(vm.$el.querySelector('img')).toBeNull();
        expect(vm.$el.querySelector('.kiwi-linkpreview-card')).not.toBeNull();
    });

    it('should close inline embeds when there is nothing to show', async() => {
        mount({ url: 'https://example.com/', showPin: true });
        requests[0].resolve(respond(''));
        await flush();
        expect(emitted).toEqual([['close', undefined]]);
    });

    it('should show a plain link in the main viewer on errors', async() => {
        mount({ url: 'https://example.com/foo' });
        requests[0].resolve({ ok: false });
        await flush();
        expect(vm.$el.querySelector('a').href).toEqual('https://example.com/foo');
        expect(vm.$el.textContent.trim()).toEqual('https://example.com/foo');
        expect(emitted.map(([name]) => name)).not.toContain('close');
        expect(emitted).toContainEqual(['setHeight', 'auto']);
        expect(emitted).toContainEqual(['setMaxHeight', '54%']);
    });

    it('should not request or link to other protocols', async() => {
        mount({ url: 'irc://example.com/foo' });
        await flush();
        expect(requests.length).toEqual(0);
        expect(vm.$el.querySelector('a')).toBeNull();
        expect(vm.$el.textContent.trim()).toEqual('irc://example.com/foo');
    });

    it('should time out', async() => {
        jest.useFakeTimers();
        mount({ url: 'https://example.com/', showPin: true });
        await flush();
        expect(emitted).toEqual([]);
        jest.advanceTimersByTime(10000);
        await flush();
        expect(requests[0].signal.aborted).toEqual(true);
        expect(emitted).toEqual([['close', undefined]]);
    });

    it('should ignore stale responses after a url change', async() => {
        mount({ url: 'https://example.com/1', showPin: true });
        const signal = requests[0].signal;
        // A response which already arrived can't be aborted
        requests[0].resolve(respond('first'));
        vm.url = 'https://example.com/2';
        await vm.$nextTick();
        expect(signal.aborted).toEqual(true);
        await flush();
        expect(requests.length).toEqual(2);
        expect(vm.$el.querySelector('.kiwi-linkpreview-card')).toBeNull();
        requests[1].resolve(respond('second'));
        await flush();
        expect(vm.$el.querySelector('.kiwi-linkpreview-title').textContent).toEqual('second');
        expect(emitted).toEqual([['setHeight', 'auto']]);
    });

    it('should abort without emitting when destroyed', async() => {
        mount({ url: 'https://example.com/', showPin: true });
        vm.$destroy();
        await flush();
        expect(requests[0].signal.aborted).toEqual(true);
        expect(emitted).toEqual([]);
    });
});
