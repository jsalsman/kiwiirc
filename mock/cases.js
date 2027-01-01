// Canned endpoint responses. The case is picked by the last part of the previewed URL's path, so
// https://example.com/full gives "full". Anything else gives "full" too.
//
// assets is the URL of a directory holding mock.svg
const cases = {
    'full': (url, assets) => ({
        url,
        title: 'Page title (should not be shown)',
        meta: {
            'og:title': 'A full card: Open Graph wins over Twitter tags',
            'og:description': 'This has every field. The description is long enough that it has to '
                + 'be cut short after two lines, which keeps the message list readable when several '
                + 'people paste links one after another.',
            'og:site_name': 'Example Site',
            'og:image': `${assets}/mock.svg`,
            'twitter:card': 'summary_large_image',
            'twitter:title': 'Twitter title (should not be shown)',
            'twitter:description': 'Twitter description (should not be shown)',
            'description': 'Description (should not be shown)',
        },
    }),
    'twitter-only': (url, assets) => ({
        url,
        title: 'Page title (should not be shown)',
        meta: {
            'twitter:card': 'summary',
            'twitter:title': 'A card from Twitter tags only',
            'twitter:description': 'There are no Open Graph tags on this page.',
            'twitter:image': `${assets}/mock.svg`,
        },
    }),
    'title-only': (url) => ({ url, title: 'A card from the page title only', meta: {} }),
    'empty': (url) => ({ url, title: '', meta: {} }),
    'malicious': () => ({
        url: 'https://evil.example/',
        title: '',
        meta: {
            'og:title': '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>',
            'og:description': '{{ constructor.constructor("window.pwned=1")() }} '
                + '\u202Ereversed\u202C ' + 'W'.repeat(900),
            'og:site_name': `bank.example ${'.'.repeat(300)}`,
            'og:image': 'javascript:window.pwned=1',
            'twitter:image': 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
        },
    }),
    'wrong-types': (url) => ({ url, title: ['a'], meta: { 'og:title': { a: 1 }, 'og:image': 7 } }),
    'broken-image': (url, assets) => ({
        url,
        title: 'A card whose image fails to load',
        meta: { 'og:image': `${assets}/does-not-exist.png` },
    }),
};

// Longer than Kiwi's 10 second timeout
const SLOW_MS = 15000;

// Returns { status, delay, body }, where body is the exact text to send
export function mockPreview(target, assets) {
    const name = (target || '').split(/[?#]/)[0].split('/').pop();
    if (name === 'error-500') {
        return { status: 500, delay: 0, body: '{"error":"Mock failure"}' };
    }
    if (name === 'bad-json') {
        return { status: 200, delay: 0, body: '<!doctype html>not json' };
    }

    const body = (cases[name] || cases.full)(target, assets);
    return { status: 200, delay: name === 'slow' ? SLOW_MS : 0, body: JSON.stringify(body) };
}
