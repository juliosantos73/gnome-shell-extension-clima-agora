// SPDX-License-Identifier: GPL-2.0-or-later
// Clima Agora — extensão do GNOME Shell
// Mostra a temperatura atual na barra superior e, ao clicar, as condições
// atuais e a previsão para as próximas horas. Dados: https://open-meteo.com
//
// Localização: detectada pelo IP. Para fixar uma localização, crie
// ~/.config/clima-agora/config.json com:
//   {"latitude": 41.15, "longitude": -8.61, "name": "Porto"}

import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const REFRESH_SECONDS = 15 * 60;          // atualiza o clima a cada 15 min
const LOCATION_TTL_SECONDS = 3 * 60 * 60; // redetecta a localização a cada 3 h
const HOURS = 12;                          // horas de previsão no menu

const CONFIG_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'clima-agora', 'config.json']);

// Códigos WMO usados pela Open-Meteo → [descrição, ícone diurno, ícone noturno]
function describe(code, isDay) {
    const table = [
        [[0], 'Céu limpo', 'weather-clear', 'weather-clear-night'],
        [[1], 'Predominantemente limpo', 'weather-clear', 'weather-clear-night'],
        [[2], 'Parcialmente nublado', 'weather-few-clouds', 'weather-few-clouds-night'],
        [[3], 'Nublado', 'weather-overcast', 'weather-overcast'],
        [[45, 48], 'Nevoeiro', 'weather-fog', 'weather-fog'],
        [[51, 53, 55], 'Garoa', 'weather-showers-scattered', 'weather-showers-scattered'],
        [[56, 57], 'Garoa congelante', 'weather-showers-scattered', 'weather-showers-scattered'],
        [[61], 'Chuva fraca', 'weather-showers-scattered', 'weather-showers-scattered'],
        [[63], 'Chuva moderada', 'weather-showers', 'weather-showers'],
        [[65], 'Chuva forte', 'weather-showers', 'weather-showers'],
        [[66, 67], 'Chuva congelante', 'weather-showers', 'weather-showers'],
        [[71, 73, 75, 77], 'Neve', 'weather-snow', 'weather-snow'],
        [[80], 'Pancadas de chuva fracas', 'weather-showers-scattered', 'weather-showers-scattered'],
        [[81], 'Pancadas de chuva', 'weather-showers', 'weather-showers'],
        [[82], 'Pancadas de chuva fortes', 'weather-showers', 'weather-showers'],
        [[85, 86], 'Pancadas de neve', 'weather-snow', 'weather-snow'],
        [[95], 'Trovoada', 'weather-storm', 'weather-storm'],
        [[96, 99], 'Trovoada com granizo', 'weather-storm', 'weather-storm'],
    ];
    const row = table.find(r => r[0].includes(code));
    if (!row)
        return {text: 'Desconhecido', icon: 'weather-severe-alert-symbolic'};
    return {text: row[1], icon: `${isDay ? row[2] : row[3]}-symbolic`};
}

const round = v => `${Math.round(v)}°`;

function fetchJson(session, url, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        msg.request_headers.append('User-Agent', 'clima-agora-gnome-extension/1');
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.get_status() !== Soup.Status.OK)
                    throw new Error(`HTTP ${msg.get_status()} em ${url}`);
                resolve(JSON.parse(new TextDecoder().decode(bytes.get_data())));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function readConfig() {
    try {
        const [ok, contents] = GLib.file_get_contents(CONFIG_PATH);
        if (!ok)
            return null;
        const cfg = JSON.parse(new TextDecoder().decode(contents));
        if (typeof cfg.latitude === 'number' && typeof cfg.longitude === 'number')
            return {lat: cfg.latitude, lon: cfg.longitude, name: cfg.name ?? 'Local configurado'};
    } catch (_e) {
        // sem arquivo ou inválido: usa detecção por IP
    }
    return null;
}

