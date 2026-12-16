// ──────────────────── Regex Safety Guard ────────────────────
// User-authored regexes (automod filters, autoresponder triggers) run on
// EVERY message in the hot path. A syntactically-valid pattern like
// `(a+)+$` is catastrophic-backtracking bait: one crafted message can
// pin the event loop for hours — a full-bot freeze, not just a slow
// command. This module is the single choke point every regex feature
// validates through BEFORE a pattern is stored, so an unsafe pattern
// never reaches the message pipeline.
//
// Three layers, cheapest first:
//   1. Length cap — a 200-char budget is generous for a filter; huge
//      patterns are a resource-abuse vector on their own.
//   2. Syntax check — already existed; kept here so callers need one API.
//   3. Star-height scanner — a static (no-execution) pass that rejects
//      the classic ReDoS shapes: an unbounded quantifier (`*`, `+`,
//      `{n,}`) applied to a group whose own body contains a quantifier
//      or an alternation. That covers `(a+)+`, `([a-zA-Z]+)*`,
//      `(a|aa)+`, `(.*)*`, `(a?)+` — the patterns that actually freeze
//      bots — while keeping every normal filter form legal
//      (`discord\.gg|bit\.ly/`, `[A-Z]{5,}`, `(ab)+`, `a+`).
//
// The scanner is deliberately conservative: `(foo|bar)+` is rejected even
// though some alternations are harmless, because telling safe alternations
// from exponential ones statically is not reliably possible. A rejected
// user can write the equivalent un-grouped form (`foo|bar`), which has
// identical semantics for .test().
//
// Honest limitation: a static scan cannot prove safety in general. Defense
// in depth lives at the match sites — compiled-pattern caching and an
// input-length cap (see automod.js / customCommands.js) bound the worst
// case for anything that slips past the heuristics.

const MAX_REGEX_LENGTH = 200;

// Parse a regex quantifier starting at index i. Returns null if pattern[i]
// is not a quantifier, or `{ end, unbounded, max }` where `end` is the index
// immediately after the quantifier (including an optional lazy `?` modifier).
function readQuantifier(p, i) {
    if (i >= p.length) return null;
    const c = p[i];
    let end = i + 1;
    let unbounded = false;
    let max = 1;
    if (c === '*' || c === '+') {
        unbounded = true;
        max = Infinity;
    } else if (c === '?') {
        unbounded = false;
        max = 1;
    } else if (c === '{') {
        const close = p.indexOf('}', i);
        if (close === -1) return null;
        const body = p.slice(i + 1, close);
        if (!/^\d+(,\d*)?$/.test(body)) return null;
        end = close + 1;
        if (body.includes(',')) {
            const [, hi] = body.split(',');
            if (hi === '') {
                unbounded = true;
                max = Infinity;
            } else {
                max = Number.parseInt(hi, 10);
            }
        } else {
            max = Number.parseInt(body, 10);
        }
    } else {
        return null;
    }
    // Optional non-greedy / lazy modifier (e.g. `+?`, `{1,50}?`)
    if (p[end] === '?') end++;
    return { end, unbounded, max };
}

