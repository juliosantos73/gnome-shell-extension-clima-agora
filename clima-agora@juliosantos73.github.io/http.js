// SPDX-License-Identifier: GPL-2.0-or-later
// Busca de JSON, usada pela extensão e pelas preferências.

import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

export function fetchJson(session, url, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        msg.request_headers.append('User-Agent', 'clima-agora-gnome-extension/1');
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.get_status() !== Soup.Status.OK)
                    throw new Error(`HTTP ${msg.get_status()} em ${msg.get_uri().get_host()}`);
                resolve(JSON.parse(new TextDecoder().decode(bytes.get_data())));
            } catch (e) {
                reject(e);
            }
        });
    });
}
