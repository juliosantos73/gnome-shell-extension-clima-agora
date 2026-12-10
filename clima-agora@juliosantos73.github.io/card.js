// SPDX-License-Identifier: GPL-2.0-or-later
// O cartão do menu: um céu que acompanha o horário escolhido, sobre um relevo
// formado pela temperatura das próximas 24 horas.

import Atk from 'gi://Atk';
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {bodies, clamp, daylight, heatColor, landColor, mix, random, sample, skyColors} from './sky.js';
import {describe, formatTemperature, precipitation, summarize} from './forecast.js';

const W = 420, H = 424, RADIUS = 20;
const SPAN = 24;                       // horas no relevo
const X0 = 30, X1 = W - 30;            // primeira e última hora
const CREST_TOP = 196, CREST_BOTTOM = 262;
const WATER_BASE = 342, WATER_MAX = 46;
const SCRUB_TOP = 180;
const FALL = 280;                      // altura que se repete na chuva e na neve
const SLANT = 0.16;

// x, y, largura, velocidade; a nuvem i aparece conforme a cobertura aumenta
const CLOUDS = [
    [262, 104, 128, 15], [330, 58, 116, -12], [218, 150, 108, 10], [346, 138, 120, 14], [226, 34, 112, -9],
];

const WHITE = [1, 1, 1];
const hourX = h => X0 + (X1 - X0) * h / SPAN;

function setColor(cr, c, alpha = 1) {
    cr.setSourceRGBA(c[0], c[1], c[2], alpha);
}

function gradient(x0, y0, x1, y1, stops) {
    const g = new Cairo.LinearGradient(x0, y0, x1, y1);
    for (const [offset, c, a = 1] of stops)
        g.addColorStopRGBA(offset, c[0], c[1], c[2], a);
    return g;
}

function cardPath(cr) {
    const r = RADIUS, q = Math.PI / 2;
    cr.newSubPath();
    cr.arc(W - r, r, r, -q, 0);
    cr.arc(W - r, H - r, r, 0, q);
    cr.arc(r, H - r, r, q, 2 * q);
    cr.arc(r, r, r, 2 * q, 3 * q);
    cr.closePath();
}