// Static scan. Returns true if the pattern has a catastrophic-backtracking
// SHAPE:
//   - Backreferences (`\1`–`\9`, `\k<...>`)
//   - Unbounded OR bounded (>1) quantifier over an ambiguous group body
//     (catches `(a+)+`, `(a+){1,50}`, `(a|aa){30}`, `(a?){40}a{40}`, `((a+)b){2}`)
//   - Adjacent/consecutive unbounded quantifiers with no separating literal
//     (catches `a+a+`, `.*.*`, `\w+\w+`)
//   - Four or more unbounded quantifiers within a single branch
//     (catches polynomial `.*a.*a.*a.*a` chains while allowing `\b\w+@\w+\.\w+\b`)
// Purely lexical — never executes the pattern.
function hasBacktrackingShape(pattern) {
    // Frame stack: root frame at index 0, plus one frame per open `(`.
    const stack = [{ ambiguous: false, adjacentUnbounded: 0, branchUnbounded: 0 }];

    let i = 0;
    while (i < pattern.length) {
        const frame = stack[stack.length - 1];
        const c = pattern[i];

        if (c === '\\') {
            const next = pattern[i + 1];
            // Reject numeric (`\1`–`\9`) and named (`\k<...>`) backreferences:
            // they enable exponential backtracking without nested quantifiers.
            if (next && ((next >= '1' && next <= '9') || next === 'k')) {
                return true;
            }
            const atomEnd = i + 2;
            const q = readQuantifier(pattern, atomEnd);
            if (q) {
                frame.ambiguous = true;
                if (q.unbounded) {
                    frame.adjacentUnbounded++;
                    frame.branchUnbounded++;
                    if (frame.adjacentUnbounded >= 2 || frame.branchUnbounded >= 4) return true;
                } else {
                    frame.adjacentUnbounded = 0;
                }
                i = q.end;
            } else {
                frame.adjacentUnbounded = 0;
                i = atomEnd;
            }
            continue;
        }

        if (c === '[') {
            // Character class — skip to the unescaped `]`.
            i++;
            while (i < pattern.length && pattern[i] !== ']') {
                if (pattern[i] === '\\') i++;
                i++;
            }
            const atomEnd = Math.min(i + 1, pattern.length);
            const q = readQuantifier(pattern, atomEnd);
            if (q) {
                frame.ambiguous = true;
                if (q.unbounded) {
                    frame.adjacentUnbounded++;
                    frame.branchUnbounded++;
                    if (frame.adjacentUnbounded >= 2 || frame.branchUnbounded >= 4) return true;
                } else {
                    frame.adjacentUnbounded = 0;
                }
                i = q.end;
            } else {
                frame.adjacentUnbounded = 0;
                i = atomEnd;
            }
            continue;
        }

        if (c === '(') {
            stack.push({ ambiguous: false, adjacentUnbounded: 0, branchUnbounded: 0 });
            i++;
            // `(?:` `(?=` `(?!` `(?<=` `(?<!` `(?<name>`
            if (pattern[i] === '?') {
                i++;
                if (pattern[i] === '<') {
                    i++;
                    if (pattern[i] === '=' || pattern[i] === '!') {
                        i++;
                    } else {
                        // Named capture group `(?<name>...)`
                        const gt = pattern.indexOf('>', i);
                        if (gt !== -1) i = gt + 1;
                    }
                } else if (pattern[i] === '=' || pattern[i] === '!' || pattern[i] === ':') {
                    i++;
                }
            }
            continue;
        }

        if (c === ')') {
            const g = stack.length > 1 ? stack.pop() : { ambiguous: false, adjacentUnbounded: 0, branchUnbounded: 0 };
            const parent = stack[stack.length - 1];
            const q = readQuantifier(pattern, i + 1);
            if (q) {
                // Any quantifier with upper bound > 1 (unbounded OR bounded like `{1,50}` / `{30}`)
                // over a group whose body is ambiguous produces exponential backtracking.
                if (g.ambiguous && (q.unbounded || q.max > 1)) return true;
                parent.ambiguous = true;
                if (q.unbounded) {
                    parent.adjacentUnbounded++;
                    parent.branchUnbounded++;
                    if (parent.adjacentUnbounded >= 2 || parent.branchUnbounded >= 4) return true;
                } else {
                    parent.adjacentUnbounded = 0;
                }
                i = q.end;
            } else {
                if (g.ambiguous) parent.ambiguous = true;
                if (g.branchUnbounded > 0) {
                    parent.branchUnbounded += g.branchUnbounded;
                    if (parent.branchUnbounded >= 4) return true;
                }
                parent.adjacentUnbounded = g.adjacentUnbounded;
                i++;
            }
            continue;
        }

        if (c === '|') {
            frame.ambiguous = true;
            frame.adjacentUnbounded = 0;
            frame.branchUnbounded = 0;
            i++;
            continue;
        }

        // Plain atom (literal char or `.` or anchor).
        const q = readQuantifier(pattern, i + 1);
        if (q) {
            frame.ambiguous = true;
            if (q.unbounded) {
                frame.adjacentUnbounded++;
                frame.branchUnbounded++;
                if (frame.adjacentUnbounded >= 2 || frame.branchUnbounded >= 4) return true;
            } else {
                frame.adjacentUnbounded = 0;
            }
            i = q.end;
        } else {
            frame.adjacentUnbounded = 0;
            i++;
        }
    }
    return false;
}

// Returns null when the pattern is safe to compile and run, or a
// human-readable reason string when it must be rejected. The reason is
// safe to show to users (no pattern echo needed — callers already have it).
function regexIssue(pattern) {
    if (typeof pattern !== 'string' || pattern.trim() === '') {
        return 'Pattern is empty.';
    }
    if (pattern.length > MAX_REGEX_LENGTH) {
        return 'Pattern is too long (max ' + MAX_REGEX_LENGTH + ' characters).';
    }
    try {
        new RegExp(pattern);
    } catch (err) {
        return 'Not a valid regular expression: ' + (err.message || 'syntax error');
    }
    if (hasBacktrackingShape(pattern)) {
        return 'Pattern has a catastrophic-backtracking shape (backreferences, nested or repeated quantifiers over ambiguous groups, or consecutive unbounded quantifiers). Simplify it — e.g. write `foo|bar` instead of `(foo|bar)+`.';
    }
    return null;
}

// Boolean form kept for existing callers/tests.
function isValidRegex(pattern) {
    return regexIssue(pattern) === null;
}

module.exports = { regexIssue, isValidRegex, hasBacktrackingShape, MAX_REGEX_LENGTH };
