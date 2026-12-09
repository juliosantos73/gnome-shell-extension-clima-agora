// SPDX-License-Identifier: GPL-2.0-or-later
// Astronomia e cores do céu. Não depende do GNOME Shell.

const RAD = Math.PI / 180;
const OBLIQUITY = 23.4397 * RAD;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, f) => a + (b - a) * f;
export const mix = (a, b, f) => a.map((v, i) => lerp(v, b[i], f));
const hex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);

function horizontal(ra, dec, days, lat, lon) {
    const sidereal = (280.16 + 360.9856235 * days + lon) * RAD;
    const h = sidereal - ra;
    const altitude = Math.asin(
        Math.sin(lat * RAD) * Math.sin(dec) +
        Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(h));
    return {
        altitude: altitude / RAD,
        // ângulo horário em graus: negativo antes de cruzar o meridiano
        hourAngle: Math.atan2(Math.sin(h), Math.cos(h)) / RAD,
    };
}

// Posição aproximada (erro menor que 1°) do sol e da lua num instante unix.
export function bodies(unix, lat, lon) {
    const days = unix / 86400 + 2440587.5 - 2451545;
    const sinE = Math.sin(OBLIQUITY), cosE = Math.cos(OBLIQUITY);

    const m = (357.5291 + 0.98560028 * days) * RAD;
    const sunLon = m + (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 282.9372) * RAD;
    const sun = horizontal(
        Math.atan2(Math.sin(sunLon) * cosE, Math.cos(sunLon)),
        Math.asin(sinE * Math.sin(sunLon)), days, lat, lon);

    const mm = (134.963 + 13.064993 * days) * RAD;
    const l = (218.316 + 13.176396 * days + 6.289 * Math.sin(mm)) * RAD;
    const b = 5.128 * Math.sin((93.272 + 13.22935 * days) * RAD) * RAD;
    const moon = horizontal(
        Math.atan2(Math.sin(l) * cosE - Math.tan(b) * sinE, Math.cos(l)),
        Math.asin(Math.sin(b) * cosE + Math.cos(b) * sinE * Math.sin(l)), days, lat, lon);

    // 0 = nova, 90 = quarto crescente, 180 = cheia, 270 = quarto minguante
    const elongation = (l - sunLon) / RAD;
    moon.phase = (elongation % 360 + 360) % 360;
    return {sun, moon};
}

// Altura do sol → [zênite, meio, horizonte]. Zênite e meio são escuros o
// bastante para texto branco (contraste ≥ 4,5:1).
const CLEAR = [
    [-14, '#0a1130', '#141d47', '#2b3468'],
    [-7, '#18214f', '#38376f', '#85587f'],
    [-1, '#27386e', '#70507f', '#e58b5b'],
    [5, '#2a5592', '#526b9b', '#f2b878'],
    [16, '#1f62a6', '#3775b2', '#9ccbe6'],
    [60, '#175ba6', '#3074b8', '#8ac6ec'],
].map(([alt, ...c]) => [alt, c.map(hex)]);

const GREY_NIGHT = ['#12161f', '#1d2432', '#343d4e'].map(hex);
const GREY_DAY = ['#4c5a66', '#61707b', '#a3b0b7'].map(hex);

export function skyColors(altitude, cover) {
    let clear = CLEAR.at(-1)[1];
    if (altitude <= CLEAR[0][0]) {
        clear = CLEAR[0][1];
    } else {
        for (let i = 1; i < CLEAR.length; i++) {
            const [a0, c0] = CLEAR[i - 1], [a1, c1] = CLEAR[i];
            if (altitude <= a1) {
                clear = c0.map((c, k) => mix(c, c1[k], (altitude - a0) / (a1 - a0)));
                break;
            }
        }
    }
    const day = daylight(altitude);
    const greyness = cover * cover * 0.88;
    return clear.map((c, k) => mix(c, mix(GREY_NIGHT[k], GREY_DAY[k], day), greyness));
}

// 0 = noite, 1 = dia
export const daylight = altitude => clamp((altitude + 8) / 16, 0, 1);

const LAND_NIGHT = hex('#080d1f');
const LAND_DAY = hex('#12304a');
export const landColor = altitude => mix(LAND_NIGHT, LAND_DAY, daylight(altitude));

// Cor da crista segundo a temperatura em °C
const HEAT = [[-5, '#b9d4ff'], [5, '#86c5f4'], [14, '#9adfc4'], [22, '#ffd873'], [30, '#ff9a56'], [38, '#ff6250']]
    .map(([t, c]) => [t, hex(c)]);
export function heatColor(t) {
    if (t <= HEAT[0][0])
        return HEAT[0][1];
    for (let i = 1; i < HEAT.length; i++) {
        if (t <= HEAT[i][0])
            return mix(HEAT[i - 1][1], HEAT[i][1], (t - HEAT[i - 1][0]) / (HEAT[i][0] - HEAT[i - 1][0]));
    }
    return HEAT.at(-1)[1];
}

// Interpolação suave (Catmull-Rom) numa série horária
export function sample(series, x) {
    const last = series.length - 1;
    // antes do início, o relevo continua com a mesma inclinação
    if (x < 0)
        return 2 * series[0] - sample(series, -x);
    x = Math.min(x, last);
    const i = Math.min(Math.floor(x), last - 1), f = x - i;
    const p = k => series[clamp(k, 0, last)];
    const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

// Gerador determinístico: estrelas e gotas ficam sempre no mesmo lugar
export function random(seed) {
    return () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };
}
