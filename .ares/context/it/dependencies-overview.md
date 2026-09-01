# Dipendenze — @ares/email

## Dipendenze @ares/* usate

| Modulo | Perché |
|---|---|
| `@ares/messaging` | Fornisce le classi `Message` e `Channel` base su cui `EmailChannel` si estende. Importato con fallback (`../messaging/index.js`) per sviluppo locale. |

## Dipendenze esterne rilevanti

Nessuna dipendenza esterna per protocolli email: il modulo implementa direttamente i socket SMTP/IMAP/POP3 su `node:net` e `node:tls` di Node.js.

## Dipendenze @ares/* (dev)

| Modulo | Perché |
|---|---|
| `@ares/scd` | Strumenti SCD per analisi/generazione documentazione. |

## Chi dipende da questo modulo

Nessun altro modulo aReS dichiara `@ares/email` come dipendenza nei relativi `package.json` (ad oggi). Il modulo è progettato per essere usato dai moduli applicativi che necessitano di invio/ricezione email.
