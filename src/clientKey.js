// What to count a client's requests by. IPv6 users control a whole /64, so they are limited by
// that rather than by single address
export function clientKey(ip) {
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
