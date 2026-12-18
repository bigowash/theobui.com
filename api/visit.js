// Receives the silent visitor ping from visit.js.
// Every visit is logged (Vercel runtime logs) and stored in the private Blob
// store; api/digest.js posts a summary to Slack 3 times a day.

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

    return res.status(204).end();
};
