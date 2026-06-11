# StatusFlow PC

Versão **para computador (Windows)** do StatusFlow — automatiza a publicação de imagens no
**Status do WhatsApp** direto do PC, sem emulador. Feito com **Electron** (interface nativa) +
**Baileys** (conexão com o WhatsApp via QR Code, igual ao WhatsApp Web).

## Recursos
- Selecionar uma pasta e escolher imagens (JPG, JPEG, PNG, WEBP) em grade.
- Fila com pré-visualização, status e **arrastar para reordenar**.
- Agendamento por **horário específico** ou **intervalo automático** (ex.: de 2 em 2 horas).
- Controle: iniciar, pausar, continuar, cancelar, limpar, repetir fila.
- Histórico com motivo de erro e "tentar novamente".
- Notificações do Windows.
- Conexão ao WhatsApp por QR Code; sessão salva localmente.
- Tema escuro (azul-marinho + verde WhatsApp). Tudo fica **apenas no seu computador**.

## Como rodar
```powershell
cd "C:\Users\yMarcos\Desktop\Jamal Pc"
npm install    # só na primeira vez
npm start
```

1. Abra a aba **Conexão** → clique em **Conectar / Gerar QR**.
2. No celular: WhatsApp → **Aparelhos conectados** → **Conectar um aparelho** → aponte para o QR.
3. Vá em **Início** → **Selecionar pasta** → escolha as imagens → **Adicionar à fila**.
4. **Agendar** → defina horário/intervalo → **Salvar**.
5. **Iniciar automação**. Nos horários definidos, as imagens são postadas no seu Status.

## Gerar um instalador .exe (opcional)
```powershell
npm install --save-dev electron-builder
npm run dist
```
O instalador aparece na pasta `dist/`.

## Arquitetura
```
src/
├── main/
│   ├── main.js        # processo principal do Electron, IPC, protocolo de imagens
│   ├── preload.js     # ponte segura renderer <-> main
│   ├── store.js       # persistência local (JSON): fila, config, histórico
│   ├── images.js      # leitura das imagens da pasta
│   ├── whatsapp.js    # conexão/postagem via Baileys
│   └── scheduler.js   # lógica de agendamento e automação
└── renderer/
    ├── index.html     # interface
    ├── styles.css     # tema escuro + verde WhatsApp
    └── renderer.js    # lógica da UI
```

## Aviso importante
O Baileys é uma biblioteca **não-oficial** do WhatsApp. Automatizar sua conta pode violar os
Termos de Serviço do WhatsApp e existe risco de bloqueio da conta. Use de forma moderada e
**por sua conta e risco**. O app não envia nada para servidores externos.
