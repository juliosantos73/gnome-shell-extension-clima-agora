# Clima Agora

Extensão do GNOME Shell (45–51) que mostra a temperatura atual na barra superior e,
ao clicar, as condições atuais e a previsão para as próximas 12 horas.
Os dados vêm da [Open-Meteo](https://open-meteo.com), que não exige chave de API.

## Instalação

```bash
ln -s "$PWD/clima-agora@juliosantos73.github.io" ~/.local/share/gnome-shell/extensions/
gnome-extensions enable clima-agora@juliosantos73.github.io
```

No Wayland, saia da sessão e entre de novo para carregar a extensão.

## Localização

A localização é detectada pelo IP. Para fixar um local, crie
`~/.config/clima-agora/config.json`:

```json
{"latitude": 41.15, "longitude": -8.61, "name": "Porto"}
```

## Desenvolvimento

Para testar sem fechar a sessão, abra um GNOME Shell de teste numa janela:

```bash
sudo dnf install mutter-devkit   # uma vez
./scripts/dev.sh
```

Edite o código, feche a janela e rode o script de novo.

## Licença

GPL-2.0-or-later. Veja [LICENSE](LICENSE).