const ClimaIndicator = GObject.registerClass(
class ClimaIndicator extends PanelMenu.Button {
    _init() {
        super._init(0.5, 'Clima Agora');

        this._session = new Soup.Session({timeout: 15});
        this._cancellable = new Gio.Cancellable();
        this._location = null;
        this._locationTime = 0;
        this._lastUpdate = 0;
        this._busy = false;

        // --- botão na barra ---
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this._panelIcon = new St.Icon({icon_name: 'weather-overcast-symbolic', style_class: 'system-status-icon'});
        this._panelLabel = new St.Label({
            text: '…',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'clima-panel-label',
        });
        box.add_child(this._panelIcon);
        box.add_child(this._panelLabel);
        this.add_child(box);

        // --- menu: condições atuais ---
        const currentItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const current = new St.BoxLayout({style_class: 'clima-current', x_expand: true});
        this._bigIcon = new St.Icon({icon_name: 'weather-overcast-symbolic', style_class: 'clima-big-icon'});
        const col = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER});
        this._placeLabel = new St.Label({text: 'Detectando localização…', style_class: 'clima-place'});
        this._tempLabel = new St.Label({text: '--°', style_class: 'clima-temp'});
        this._descLabel = new St.Label({text: '', style_class: 'clima-desc'});
        this._detailsLabel = new St.Label({text: '', style_class: 'clima-details'});
        col.add_child(this._placeLabel);
        col.add_child(this._tempLabel);
        col.add_child(this._descLabel);
        col.add_child(this._detailsLabel);
        current.add_child(this._bigIcon);
        current.add_child(col);
        currentItem.add_child(current);
        this.menu.addMenuItem(currentItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // --- menu: próximas horas ---
        const hoursTitle = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        hoursTitle.add_child(new St.Label({text: `PRÓXIMAS ${HOURS} HORAS`, style_class: 'clima-section-title'}));
        this.menu.addMenuItem(hoursTitle);

        const hoursItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this._hoursBox = new St.BoxLayout({style_class: 'clima-hours'});
        hoursItem.add_child(this._hoursBox);
        this.menu.addMenuItem(hoursItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // --- menu: rodapé ---
        this._footerItem = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._footerItem.label.add_style_class_name('clima-footer');
        this.menu.addMenuItem(this._footerItem);

        this.menu.addAction('Atualizar agora', () => this._refresh(true));
        this.menu.addAction('Abrir previsão completa no navegador', () => {
            const loc = this._location;
            const url = loc
                ? `https://open-meteo.com/en/docs#latitude=${loc.lat}&longitude=${loc.lon}`
                : 'https://open-meteo.com';
            Gio.AppInfo.launch_default_for_uri(url, null);
        });

        // atualiza ao abrir o menu se os dados estiverem velhos
        this.menu.connect('open-state-changed', (_m, open) => {
            if (open && Date.now() / 1000 - this._lastUpdate > 10 * 60)
                this._refresh(false);
        });

        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            this._refresh(false);
            return GLib.SOURCE_CONTINUE;
        });

        this._refresh(false);
    }

    async _getLocation(force) {
        const cfg = readConfig();
        if (cfg)
            return cfg;
        const now = Date.now() / 1000;
        if (!force && this._location && now - this._locationTime < LOCATION_TTL_SECONDS)
            return this._location;

        let loc = null;
        try {
            const j = await fetchJson(this._session, 'https://ipwho.is/', this._cancellable);
            if (j.success !== false && typeof j.latitude === 'number')
                loc = {lat: j.latitude, lon: j.longitude, name: [j.city, j.country].filter(Boolean).join(', ')};
        } catch (e) {
            if (this._cancellable.is_cancelled())
                throw e;
        }
        if (!loc) {
            const j = await fetchJson(this._session, 'http://ip-api.com/json/', this._cancellable);
            if (j.status !== 'success')
                throw new Error('não foi possível detectar a localização');
            loc = {lat: j.lat, lon: j.lon, name: [j.city, j.country].filter(Boolean).join(', ')};
        }
        this._locationTime = now;
        return loc;
    }

    async _refresh(force) {
        if (this._busy)
            return;
        this._busy = true;
        try {
            this._location = await this._getLocation(force);
            const {lat, lon} = this._location;
            const url = 'https://api.open-meteo.com/v1/forecast' +
                `?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
                '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
                '&hourly=temperature_2m,precipitation_probability,weather_code,is_day' +
                '&daily=temperature_2m_max,temperature_2m_min&forecast_days=2' +
                `&forecast_hours=${HOURS + 1}&timezone=auto`;
            const data = await fetchJson(this._session, url, this._cancellable);
            this._render(data);
            this._lastUpdate = Date.now() / 1000;
        } catch (e) {
            if (!this._cancellable.is_cancelled()) {
                console.warn(`[Clima Agora] ${e.message}`);
                this._footerItem.label.text = `Erro ao atualizar: ${e.message}`;
                if (!this._lastUpdate)
                    this._panelLabel.text = '?';
            }
        } finally {
            this._busy = false;
        }
    }

    _render(d) {
        const c = d.current;
        const info = describe(c.weather_code, c.is_day);

        this._panelIcon.icon_name = info.icon;
        this._panelLabel.text = round(c.temperature_2m);

        this._bigIcon.icon_name = info.icon;
        this._placeLabel.text = this._location.name;
        this._tempLabel.text = round(c.temperature_2m);
        let desc = info.text;
        if (d.daily?.temperature_2m_max)
            desc += `   ↑${round(d.daily.temperature_2m_max[0])} ↓${round(d.daily.temperature_2m_min[0])}`;
        this._descLabel.text = desc;
        this._detailsLabel.text =
            `Sensação ${round(c.apparent_temperature)} · Umidade ${c.relative_humidity_2m}% · ` +
            `Vento ${Math.round(c.wind_speed_10m)} km/h`;

        // previsão horária (pula a hora corrente, que já está em "agora")
        this._hoursBox.destroy_all_children();
        const h = d.hourly;
        const currentHour = c.time.slice(0, 13);
        let shown = 0;
        for (let i = 0; i < h.time.length && shown < HOURS; i++) {
            if (h.time[i].slice(0, 13) <= currentHour)
                continue;
            const hi = describe(h.weather_code[i], h.is_day[i]);
            const cell = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'clima-hour'});
            const center = {x_align: Clutter.ActorAlign.CENTER};
            cell.add_child(new St.Label({text: h.time[i].slice(11, 13) + 'h', style_class: 'clima-hour-time', ...center}));
            cell.add_child(new St.Icon({icon_name: hi.icon, style_class: 'clima-hour-icon', ...center}));
            cell.add_child(new St.Label({text: round(h.temperature_2m[i]), style_class: 'clima-hour-temp', ...center}));
            const p = h.precipitation_probability?.[i];
            cell.add_child(new St.Label({
                text: p ? `💧${p}%` : ' ',
                style_class: 'clima-hour-rain',
                ...center,
            }));
            this._hoursBox.add_child(cell);
            shown++;
        }

        const t = GLib.DateTime.new_now_local().format('%H:%M');
        this._footerItem.label.text = `Atualizado às ${t} · Open-Meteo`;
    }

    destroy() {
        this._cancellable.cancel();
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        this._session?.abort();
        this._session = null;
        super.destroy();
    }
});

export default class ClimaAgoraExtension extends Extension {
    enable() {
        this._indicator = new ClimaIndicator();
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
