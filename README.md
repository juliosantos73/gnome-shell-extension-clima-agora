# Clima Agora

Extensão do GNOME Shell (48–51) que mostra a temperatura na barra superior e, ao clicar,
o céu do seu local com a previsão das próximas 24 horas.

![Quatro momentos do menu: manhã limpa, pôr do sol, chuva e noite de lua](docs/cenas.png)

- **O céu** segue a altura real do sol na sua latitude. A lua aparece na posição e na fase corretas.
- **O relevo** é a temperatura das próximas 24 horas, com a máxima e a mínima marcadas.
- **A água** dentro do relevo é a chance de chuva.
- **Passe o mouse sobre o relevo** (ou use ← e → com o foco nele) para ver cada hora.

Os dados vêm da [Open-Meteo](https://open-meteo.com), que não exige chave de API.

## Instalação

```bash
./scripts/pack.sh
gnome-extensions install --force dist/clima-agora@juliosantos73.github.io.shell-extension.zip
gnome-extensions enable clima-agora@juliosantos73.github.io
```

No Wayland, saia da sessão e entre de novo para carregar a extensão.

## Preferências

Clique na engrenagem do menu para escolher:

- **Local:** busque uma cidade ou deixe a extensão detectar o local aproximado pelo seu IP.
- **Temperatura:** Celsius (°C) ou Fahrenheit (°F).

## Desenvolvimento

Para testar sem fechar a sessão, abra um GNOME Shell de teste numa janela:

```bash
sudo dnf install mutter-devkit   # uma vez
./scripts/dev.sh
```

Edite o código, feche a janela e rode o script de novo.

## Licença

GPL-2.0-or-later. Veja [LICENSE](LICENSE).
