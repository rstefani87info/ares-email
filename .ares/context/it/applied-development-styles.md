# Stili di sviluppo applicati — @ares/email

## Standard di programmazione

- Modulo **ESM** (`"type": "module"`) con entrypoint root `index.js`.
- Codice self-contained: implementazione raw dei protocolli email su `node:net` e `node:tls` (nessuna dipendenza SMTP/IMAP/POP3 esterna).
- Convenzione aReS: export delle classi (`EmailChannel extends Channel`) e costanti (`EmailProtocols`).
- Nessuno strumento di build/transpile: JS nativo ESM.

## Contratto directory / file

```text
email/
├─ index.js        # MANUALE  — intera implementazione email engine
├─ package.json    # MANUALE
├─ README.md       # MANUALE
├─ .gitignore      # MANUALE
├─ .git/           # GENERATO (locale)
└─ .ares/
   ├─ context/     # MANUALE   — doc di contesto (prodotto)
   ├─ docs/{en,it} # MANUALE   — documentazione
   └─ tasks/       # MANUALE   — task canonici
```

## Generato automaticamente vs Manuale

### Generato automaticamente (non committare)

- `.git/` (locale).

### Manuale (scritto a mano, NON rigenerare/sovrascrivere)

- `index.js` (intera implementazione email engine da conservare).
- `package.json`, `README.md`, `.gitignore`.
- Tutti i file dentro `.ares/` (context, docs, tasks).

Nessuna directory di build/dist; il modulo è una libreria pura importabile.