export const ClimaCard = GObject.registerClass({
    GTypeName: 'ClimaAgoraCard',
    Signals: {'refresh': {}, 'settings': {}},
}, class ClimaCard extends St.Widget {
    _init(textScale, unit) {
        // Tudo é desenhado em unidades lógicas e ampliado pela escala da tela
        // e pelo tamanho de texto escolhido nas configurações de acessibilidade.
        const theme = St.ThemeContext.get_for_stage(global.stage);
        const scale = theme.scale_factor * textScale;

        super._init({style_class: 'clima-card', width: Math.round(W * scale), height: Math.round(H * scale)});
        this._scale = scale;
        this._textScale = textScale;
        this._unit = unit;
        this._data = null;
        this._time = Date.now() / 1000;
        this._picked = null;
        this._animated = false;

        this._sky = this._canvas(this, 0, 0, W, H, cr => this._paintSky(cr));

        const air = new St.Widget({clip_to_allocation: true});
        this._place(air, 0, 10, W, H - 40);
        this.add_child(air);
        this._rain = this._canvas(air, -60, -FALL, W + 120, FALL * 2, cr => this._paintRain(cr));
        this._snow = this._canvas(air, -60, -FALL, W + 120, FALL * 2, cr => this._paintSnow(cr));
        this._clouds = CLOUDS.map(([x, y, w]) => {
            const cloud = this._canvas(air, x, y - 10, w, w * 0.5, cr => this._paintCloud(cr, w));
            cloud.opacity = 0;
            return cloud;
        });
        this._bolt = this._canvas(air, 318, 140, 40, 66, cr => this._paintBolt(cr));
        this._fog = this._canvas(air, 0, 170, W, 100, cr => this._paintFog(cr));
        for (const layer of [this._rain, this._snow, this._bolt, this._fog])
            layer.opacity = 0;

        this._land = this._canvas(this, 0, 0, W, H, cr => this._paintLand(cr));
        this._buildText();
        this._buildScrubber();
        this.connect('destroy', () => this._stopTravel());
        this.showMessage('Buscando a previsão', 'Isso leva alguns segundos.');
    }

    // --- montagem -------------------------------------------------------

    _place(actor, x, y, w, h) {
        const s = this._scale;
        actor.set_position(Math.round(x * s), Math.round(y * s));
        if (w)
            actor.set_size(Math.round(w * s), h ? Math.round(h * s) : -1);
    }

    _canvas(parent, x, y, w, h, paint) {
        const area = new St.DrawingArea();
        this._place(area, x, y, w, h);
        area.connect('repaint', () => {
            const cr = area.get_context();
            cr.scale(this._scale, this._scale);
            paint(cr);
            cr.$dispose();
        });
        parent.add_child(area);
        return area;
    }

    _label(x, y, size, {width = 0, style = '', cls = ''} = {}) {
        const label = new St.Label({style_class: `clima-text ${cls}`});
        label.style = `font-size: ${(size * this._textScale).toFixed(1)}px; ${style}`;
        this._place(label, x, y, width);
        this.add_child(label);
        return label;
    }

    // Rótulo do gráfico, centralizado em x; devolve o rótulo e a caixa que o posiciona
    _tag(size, {style = '', cls = ''} = {}) {
        const label = new St.Label({
            style_class: `clima-text ${cls}`,
            style: `font-size: ${(size * this._textScale).toFixed(1)}px; ${style}`,
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
        });
        const box = new St.Bin({child: label});
        this.add_child(box);
        return {
            label, box,
            moveTo: (x, y) => this._place(box, x - 50, y, 100),
        };
    }

    _buildText() {
        this._where = this._label(24, 19, 14, {width: 180, style: 'font-weight: 600;'});
        this._temp = this._label(20, 36, 70, {style: 'font-weight: 300;'});
        this._desc = this._label(24, 122, 14, {width: 250, style: 'font-weight: 600;'});
        this._feels = this._label(24, 141, 13, {width: 200});
        this._summary = this._label(24, 159, 13, {width: 270});

        this._refreshButton = new St.Button({
            style_class: 'clima-button',
            can_focus: true,
            accessible_name: 'Atualizar',
        });
        const row = new St.BoxLayout({style: `spacing: ${Math.round(6 * this._textScale)}px;`});
        this._status = new St.Label({
            style_class: 'clima-text',
            style: `font-size: ${(12 * this._textScale).toFixed(1)}px;`,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._refreshIcon = new St.Icon({
            icon_name: 'view-refresh-symbolic',
            icon_size: Math.round(14 * this._textScale),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._refreshIcon.set_pivot_point(0.5, 0.5);
        row.add_child(this._status);
        row.add_child(this._refreshIcon);
        this._refreshButton.set_child(row);
        this._refreshButton.connect('clicked', () => this.emit('refresh'));

        const settingsButton = new St.Button({
            style_class: 'clima-button',
            can_focus: true,
            accessible_name: 'Preferências',
            child: new St.Icon({
                icon_name: 'emblem-system-symbolic',
                icon_size: Math.round(14 * this._textScale),
            }),
        });
        settingsButton.connect('clicked', () => this.emit('settings'));

        const buttons = new St.BoxLayout();
        buttons.add_child(this._refreshButton);
        buttons.add_child(settingsButton);
        buttons.add_constraint(new Clutter.AlignConstraint({
            source: this, align_axis: Clutter.AlignAxis.X_AXIS, factor: 0.965,
        }));
        this._place(buttons, 0, 13);
        this.add_child(buttons);

        this._hours = Array.from({length: SPAN / 3 + 1}, (_, i) => {
            const tag = this._tag(12);
            tag.moveTo(hourX(i * 3), 348);
            return tag;
        });
        this._high = this._tag(13, {style: 'font-weight: 700;'});
        this._low = this._tag(13, {style: 'font-weight: 700;'});
        this._wet = this._tag(12, {cls: 'clima-wet'});

        this._facts = [24, 152, 280].map(x => this._label(x, 384, 13, {width: 126}));
    }

    _buildScrubber() {
        this._marker = this._canvas(this, 0, 0, 20, H, cr => this._paintMarker(cr));
        this._scrubber = new St.Widget({
            style_class: 'clima-scrubber',
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_role: Atk.Role.SLIDER,
        });
        this._place(this._scrubber, 0, SCRUB_TOP, W, 370 - SCRUB_TOP);
        this.add_child(this._scrubber);

        this._scrubber.connect('motion-event', (_a, event) => {
            this._pickAt(event);
            return Clutter.EVENT_PROPAGATE;
        });
        this._scrubber.connect('touch-event', (_a, event) => {
            this._pickAt(event);
            return Clutter.EVENT_STOP;
        });
        this._scrubber.connect('leave-event', () => {
            this._release();
            return Clutter.EVENT_PROPAGATE;
        });
        this._scrubber.connect('key-focus-in', () => this._marker.queue_repaint());
        this._scrubber.connect('key-focus-out', () => {
            this._marker.queue_repaint();
            this._release();
        });
        this._scrubber.connect('key-press-event', (_a, event) => {
            const step = {[Clutter.KEY_Left]: -1, [Clutter.KEY_Right]: 1}[event.get_key_symbol()];
            if (!step || !this._data)
                return Clutter.EVENT_PROPAGATE;
            const hour = this._picked === null ? Math.floor(this._nowHour()) : Math.round(this._picked);
            this._pick(hour + step);
            return Clutter.EVENT_STOP;
        });
    }

    // --- dados ----------------------------------------------------------

    showMessage(title, detail) {
        this._desc.text = title;
        this._summary.text = detail;
        this._place(this._summary, 24, this._data ? 159 : 143, 270);
        this._syncVisibility();
    }

    setStatus(text) {
        this._status.text = text;
    }

    setBusy(busy) {
        this._refreshIcon.remove_all_transitions();
        this._refreshIcon.rotation_angle_z = 0;
        if (busy && this._animated) {
            this._refreshIcon.ease({
                rotation_angle_z: 360,
                duration: 900,
                mode: Clutter.AnimationMode.LINEAR,
                repeatCount: -1,
            });
        }
    }

    setUnit(unit) {
        this._unit = unit;
        if (this._data)
            this.setData(this._data);
    }

    _format(celsius) {
        return formatTemperature(celsius, this._unit);
    }

    setData(data) {
        this._data = data;
        this._place(this._summary, 24, 159, 270);
        const temps = data.hours.temp.slice(0, SPAN + 1);
        const lo = Math.min(...temps), hi = Math.max(...temps);
        // um dia de temperatura estável não deve parecer uma cordilheira
        const span = Math.max(hi - lo, 7);
        const base = (hi + lo) / 2 - span / 2;
        this._crest = x => {
            const t = sample(data.hours.temp, (x - X0) / (X1 - X0) * SPAN);
            return CREST_BOTTOM - (t - base) / span * (CREST_BOTTOM - CREST_TOP);
        };

        this._hours.forEach(({label}, i) => {
            label.text = i === 0 ? 'Agora' : `${data.localHour(data.hours.time[i * 3])}h`;
        });
        for (const [tag, value] of [[this._high, hi], [this._low, lo]]) {
            const x = clamp(hourX(temps.indexOf(value)), 34, W - 34);
            tag.label.text = this._format(value);
            tag.moveTo(x, this._crest(x) + 9);
        }
        const rain = data.hours.rain.slice(0, SPAN + 1);
        this._peak = Math.max(...rain);
        const wetX = clamp(hourX(rain.indexOf(this._peak)), 52, W - 52);
        const snow = precipitation(data.hours.code[rain.indexOf(this._peak)]).snow > 0;
        this._wet.label.text = `${snow ? 'neve' : 'chuva'} ${this._peak}%`;
        this._wet.moveTo(wetX, WATER_BASE - this._peak / 100 * WATER_MAX - 17);

        this._syncVisibility();
        this._land.queue_repaint();
        if (this._picked === null)
            this._showTime(Date.now() / 1000);
        else
            this._pick(this._picked);
    }

    _syncVisibility() {
        const ready = this._data !== null;
        for (const actor of [this._temp, this._where, this._feels, this._marker, this._scrubber, ...this._facts,
            ...[this._high, this._low, ...this._hours].map(tag => tag.box)])
            actor.visible = ready;
        this._wet.box.visible = ready && this._peak >= 15;
    }

    _nowHour() {
        return clamp((Date.now() / 1000 - this._data.hours.time[0]) / 3600, 0, SPAN);
    }

    // --- escolha do horário ---------------------------------------------

    _pickAt(event) {
        if (!this._data)
            return;
        const [ok, x] = this.transform_stage_point(...event.get_coords());
        if (ok)
            this._pick((x / this._scale - X0) / (X1 - X0) * SPAN);
    }

    _pick(hour) {
        this._stopTravel();
        this._picked = clamp(hour, this._nowHour(), SPAN);
        this._showTime(this._data.hours.time[0] + this._picked * 3600);
    }

    _release() {
        if (this._picked === null)
            return;
        this._picked = null;
        this._travel(this._time, 450);
    }

    // O céu corre de um instante até agora
    _travel(from, duration) {
        this._stopTravel();
        if (!this._data)
            return;
        if (!St.Settings.get().enable_animations || !this.mapped) {
            this._showTime(Date.now() / 1000);
            return;
        }
        this._timeline = new Clutter.Timeline({
            actor: this, duration, progress_mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        this._timeline.connect('new-frame', timeline => {
            const now = Date.now() / 1000;
            this._showTime(from + (now - from) * timeline.get_progress());
        });
        this._timeline.connect('completed', () => {
            this._timeline = null;
            this._showTime(Date.now() / 1000);
        });
        this._showTime(from);
        this._timeline.start();
    }

    _stopTravel() {
        this._timeline?.stop();
        this._timeline = null;
    }

    _showTime(time) {
        this._time = time;
        const d = this._data;
        const at = clamp((time - d.hours.time[0]) / 3600, 0, SPAN);
        const i = Math.round(at);
        const picked = this._picked !== null;
        const now = picked ? {
            temp: d.hours.temp[i], feels: d.hours.feels[i], humidity: d.hours.humidity[i],
            wind: d.hours.wind[i], code: d.hours.code[i],
        } : d.now;

        this._where.text = picked ? d.when(d.hours.time[i]) : d.place;
        this._temp.text = this._format(now.temp);
        this._desc.text = describe(now.code).text;
        this._feels.text = `Sensação de ${this._format(now.feels)}`;
        this._summary.text = picked ? `Chance de chuva de ${d.hours.rain[i]}%` : summarize(d);
        const facts = [`Vento ${Math.round(now.wind)} km/h`, `Umidade ${Math.round(now.humidity)}%`, d.nextSunEvent(time)];
        this._facts.forEach((label, k) => (label.text = facts[k]));
        this._scrubber.accessible_name =
            `${picked ? this._where.text : 'Agora'}: ${this._temp.text}, ${this._desc.text}, ${this._feels.text}. ${this._summary.text}`;

        // céu
        const {sun, moon} = bodies(time, d.lat, d.lon);
        const traveling = !picked && time < d.hours.time[0];
        this._cover = (traveling || !picked && i === 0 ? d.now.cover : sample(d.hours.cover, at)) / 100;
        this._cover = clamp(this._cover, 0, 1);
        this._sun = sun;
        this._moon = moon;
        this._sky.queue_repaint();
        this._land.queue_repaint();

        this._clouds.forEach((cloud, k) => {
            cloud.opacity = clamp(this._cover * (CLOUDS.length + 1) - 0.8 - k, 0, 1) * 255;
            if (cloud.opacity > 0)
                cloud.queue_repaint();
        });
        this._setWeather(now.code);
        if (this._fog.opacity > 0 || this._fog._target > 0)
            this._fog.queue_repaint();
        this._wet.box.opacity = picked ? 0 : 255; // a linha do horário passaria por cima

        const x = hourX(picked ? at : this._nowHour());
        this._place(this._marker, x - 10, 0, 20, H);
        this._markerY = this._crest(x);
        this._markerColor = heatColor(now.temp);
        this._marker.queue_repaint();
    }

    _setWeather(code) {
        const fall = precipitation(code);
        const target = new Map([
            [this._rain, fall.rain * 255],
            [this._snow, fall.snow * 255],
            [this._fog, code === 45 || code === 48 ? 255 : 0],
            [this._bolt, code >= 95 ? 255 : 0],
        ]);
        for (const [layer, opacity] of target) {
            if (layer._target === opacity)
                continue;
            layer._target = opacity;
            layer.remove_transition('opacity');
            layer.ease({opacity, duration: 250, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        this._fallSync();
    }

    // --- movimento: só com o menu aberto ---------------------------------

    opened() {
        this._animated = St.Settings.get().enable_animations;
        if (this._animated) {
            this._clouds.forEach((cloud, k) => {
                cloud.translation_x = 0;
                cloud.ease({
                    translation_x: CLOUDS[k][3] * this._scale,
                    duration: 14000,
                    mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                    repeatCount: -1,
                    autoReverse: true,
                });
            });
        }
        if (this._data) {
            this._fallSync();
            this._travel(Date.now() / 1000 - 5 * 3600, 1100);
        }
    }

    closed() {
        this._animated = false;
        this._picked = null;
        this._stopTravel();
        this.setBusy(false);
        for (const cloud of this._clouds) {
            cloud.remove_transition('translation-x');
            cloud.translation_x = 0;
        }
        this._fallSync();
        if (this._data)
            this._showTime(Date.now() / 1000);
    }

    _fallSync() {
        for (const [layer, duration] of [[this._rain, 750], [this._snow, 9000]]) {
            const run = this._animated && layer._target > 0;
            if (run === !!layer._running)
                continue;
            layer._running = run;
            layer.remove_transition('translation-x');
            layer.remove_transition('translation-y');
            layer.translation_x = 0;
            layer.translation_y = 0;
            if (run) {
                layer.ease({
                    translation_x: -FALL * SLANT * this._scale,
                    translation_y: FALL * this._scale,
                    duration,
                    mode: Clutter.AnimationMode.LINEAR,
                    repeatCount: -1,
                });
            }
        }
    }

    // --- pintura ----------------------------------------------------------

    // Olhando para o equador: no hemisfério sul o sol anda da direita para a esquerda
    _skyPoint({altitude, hourAngle}) {
        const direction = this._data.lat < 0 ? -1 : 1;
        return [
            W * (0.72 + direction * hourAngle / 90 * 0.22),
            244 - 186 * Math.sin(altitude * Math.PI / 180),
        ];
    }

    _paintSky(cr) {
        const altitude = this._sun?.altitude ?? -14;
        const cover = this._cover ?? 0;
        const [top, middle, horizon] = skyColors(altitude, cover);
        cardPath(cr);
        cr.clip();
        cr.setSource(gradient(0, 0, 0, 262, [[0, top], [0.62, middle], [1, horizon]]));
        cr.paint();
        if (!this._data)
            return;

        const stars = clamp((-altitude - 5) / 8, 0, 1) * (1 - cover);
        if (stars > 0) {
            const next = random(73);
            for (let i = 0; i < 90; i++) {
                const x = next() * W, y = next() * 240, size = next(), glow = next();
                setColor(cr, WHITE, stars * (0.25 + 0.6 * glow) * (1 - y / 300));
                cr.arc(x, y, 0.4 + size * size * 0.9, 0, 2 * Math.PI);
                cr.fill();
            }
        }
        if (this._moon.altitude > -6)
            this._paintMoon(cr, altitude, cover);
        if (altitude > -10)
            this._paintSun(cr, altitude, cover);
    }

    _paintSun(cr, altitude, cover) {
        const [x, y] = this._skyPoint(this._sun);
        const low = clamp(1 - altitude / 22, 0, 1);
        const color = mix([1, 0.96, 0.8], [1, 0.74, 0.42], low);
        const strength = 1 - cover * cover * 0.8;
        const reach = 70 + 70 * low;
        const glow = new Cairo.RadialGradient(x, y, 12, x, y, reach);
        glow.addColorStopRGBA(0, ...color, 0.55 * strength * clamp((altitude + 10) / 10, 0, 1));
        glow.addColorStopRGBA(1, ...color, 0);
        cr.setSource(glow);
        cr.arc(x, y, reach, 0, 2 * Math.PI);
        cr.fill();
        setColor(cr, color, strength);
        cr.arc(x, y, 19, 0, 2 * Math.PI);
        cr.fill();
    }

    _paintMoon(cr, sunAltitude, cover) {
        const [x, y] = this._skyPoint(this._moon);
        const r = 15;
        const alpha = (1 - 0.6 * daylight(sunAltitude)) * (1 - cover * cover * 0.85);
        const waxing = this._moon.phase <= 180;
        const phase = (waxing ? this._moon.phase : 360 - this._moon.phase) * Math.PI / 180;
        const side = waxing === this._data.lat >= 0 ? 1 : -1;

        cr.save();
        cr.translate(x, y);
        setColor(cr, WHITE, 0.07 * alpha);
        cr.arc(0, 0, r, 0, 2 * Math.PI);
        cr.fill();
        // contorno iluminado: meia-volta pela borda, volta pelo terminador
        for (let a = -90; a <= 90; a += 6)
            cr.lineTo(side * r * Math.cos(a * Math.PI / 180), r * Math.sin(a * Math.PI / 180));
        for (let a = 90; a >= -90; a -= 6)
            cr.lineTo(side * r * Math.cos(phase) * Math.cos(a * Math.PI / 180), r * Math.sin(a * Math.PI / 180));
        cr.closePath();
        setColor(cr, [0.96, 0.95, 0.88], alpha);
        cr.fill();
        cr.restore();
    }

    _paintCloud(cr, w) {
        const day = daylight(this._sun?.altitude ?? -14);
        const cover = this._cover ?? 0;
        const light = mix([0.27, 0.31, 0.42], mix(WHITE, [0.73, 0.78, 0.82], cover), day);
        const shade = mix([0.17, 0.2, 0.3], mix([0.8, 0.87, 0.94], [0.52, 0.58, 0.63], cover), day);
        const h = w * 0.5, base = h - 2;
        for (const [x, y, r] of [[0.2, 0.74, 0.22], [0.42, 0.45, 0.4], [0.66, 0.58, 0.33], [0.85, 0.78, 0.18]]) {
            cr.newSubPath();
            cr.arc(x * w, y * h, r * h, 0, 2 * Math.PI);
        }
        const r = h * 0.2;
        cr.newSubPath();
        cr.arc(w - r - 2, base - r, r, -Math.PI / 2, Math.PI / 2);
        cr.arc(r + 2, base - r, r, Math.PI / 2, 3 * Math.PI / 2);
        cr.closePath();
        cr.setSource(gradient(0, 0, 0, h, [[0.1, light, 0.95], [1, shade, 0.85]]));
        cr.fill();
    }

    // Cada gota é repetida um ciclo acima para o laço não ter emenda
    _eachFlake(count, seed, draw) {
        const next = random(seed);
        for (let i = 0; i < count; i++) {
            const x = next() * (W + 120), y = next() * FALL, size = next();
            for (const k of [0, 1])
                draw(x - k * FALL * SLANT, y + k * FALL, size);
        }
    }

    _paintRain(cr) {
        cr.setLineWidth(1.3);
        cr.setLineCap(Cairo.LineCap.ROUND);
        this._eachFlake(130, 41, (x, y, size) => {
            const length = 9 + size * 10;
            setColor(cr, [0.82, 0.91, 1], 0.22 + size * 0.36);
            cr.moveTo(x, y);
            cr.lineTo(x - length * SLANT, y + length);
            cr.stroke();
        });
    }

    _paintSnow(cr) {
        this._eachFlake(85, 59, (x, y, size) => {
            setColor(cr, WHITE, 0.25 + size * 0.4);
            cr.arc(x, y, 1 + size * 1.6, 0, 2 * Math.PI);
            cr.fill();
        });
    }

    _paintFog(cr) {
        const mist = mix([0.3, 0.34, 0.42], [0.86, 0.89, 0.91], daylight(this._sun?.altitude ?? -14));
        cr.setSource(gradient(0, 0, 0, 100, [[0, mist, 0], [0.35, mist, 0.6], [1, mist, 0.95]]));
        cr.paint();
    }

    _paintBolt(cr) {
        for (const [x, y] of [[24, 0], [8, 34], [19, 34], [12, 64], [35, 24], [23, 24], [32, 0]])
            cr.lineTo(x, y);
        cr.closePath();
        setColor(cr, [1, 0.87, 0.45], 0.95);
        cr.fill();
    }

    _paintLand(cr) {
        if (!this._data)
            return;
        const land = landColor(this._sun.altitude);
        cardPath(cr);
        cr.clip();

        const ridge = () => {
            for (let x = 0; x <= W; x += 4)
                cr.lineTo(x, this._crest(x));
        };
        ridge();
        cr.lineTo(W, H);
        cr.lineTo(0, H);
        cr.closePath();
        cr.setSource(gradient(0, CREST_TOP, 0, H, [[0, mix(land, WHITE, 0.07)], [0.55, land], [1, mix(land, [0, 0, 0], 0.25)]]));
        cr.fill();

        if (this._peak >= 15) {
            const {rain} = this._data.hours;
            cr.moveTo(0, WATER_BASE);
            for (let x = 0; x <= W; x += 4) {
                const p = clamp(sample(rain, (x - X0) / (X1 - X0) * SPAN), 0, 100);
                cr.lineTo(x, WATER_BASE - p / 100 * WATER_MAX);
            }
            cr.lineTo(W, WATER_BASE);
            cr.closePath();
            cr.setSource(gradient(0, WATER_BASE - WATER_MAX, 0, WATER_BASE, [[0, [0.36, 0.68, 0.96], 0.85], [1, [0.2, 0.46, 0.78], 0.4]]));
            cr.fill();
        }

        ridge();
        const temps = this._data.hours.temp;
        cr.setSource(gradient(X0, 0, X1, 0,
            Array.from({length: 13}, (_, i) => [i / 12, heatColor(temps[i * 2])])));
        cr.setLineWidth(2.5);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        cr.stroke();
    }

    _paintMarker(cr) {
        if (!this._data || this._markerY === undefined)
            return;
        const y = this._markerY;
        if (this._picked !== null) {
            setColor(cr, WHITE, 0.45);
            cr.setLineWidth(1);
            cr.moveTo(10, y);
            cr.lineTo(10, WATER_BASE);
            cr.stroke();
        }
        if (this._scrubber?.has_key_focus()) {
            setColor(cr, WHITE);
            cr.setLineWidth(2);
            cr.arc(10, y, 9, 0, 2 * Math.PI);
            cr.stroke();
        }
        setColor(cr, WHITE);
        cr.arc(10, y, 6, 0, 2 * Math.PI);
        cr.fill();
        setColor(cr, mix(this._markerColor, [0, 0, 0], 0.15));
        cr.arc(10, y, 3.2, 0, 2 * Math.PI);
        cr.fill();
    }
});
