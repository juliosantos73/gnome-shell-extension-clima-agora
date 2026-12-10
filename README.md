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

1. Baixe o arquivo `.zip` da [versão mais recente](https://github.com/juliosantos73/gnome-shell-extension-clima-agora/releases/latest).
2. Na pasta do download, instale:

   ```bash
   gnome-extensions install --force clima-agora@juliosantos73.github.io.shell-extension.zip
   ```

3. Saia da sessão e entre de novo, para o GNOME encontrar a extensão.
4. Ative:

   ```bash
   gnome-extensions enable clima-agora@juliosantos73.github.io
   ```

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
