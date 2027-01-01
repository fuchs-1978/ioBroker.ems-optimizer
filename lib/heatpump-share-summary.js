'use strict';

const {CIRCUITS, HEATING, COOLING} = require('./heatpump-room-topology');

// Admin preview only: use the unsaved table values, not the running config.
// A and B are slots, never separate totals. Non-heating links do not allocate heat.
function summarizeShares(payload) {
    if (!payload || !['simple', 'advanced'].includes(payload.mode) || !Array.isArray(payload.rows)
        || payload.rows.length > (payload.mode === 'simple' ? 20 : 100)) return {invalid: true, circuits: []};
    const sums = new Map();
    let invalid = false;
    for (const row of payload.rows) {
        if (!Array.isArray(row) || row.length !== (payload.mode === 'simple' ? 6 : 3)) {invalid = true; continue;}
        for (let i = 0; i < row.length; i += 3) {
            const circuit = row[i] || (payload.mode === 'simple' ? 'off' : ''), role = row[i + 1] || 'heat';
            const share = row[i + 2] ?? 0;
            if (circuit === 'off' && payload.mode === 'simple') {if (share !== 0) invalid = true; continue;}
            if (!CIRCUITS.includes(circuit) || !HEATING.has(role) && !COOLING.has(role)
                || !Number.isFinite(share) || share < 0 || share > 100) {invalid = true; continue;}
            if (!HEATING.has(role)) {if (share !== 0) invalid = true; continue;}
            const current = sums.get(circuit) || {sum: 0, unknown: 0};
            current.sum += share;
            if (share === 0) current.unknown++;
            sums.set(circuit, current);
        }
    }
    const circuits = CIRCUITS.filter(hk => sums.has(hk)).map(hk => {
        const {sum, unknown} = sums.get(hk);
        return {circuit: hk, total: Math.round(sum * 1e6) / 1e6,
            remaining: Math.round((100 - sum) * 1e6) / 1e6, unknown, over: sum > 100 + 1e-8};
    });
    return {invalid, circuits};
}

function shareSummaryText(payload) {
    const {invalid, circuits} = summarizeShares(payload);
    const locale = typeof payload?.locale === 'string' && ['en', 'de', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'].includes(payload.locale)
        ? payload.locale : 'en';
    const format = new Intl.NumberFormat(locale, {maximumFractionDigits: 3});
    const lines = circuits.map(({circuit, total, remaining, unknown, over}) =>
        `${over ? '⚠ ' : ''}${circuit}: ${format.format(total)} % / 100 % · ${remaining < 0 ? '+' : remaining > 0 ? '−' : ''}${format.format(Math.abs(remaining))} %${unknown ? ` · 0 % × ${unknown}` : ''}`);
    if (invalid) lines.push('⚠ —');
    return {text: lines.join('\n') || '—', style: {whiteSpace: 'pre-line', fontWeight: 600}};
}

module.exports = {summarizeShares, shareSummaryText};
