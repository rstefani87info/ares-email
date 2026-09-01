# Panoramica CLI — @ares/email

## Stato

Questo modulo **non ha una CLI binaria** (`package.json` senza `bin`). È una libreria email importabile.

## Comandi (npm scripts)

| Comando | Scopo |
|---|---|
| `npm test` | Placeholder (nessun test definito, ritorna errore). |

## API runtime (import)

```js
import { EmailChannel, EmailProtocols } from "@ares/email";

const channel = new EmailChannel({
  smtp: { host: "smtp.example.com", port: 587, auth: { user: "...", pass: "..." } },
  imap: { host: "imap.example.com", port: 993, secure: true, auth: { user: "...", pass: "..." } },
  pop3: { host: "pop3.example.com", port: 995, secure: true, auth: { user: "...", pass: "..." } },
});

await channel.send(message);
const received = await channel.receive({ max: 10 });
await channel.reply(message, "risposta");
await channel.forward(message, "dest@example.com");
await channel.softDelete(message);
await channel.restore(message);
await channel.deletePhysical(message);
```
