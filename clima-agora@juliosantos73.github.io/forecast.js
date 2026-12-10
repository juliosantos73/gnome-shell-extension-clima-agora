// SPDX-License-Identifier: GPL-2.0-or-later
// Previsão da Open-Meteo: endereço, conversão e textos. Não depende do GNOME Shell.

const HOURS = 27; // 24 h à frente e mais duas, que aparecem na borda direita
const HOURLY = {
    temp: 'temperature_2m',
    feels: 'apparent_temperature',
    humidity: 'relative_humidity_2m',
    rain: 'precipitation_probability',
    code: 'weather_code',
    cover: 'cloud_cover',
    wind: 'wind_speed_10m',
};

export function forecastUrl({lat, lon}) {
    const current = Object.entries(HOURLY).filter(([k]) => k !== 'rain').map(([, v]) => v);
    return 'https://api.open-meteo.com/v1/forecast' +
        `?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
        `&current=${current.join()},is_day&hourly=${Object.values(HOURLY).join()}` +
        `&daily=sunrise,sunset&forecast_days=3&forecast_hours=${HOURS}` +
        '&timezone=auto&timeformat=unixtime';
}

export function parseForecast(json, {lat, lon, name}) {
    const offset = json.utc_offset_seconds;
    const pick = (source, convert) =>
        Object.fromEntries(Object.entries(HOURLY).map(([k, v]) => [k, convert(source[v])]));
    const localHour = t => Math.floor((t + offset) / 3600 % 24);
    const localDay = t => Math.floor((t + offset) / 86400);
    const clock = t => {
        const minutes = Math.floor((t + offset) / 60 % 1440);
        return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
    };
    const today = () => localDay(Date.now() / 1000);

    return {
        lat, lon,
        place: name,
        isDay: !!json.current.is_day,
        now: pick(json.current, v => v ?? 0),
        hours: {time: json.hourly.time, ...pick(json.hourly, list => list.map(v => v ?? 0))},
        localHour,
        // "Hoje às 17h"
        when: t => `${localDay(t) === today() ? 'Hoje' : 'Amanhã'} às ${localHour(t)}h`,
        // "às 17h" ou "amanhã às 3h"
        at: t => `${localDay(t) === today() ? '' : 'amanhã '}às ${localHour(t)}h`,
        nextSunEvent(t) {
            const {sunrise, sunset} = json.daily;
            const next = [
                ...sunrise.map(time => ({time, text: 'Sol nasce'})),
                ...sunset.map(time => ({time, text: 'Sol se põe'})),
            ].filter(e => e.time > t).sort((a, b) => a.time - b.time)[0];
            return next ? `${next.text} ${clock(next.time)}` : '';
        },
    };
}

// Códigos WMO → [códigos, descrição, ícone, ícone noturno]
const CONDITIONS = [
    [[0], 'Céu limpo', 'clear', 'clear-night'],
    [[1], 'Quase sem nuvens', 'clear', 'clear-night'],
    [[2], 'Parcialmente nublado', 'few-clouds', 'few-clouds-night'],
    [[3], 'Nublado', 'overcast'],
    [[45, 48], 'Nevoeiro', 'fog'],
    [[51, 53, 55], 'Garoa', 'showers-scattered'],
    [[56, 57], 'Garoa congelante', 'showers-scattered'],
    [[61], 'Chuva fraca', 'showers-scattered'],
    [[63], 'Chuva moderada', 'showers'],
    [[65], 'Chuva forte', 'showers'],
    [[66, 67], 'Chuva congelante', 'showers'],
    [[71, 73, 75, 77], 'Neve', 'snow'],
    [[80], 'Pancadas fracas', 'showers-scattered'],
    [[81], 'Pancadas de chuva', 'showers'],
    [[82], 'Pancadas fortes', 'showers'],
    [[85, 86], 'Pancadas de neve', 'snow'],
    [[95], 'Trovoada', 'storm'],
    [[96, 99], 'Trovoada com granizo', 'storm'],
];

export function describe(code, isDay = true) {
    const row = CONDITIONS.find(([codes]) => codes.includes(code));
    if (!row)
        return {text: 'Tempo indefinido', icon: 'weather-overcast-symbolic'};
    const [, text, day, night = day] = row;
    return {text, icon: `weather-${isDay ? day : night}-symbolic`};
}

// Os dados ficam sempre em Celsius; a unidade escolhida só muda o texto
export function formatTemperature(celsius, unit) {
    const value = Math.round(unit === 'fahrenheit' ? celsius * 9 / 5 + 32 : celsius);
    return `${value || 0}°`; // evita "-0°"
}

// Intensidade visual da chuva e da neve, de 0 a 1
export function precipitation(code) {
    if ([71, 73, 75, 77, 85, 86].includes(code))
        return {rain: 0, snow: 1};
    if (code < 51)
        return {rain: 0, snow: 0};
    return {rain: {51: 0.4, 53: 0.5, 55: 0.6, 61: 0.6, 80: 0.6}[code] ?? 1, snow: 0};
}

const isWet = code => code >= 51;

// A frase que responde "preciso de guarda-chuva?"
export function summarize({now, hours, at}) {
    const snowing = precipitation(now.code).snow > 0;
    const what = snowing ? 'neve' : 'chuva';
    if (isWet(now.code)) {
        for (let i = 1; i <= 24; i++) {
            if (!isWet(hours.code[i]) && hours.rain[i] < 50)
                return `A ${what} deve parar ${at(hours.time[i])}`;
        }
        return `${snowing ? 'Neve' : 'Chuva'} pelas próximas 24 horas`;
    }
    for (let i = 1; i <= 24; i++) {
        if (hours.rain[i] >= 50)
            return `${precipitation(hours.code[i]).snow ? 'Neve' : 'Chuva'} provável ${at(hours.time[i])}`;
    }
    const most = Math.max(...hours.rain.slice(1, 25));
    return most < 15 ? 'Sem chuva nas próximas 24h' : `Até ${most}% de chance de chuva em 24 horas`;
}
