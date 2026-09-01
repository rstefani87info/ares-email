# Obiettivi del modulo @ares/email

## Introduzione

`@ares/email` è l'**Email engine** del framework aReS, descritto in `package.json` come "Email engine". È un modulo ESM (`"type": "module"`) con entrypoint root `index.js`.

Il modulo implementa un client e-mail nativo (senza dipendenze SMTP/POP/IMAP di terze parti) costruito sopra il modello messaggi di `@ares/messaging` (`Message`, `Channel`).

## Obiettivi principali

- Inviare messaggi e-mail tramite **SMTP** (con STARTTLS, TLS, AUTH PLAIN/LOGIN).
- Ricevere messaggi tramite **IMAP** e **POP3**.
- Costruire/parsing di messaggi **MIME** (header RFC 2047, RFC 2231, quoted-printable, base64, multipart).
- Esporre un canale `EmailChannel` compatibile col sistema di messaggistica aReS.

## Responsabilità

- Implementazione `smtpSend`, `pop3Receive`, `imapReceive`, `imapFlagUpdate`, `pop3Delete` (protocolli di rete raw su `node:net`/`node:tls`).
- Costruzione MIME (`buildMimeMessage`, `dotStuff`, `encodeHeaderValue`/`decodeHeaderValue`, `encodeRfc2231Param`, `chunkString`).
- Estrazione del corpo "migliore" (`extractBestTextBody`, `htmlToText`) dai messaggi multipart.
- Classe `EmailChannel extends Channel` con API `send`, `receive`, `softDelete`, `restore`, `deletePhysical`, `forward`, `reply`.
- Costante `EmailProtocols` (SMTP/IMAP/POP3).

## Cosa NON fa

- Non usa librerie e-mail standard (nodemailer): tutto self-contained su socket.
- Non fornisce un CLI binario (`package.json` senza `bin`).
- Non gestisce template e-mail o recapiti grafici.
