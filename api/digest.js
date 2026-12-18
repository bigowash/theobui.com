// Posts a theobui.com visitor summary (unique visitors by country) to Slack.
// Vercel cron calls it at the hours in vercel.json; each run covers the time
// since the previous run. Manual check: GET /api/digest?hours=24&dry=1 with
// the cron secret as a Bearer token returns the text without posting.

var list = require('@vercel/blob').list;
var visits = require('../lib/visits');

var THEO_SLACK_ID = 'U09RTC8B0RW';
var SLOTS_UTC = [4, 16, 22]; // keep in step with the cron in vercel.json (8am, 2pm, 8pm PT in winter)
var names = new Intl.DisplayNames(['en'], { type: 'region' });

function countryName(code) {
    try { return code ? names.of(code) : 'Unknown'; } catch (e) { return code; }
}

// Start of the window: the slot before the one we are running for.
function windowFor(now) {
    var end = new Date(now);
    end.setUTCMinutes(0, 0, 0);
    if (now.getUTCMinutes() >= 30) end.setUTCHours(end.getUTCHours() + 1);
    var h = end.getUTCHours();
    var prev = SLOTS_UTC.filter(function (s) { return s < h; }).pop();
    var start = new Date(end);
    if (prev === undefined) {
        start.setUTCDate(start.getUTCDate() - 1);
        prev = SLOTS_UTC[SLOTS_UTC.length - 1];
    }
    start.setUTCHours(prev);
    return { start: start, end: end };
}

function top(map, n) {
    return Object.keys(map)
        .map(function (k) { return [k, map[k].size || map[k]]; })
        .sort(function (a, b) { return b[1] - a[1]; })
        .slice(0, n);
}

function esc(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function pt(date) {
    return date.toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric' });
}

async function allVisits() {
    var out = [];
    var cursor;
    do {
        var page = await list({ prefix: visits.PREFIX, limit: 1000, cursor: cursor });
        page.blobs.forEach(function (b) {
            var rec = visits.decode(b.pathname);
            if (rec) out.push(rec);
        });
        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
}

module.exports = async function handler(req, res) {
    var secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== 'Bearer ' + secret) return res.status(401).end();

    var url = new URL(req.url, 'http://x');
    var now = new Date();
    var hours = Number(url.searchParams.get('hours'));
    var win = hours > 0 ? { start: new Date(now - hours * 3600e3), end: now } : windowFor(now);

    var inWindow = (await allVisits()).filter(function (v) {
        return v.ms >= win.start.getTime() && v.ms < win.end.getTime();
    });

    var visitors = new Set();
    var byCountry = {};
    var byPage = {};
    var byRef = {};
    inWindow.forEach(function (v) {
        visitors.add(v.v);
        var c = countryName(v.c);
        (byCountry[c] = byCountry[c] || new Set()).add(v.v);
        byPage[v.p] = (byPage[v.p] || 0) + 1;
        var r = v.r || 'direct';
        (byRef[r] = byRef[r] || new Set()).add(v.v);
    });

    var label = pt(win.start) + ' to ' + pt(win.end) + ' PT';
    var text;
    if (!visitors.size) {
        text = null;
    } else {
        var fmt = function (pairs) { return pairs.map(function (p) { return esc(p[0]) + ' ' + p[1]; }).join(' · '); };
        text = [
            '<@' + THEO_SLACK_ID + '> *theobui.com: ' + visitors.size + ' unique visitor' + (visitors.size === 1 ? '' : 's') + '* (' + inWindow.length + ' visits), ' + label,
            '*Countries:* ' + fmt(top(byCountry, 12)),
            '*Pages:* ' + fmt(top(byPage, 5)),
            '*From:* ' + fmt(top(byRef, 5))
        ].join('\n');
    }

    if (url.searchParams.get('dry') || !text) {
        return res.status(200).json({ window: label, visitors: visitors.size, visits: inWindow.length, text: text });
    }

    var r = await fetch(process.env.SLACK_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text })
    });
    if (!r.ok) {
        console.error('[digest] slack webhook failed', r.status, await r.text());
        return res.status(502).end();
    }
    return res.status(200).json({ posted: true, visitors: visitors.size, visits: inWindow.length });
};
