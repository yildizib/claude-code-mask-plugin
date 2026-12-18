# mask

A Claude Code **mod** that keeps sensitive data away from the model.
It rewrites what you type and what shell commands print, and it blocks access to secret files.

## What it does

| Where | Behaviour |
|---|---|
| Your prompt (`prompt.submit`) | Sensitive values are replaced with `[MASKED:TYPE]` before the message reaches the model. A short toast tells you something was masked. Slash commands are left alone. |
| `Bash` output (`tool.call`) | stdout and stderr are masked the same way. |
| `Read` / `Edit` / `Write` | Denied for dotenv files, SSH private keys, `*.pem`, `*.p12`, `credentials.json`, `.npmrc`, `.netrc`. |
| `Bash` commands | Denied if they mention a dotenv file or an SSH private key (even inside a heredoc or an echo). |

### What gets masked

| Tag | Examples |
|---|---|
| `API_KEY` | `sk-...`, `sk-ant-...`, `ghp_...`, `github_pat_...`, `xox*-...`, `AKIA...`, `AIza...` |
| `TOKEN` / `JWT` / `PRIVATE_KEY` | `Bearer ...`, `eyJ...` JWTs, PEM private key blocks |
| `SECRET` | the value in `*_PASSWORD=`, `*_TOKEN=`, `*_SECRET=`, `*_API_KEY=` style assignments, and the value after `şifre`, `parola`, `pin`, `password`, `pass`, `secret`, `token` (with `:` or `=` any value of 4+ characters; with only a space, the value must contain a digit, so "token limit" is kept) |
| `EMAIL` | `name@example.com` |
| `PHONE` | Turkish mobile numbers (`0532 123 45 67`, `+90 ...`) and other `+country` numbers |
| `TCKN` | 11-digit Turkish ID numbers, checksum-validated (random 11-digit numbers are kept) |
| `IBAN` | `TR33 0006 ...` and other countries |
| `CARD` | 13-19 digit card numbers that pass the Luhn check |
| `TERM` | your own words (see below) |

### Custom terms (key -> value)

The plugin has one setting, **Custom terms** (`terms`), shown in the plugin config menu at install time and editable later (a change reloads the mod). Separate entries with `;`:

```
ibrahim yıldız -> MÜŞTERİ_1; Proje Atlas
```

- `Proje Atlas` alone is replaced with `[MASKED:TERM]`.
- `ibrahim yıldız -> MÜŞTERİ_1` is replaced with exactly `MÜŞTERİ_1`, so the model can still tell customers apart.
- Matching ignores case, including Turkish `i`/`İ`/`ı`/`I`. Longer entries win over shorter ones.

## Limitations

- Only the model-bound text is masked. Whether the original text still shows in the on-screen chat history is untested.
- Output of `Read`, `Grep` and MCP tools is not masked (`Read` is blocked on secret files instead).
- Pattern based: unusual secret formats can slip through. Treat it as a safety net, not a guarantee.

## Requirements

- Claude Code with mod (hooks module) support. Developed on **Claude Code 2.1.352** and confirmed working on **2.1.345** (loaded with `--plugin-dir`). The one-step `/plugin install` line below needs **2.1.275 or later**; the earliest version with mod support itself has not been checked, so older builds may not work.
- Mods must be allowed in your session (Claude Code asks "Turn on the mods..." the first time one loads).

## Install

From GitHub (replace `<owner>/<repo>` with this repository), in one step on Claude Code 2.1.275 or later:

```
/plugin install mask --marketplace <owner>/<repo>
```

Or try it locally without installing:

```bash
claude --plugin-dir /path/to/claude-code-mask-plugin
```

Run `/reload-plugins` after changing files.

## Develop

```bash
claude plugin validate .
```

Layout: `.claude-plugin/plugin.json` (manifest), `.claude-plugin/marketplace.json` (install catalog), `hooks/hooks.json` and `hooks/register.tsx` (the mod).
