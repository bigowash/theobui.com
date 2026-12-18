// Shared helpers for visit logging and the digest. Each visit is one tiny
// private blob whose pathname carries the data, so the digest only needs a
// single list() call and never reads blob bodies.

var PREFIX = 'visits/';

// Pathname: visits/<ms>_<hex JSON>-<random suffix>.txt (hex has no '_' or '-').
function pathFor(obj) {
    return PREFIX + Date.now() + '_' + Buffer.from(JSON.stringify(obj)).toString('hex') + '.txt';
}

function decode(pathname) {
    try {
        var parts = pathname.slice(PREFIX.length).split('_');
        var rec = JSON.parse(Buffer.from(parts[1].split(/[-.]/)[0], 'hex').toString('utf8'));
        rec.ms = Number(parts[0]);
        return rec.ms ? rec : null;
    } catch (e) {
        return null;
    }
}

module.exports = { PREFIX: PREFIX, pathFor: pathFor, decode: decode };
