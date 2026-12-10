// SPDX-License-Identifier: GPL-2.0-or-later
// Janela de preferências: local e unidade de temperatura.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup?version=3.0';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {fetchJson} from './http.js';

const SEARCH_DELAY_MS = 400;
const UNITS = ['celsius', 'fahrenheit'];

const LocationGroup = GObject.registerClass(
class ClimaAgoraLocationGroup extends Adw.PreferencesGroup {
    _init(settings) {
        super._init({title: 'Local'});
        this._settings = settings;
        this._session = new Soup.Session({timeout: 15});
        this._cancellable = null;
        this._delayId = 0;
        this._results = [];

        this._current = new Adw.ActionRow({use_markup: false});
        this._automatic = new Gtk.Button({label: 'Detectar pelo IP', valign: Gtk.Align.CENTER});
        this._automatic.connect('clicked', () => settings.reset('location'));
        this._current.add_suffix(this._automatic);
        this.add(this._current);

        this._search = new Adw.EntryRow({title: 'Buscar cidade'});
        this._search.connect('changed', () => this._searchLater());
        this._search.connect('entry-activated', () => this._searchNow());
        this.add(this._search);

        this._changedId = settings.connect('changed::location', () => this._showCurrent());
        this._showCurrent();
    }

    _showCurrent() {
        const location = this._settings.get_value('location').deepUnpack();
        this._current.title = location ? location[0] : 'Automático';
        this._current.subtitle = location
            ? 'Local escolhido por você'
            : 'Local aproximado, obtido pelo seu IP';
        this._automatic.visible = location !== null;
    }

    _searchLater() {
        this._cancelSearch();
        if (this._search.text.trim().length < 2) {
            this._showResults([]);
            return;
        }
        this._delayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SEARCH_DELAY_MS, () => {
            this._delayId = 0;
            this._searchNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _searchNow() {
        this._cancelSearch();
        const name = this._search.text.trim();
        if (name.length < 2)
            return;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        let rows;
        try {
            const {results = []} = await fetchJson(this._session,
                'https://geocoding-api.open-meteo.com/v1/search' +
                `?name=${encodeURIComponent(name)}&count=6&language=pt&format=json`, cancellable);
            rows = results.length
                ? results.map(place => this._placeRow(place))
                : [this._messageRow('Nenhuma cidade encontrada', 'Confira a grafia ou tente uma cidade próxima.')];
        } catch {
            rows = [this._messageRow('Não deu para buscar a cidade', 'Confira a internet e tente de novo.')];
        }
        // outra busca começou, ou a janela fechou, enquanto esta esperava
        if (!cancellable.is_cancelled())
            this._showResults(rows);
    }

    _placeRow({name, admin1, country, latitude, longitude}) {
        const row = new Adw.ActionRow({
            use_markup: false,
            title: name,
            subtitle: [admin1, country].filter(Boolean).join(', '),
            activatable: true,
        });
        row.connect('activated', () => {
            this._settings.set_value('location', new GLib.Variant('m(sdd)', [name, latitude, longitude]));
            this._search.text = '';
        });
        return row;
    }

    _messageRow(title, subtitle) {
        return new Adw.ActionRow({title, subtitle});
    }

    _showResults(rows) {
        this._results.forEach(row => this.remove(row));
        this._results = rows;
        rows.forEach(row => this.add(row));
    }

    _cancelSearch() {
        if (this._delayId) {
            GLib.source_remove(this._delayId);
            this._delayId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
    }

    close() {
        this._cancelSearch();
        this._settings.disconnect(this._changedId);
    }
});

export default class ClimaAgoraPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();

        const location = new LocationGroup(settings);
        page.add(location);

        const temperature = new Adw.PreferencesGroup({title: 'Temperatura'});
        const unit = new Adw.ComboRow({
            title: 'Unidade',
            model: Gtk.StringList.new(['Celsius (°C)', 'Fahrenheit (°F)']),
            selected: UNITS.indexOf(settings.get_string('temperature-unit')),
        });
        unit.connect('notify::selected', () =>
            settings.set_string('temperature-unit', UNITS[unit.selected]));
        temperature.add(unit);
        page.add(temperature);

        window.add(page);
        window.connect('close-request', () => {
            location.close();
            return false;
        });
    }
}
