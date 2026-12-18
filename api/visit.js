// Receives the silent visitor ping from visit.js.
// Every visit is logged (Vercel runtime logs) and stored in the private Blob
// store. The first visit of the day from an IP posts one short line to Slack;
// api/digest.js posts the day's summary in the evening.

var crypto = require('crypto');
var put = require('@vercel/blob').put;
var visits = require('../lib/visits');

var BOT = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|whatsapp|telegram|discord|lighthouse|headless|google-inspectiontool|gptbot|perplexity|claude|chatgpt/i;

function clean(value, max) {
    return String(value || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 200);
}

function header(req, name) {
    var value = req.headers[name];
    try { return value ? decodeURIComponent(String(value)) : ''; } catch (e) { return String(value); }
}

function parse(body) {
    if (body && typeof body === 'object') return body;
    try { return JSON.parse(body || '{}') || {}; } catch (e) { return {}; }
}

function refHost(referrer) {
    try { return new URL(referrer).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

var THEO_SLACK_ID = 'U09RTC8B0RW';
var names = new Intl.DisplayNames(['en'], { type: 'region' });

// Slack treats <...> as links and mentions, so escape visitor-supplied text.
function esc(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// True only the first time this visitor is seen today (Pacific day): the
// marker blob can't be overwritten, so a repeat put throws.
async function firstToday(visitor) {
    var day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    try {
        await put('seen/' + day + '/' + visitor + '.txt', '1', {
            access: 'private',
            addRandomSuffix: false,
            allowOverwrite: false,
            ttlDays: 2
        });
        return true;
    } catch (e) {
        if (!/already exists/i.test(String(e && e.message))) console.error('[visit] seen marker failed', e);
        return false;
    }
}

async function alert(visit, record) {
    var webhook = process.env.SLACK_WEBHOOK_URL;
    if (!webhook) return;
    var country = '';
    try { country = visit.country ? names.of(visit.country) : ''; } catch (e) { country = visit.country; }
    var where = [record.city, country].filter(Boolean).join(', ') || 'unknown location';
    var text = '<@' + THEO_SLACK_ID + '> New theobui.com visitor from ' + esc(where) +
        ' · ' + esc(record.p) + (record.r ? ' · via ' + esc(record.r) : '');
    try {
        var r = await fetch(webhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: text })
        });
        if (!r.ok) console.error('[visit] slack webhook failed', r.status, await r.text());
    } catch (e) {
        console.error('[visit] slack webhook error', e);
    }
}

module.exports = async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).end();

    var userAgent = clean(req.headers['user-agent'], 300);
    if (BOT.test(userAgent)) return res.status(204).end();

    var body = parse(req.body);
    var ip = clean(String(req.headers['x-forwarded-for'] || '').split(',')[0], 60);
    var visit = {
        page: clean(body.page, 200),
        referrer: clean(body.referrer, 300),
        query: clean(body.query, 300),
        timezone: clean(body.timezone, 60),
        language: clean(body.language, 30),
        screen: clean(body.screen, 20),
        city: header(req, 'x-vercel-ip-city'),
        region: header(req, 'x-vercel-ip-country-region'),
        country: header(req, 'x-vercel-ip-country'),
        ip: ip,
        userAgent: userAgent,
        at: new Date().toISOString()
    };

    console.log('[visit]', JSON.stringify(visit));

    // Unique visitor = same IP. Only a hash is stored, never the raw IP.
    var record = {
        v: crypto.createHash('sha256').update(ip || userAgent).digest('hex').slice(0, 12),
        c: visit.country,
        city: clean(visit.city, 40),
        p: clean(visit.page || '/', 60),
        r: clean(refHost(visit.referrer), 60)
    };
    try {
        await put(visits.pathFor(record), '1', {
            access: 'private',
            addRandomSuffix: true,
            ttlDays: 7
        });
    } catch (e) {
        console.error('[visit] blob write failed', e);
    }

    if (await firstToday(record.v)) await alert(visit, record);

    return res.status(204).end();
};
