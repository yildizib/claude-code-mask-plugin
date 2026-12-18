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
| `PASSWORD` | the password inside a connection string (`postgres://user:pass@host`) |
| `IP` | IPv4 addresses (except `127.0.0.1` and `0.0.0.0`) |
| `WEBHOOK` | Slack webhook URLs; more keys: Stripe `sk_live_`, npm, SendGrid, GitLab, Hugging Face, Google OAuth, Twilio (under `API_KEY`) |
| `VKN` / `PASSPORT` / `PLATE` / `CVV` | the value after `vergi no`, `pasaport no`, `plaka`, `cvv` / `güvenlik kodu` |
| `AMOUNT` | money after `maaş`, `ücret`, `gelir`, `bakiye`, `ciro`, `kazanç`, `prim`, `borç`, `limit`, `satış rakamı/tutarı`, `salary`, `balance`, `revenue`: `5 milyon`, `85.000 TL`, `₺42.500,50`. Needs a unit or 4+ digits; years like `2026` are kept |
| `BIRTHDATE` | the date after `doğum tarihi`, `doğum günü`, `dob`: `14.03.1988`, `1990-05-02`, `5 Mart 1985` |
| `TCKN` / `CARD` (keyword) | the number after `TC kimlik no`, `tckn`, `kart no`, even if the checksum fails |
| `TERM` | your own rules (see below) |

### Your own rules (panel and `/mask`)

Run `/mask` to open the **Mask** panel. Type a rule and press Enter; each rule has a `sil` (delete) button. Rules are stored across sessions.

| You type | Effect |
|---|---|
| `Proje Atlas` | replaced with `[MASKED:TERM]` |
| `ibrahim yıldız -> MÜŞTERİ_1` | replaced with exactly `MÜŞTERİ_1` (key -> value) |
| `/ABC-\d+/ -> [PROJE]` | regular expression: every match becomes `[PROJE]` |

Matching ignores case, including Turkish `i`/`İ`/`ı`/`I`; longer rules win. Without the panel: `/mask add <rule>`, `/mask rm <no>`, `/mask list`.

The plugin config menu also has a **Custom terms** field (`a -> B; c`) with the same term syntax, for rules you want kept in settings.

## Files (Word, Excel, PowerPoint, CSV, TXT)

When a prompt carries a `.docx`, `.xlsx`, `.xlsm`, `.pptx`, `.csv` or `.txt` file (an attachment, an `@path` in the text, or a `Read` of that path), the mod reads its text with the system `python3`, runs the same rules over it and, if anything sensitive is found, asks **before** sending: it names the file and counts the findings by type (never the values) and offers *Gönder* / *Vazgeç*. A file's contents cannot be masked, so *Gönder* sends it as is. Dismissing the dialog cancels. Each file is asked once per session. Files it cannot read (no `python3`, PDFs, images) are passed through unchecked.

## Names with a local NER model (optional, off by default)

Rules cannot know that "ibni haldun" is a person. With a small Turkish NER model (`savasy/bert-base-turkish-ner-cased`) running on your machine, the mod also masks people (`[MASKED:PERSON]`), and optionally organisations (`ORG`) and places (`LOCATION`) in your prompts. Nothing leaves your computer.

Setup:

```bash
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python -r ner/requirements.txt
```

Then set the plugin option **NER Python** to the absolute path of `.venv/bin/python` (and **NER labels**, default `PER`; use `PER,ORG,LOC` for all three). At session start the mod launches `ner/server.py` on `127.0.0.1:47615`; it loads the model once (the first run downloads ~440 MB) and exits after 30 idle minutes.

If the server is not ready the mod only applies the rules and shows one toast, so a prompt typed in the first seconds of a session may reach the model without names masked. Measured on 8 sample sentences: 6-46 ms per call once warm; it also marks organisations such as "yıldız holding", which is why only people are masked by default. NER also runs over Bash output (stdout and stderr) and over the text of scanned Word/Excel/CSV files, so a file holding only a person's name now triggers the send warning too. Text longer than 60,000 characters gets the rules only in a prompt or Bash output (the first 60,000 characters of a file get NER); each Bash call adds a few tens of milliseconds.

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
