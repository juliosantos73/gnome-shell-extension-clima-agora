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

import {ClimaCard} from './card.js';
import {describe, forecastUrl, parseForecast} from './forecast.js';

const REFRESH_SECONDS = 15 * 60;          // atualiza o clima a cada 15 min
const RETRY_SECONDS = 60;                 // tenta de novo logo após uma falha
const STALE_SECONDS = 10 * 60;            // ao abrir o menu, atualiza se passou disto
const LOCATION_TTL_SECONDS = 3 * 60 * 60; // redetecta a localização a cada 3 h

const CONFIG_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'clima-agora', 'config.json']);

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

function readFile(path, cancellable) {
    return new Promise((resolve, reject) => {
        Gio.File.new_for_path(path).load_contents_async(cancellable, (file, res) => {
            try {
                const [, contents] = file.load_contents_finish(res);
                resolve(new TextDecoder().decode(contents));
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function readConfig(cancellable) {
    try {
        const cfg = JSON.parse(await readFile(CONFIG_PATH, cancellable));
        if (typeof cfg.latitude === 'number' && typeof cfg.longitude === 'number')
            return {lat: cfg.latitude, lon: cfg.longitude, name: cfg.name ?? 'Local configurado'};
    } catch (e) {
        if (cancellable.is_cancelled())
            throw e;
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
        this._timerId = 0;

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

        // --- menu ---
        this.menu.box.add_style_class_name('clima-menu');
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._buildCard();
        // o cartão é desenhado num tamanho fixo: refaz quando a escala muda
        this._interface.connectObject('changed::text-scaling-factor', () => this._buildCard(), this);
        St.ThemeContext.get_for_stage(global.stage)
            .connectObject('notify::scale-factor', () => this._buildCard(), this);
        this.menu.connectObject('open-state-changed', (_menu, open) => {
            if (!open) {
                this._card.closed();
                return;
            }
            this._card.opened();
            if (Date.now() / 1000 - this._lastUpdate > STALE_SECONDS)
                this._refresh(false);
        }, this);

        this._refresh(false);
    }

    _buildCard() {
        this.menu.close();
        this._card?.disconnectObject(this);
        this._card?.destroy();
        this._card = new ClimaCard(this._interface.get_double('text-scaling-factor'));
        this._card.connectObject('refresh', () => this._refresh(true), this);
        this.menu.box.add_child(this._card);
        if (this._data) {
            this._card.setData(this._data);
            this._card.setStatus(`Atualizado ${this._updatedAt}`);
        }
    }

    _schedule(seconds) {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timerId = 0;
            this._refresh(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    async _getLocation(force) {
        const cfg = await readConfig(this._cancellable);
        if (cfg)
            return cfg;
        const now = Date.now() / 1000;
        if (!force && this._location && now - this._locationTime < LOCATION_TTL_SECONDS)
            return this._location;

        let loc = null;
        try {
            const j = await fetchJson(this._session, 'https://ipwho.is/', this._cancellable);
            if (j.success !== false && typeof j.latitude === 'number')
                loc = {lat: j.latitude, lon: j.longitude, name: j.city || j.country};
        } catch (e) {
            if (this._cancellable.is_cancelled())
                throw e;
        }
        if (!loc) {
            const j = await fetchJson(this._session, 'http://ip-api.com/json/', this._cancellable);
            if (j.status !== 'success')
                throw new Error('não foi possível detectar a localização');
            loc = {lat: j.lat, lon: j.lon, name: j.city || j.country};
        }
        this._locationTime = now;
        return loc;
    }

    async _refresh(force) {
        if (this._busy)
            return;
        this._busy = true;
        this._card.setBusy(true);
        try {
            this._location = await this._getLocation(force);
            const json = await fetchJson(this._session, forecastUrl(this._location), this._cancellable);
            if (this._cancellable.is_cancelled())
                return;
            this._render(parseForecast(json, this._location));
            this._schedule(REFRESH_SECONDS);
        } catch (e) {
            if (this._cancellable.is_cancelled())
                return;
            console.warn(`[Clima Agora] ${e.message}`);
            this._showFailure();
            this._schedule(RETRY_SECONDS);
        } finally {
            this._busy = false;
            if (!this._cancellable.is_cancelled())
                this._card.setBusy(false);
        }
    }

    _render(data) {
        this._panelIcon.icon_name = describe(data.now.code, data.isDay).icon;
        this._panelLabel.text = `${Math.round(data.now.temp)}°`.replace('-0°', '0°');
        this._data = data;
        this._card.setData(data);
        this._lastUpdate = Date.now() / 1000;
        this._updatedAt = GLib.DateTime.new_now_local().format('%H:%M');
        this._card.setStatus(`Atualizado ${this._updatedAt}`);
    }

    _showFailure() {
        if (this._lastUpdate) {
            this._card.setStatus(`Sem conexão desde ${this._updatedAt}`);
            return;
        }
        this._panelLabel.text = '--°';
        this._card.showMessage('Não deu para buscar a previsão', 'Confira a internet e tente de novo.');
        this._card.setStatus('Tentar de novo');
    }

    destroy() {
        this._cancellable.cancel();
        this.menu.disconnectObject(this);
        this._card.disconnectObject(this);
        this._interface.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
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
