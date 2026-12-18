# mask

A Claude Code **mod** that keeps sensitive data away from the model.
It rewrites what you type and what shell commands print, and it blocks access to secret files.

## Quick start

1. **Install the mod** (Claude Code 2.1.275 or later):

   ```
   /plugin install mask --marketplace yildizib/claude-code-mask-plugin
   ```

   From here the rules already work: secrets, e-mail, phone, TCKN, IBAN, cards, amounts, birth dates and your own rules (`/mask`).

2. **Optional: person names with a local model.** Clone the repository and run the setup script:

   ```bash
   git clone https://github.com/yildizib/claude-code-mask-plugin.git
   cd claude-code-mask-plugin
   ./install.sh
   ```

   The script, step by step (it asks before every download or settings change; `--yes` answers yes to all):
   1. Looks for Ollama. If it is missing it installs it: `brew install ollama` on macOS (needs Homebrew), the official installer on Linux. Windows: use WSL or install from <https://ollama.com/download> and see "Manual setup" below.
   2. Starts the Ollama server if it is not running.
   3. Pulls the model `gemma4:e2b` (about 7.5 GB) if it is not there yet.
   4. Loads the model once and checks that it answers.
   5. Sets the plugin option `llmModel` in `~/.claude/settings.json` (backup: `settings.json.bak-mask`), so the mod uses it.

   Options: `--model NAME` (another **local** model), `--no-settings` (skip step 5), `--yes`, `--help`. Cloud models (`...:cloud`) are refused.

3. **Reload and try.** In Claude Code run `/reload-plugins`, then send `selam Ahmet Bey, 2 milyon tl borcunuz var`. Claude should receive `selam [MASKED:PERSON], [MASKED:AMOUNT] borcunuz var`.

### Manual setup

If you prefer to do it yourself: install Ollama from <https://ollama.com/download>, run `ollama pull gemma4:e2b`, then set the plugin option **Local Ollama model** to `gemma4:e2b` (plugin config menu, or `pluginConfigs.mask.options.llmModel` in `~/.claude/settings.json`) and run `/reload-plugins`.

### Turning it off

Clear the **Local Ollama model** option to drop the name detection and keep the rules, or `/plugin` to disable the mod. The script installs nothing else: Ollama and the model stay until you remove them (`ollama rm gemma4:e2b`).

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
| `AMOUNT` (currency) | a number with a currency unit, no keyword needed: `2 milyon tl`, `500 ₺`, `$1.200`, `5 bin dolar`, `12 euro`; plain counts (`3 bin kişi`) are kept |
| `BIRTHDATE` | the date after `doğum tarihi`, `doğum günü`, `dob`: `14.03.1988`, `1990-05-02`, `5 Mart 1985` |
| `TCKN` / `CARD` (keyword) | the number after `TC kimlik no`, `tckn`, `kart no`, even if the checksum fails |
| `CONTACT` | the name and address lines under a heading such as `FATURA SAHİBİ`, `Alıcı`, `Bill to`, `Ship to` (up to 5 lines, until the next heading). Letters broken by a PDF (`İ`, `Ş` shown as `?`) still match |
| `PERSON` (label) | the name after `Ad Soyad:`, `Müşteri:`, `Alıcı:`, `Hesap sahibi:`, `Customer:`, `Full name:` (needs a colon, so "müşteri ile görüştük" is kept) |
| `ADDRESS` | the text after `Adres:` / `Address:`, a line holding `... Mah.`, `... Cad.`, `... Sok.`, `... Bulvarı` after a capitalised word, and a 5-digit `posta kodu` |
| `ID` | the number after `müşteri no`, `abone no`, `hesap no`, `sözleşme no`, `poliçe no`, `sicil no`, `SGK no`, `ehliyet no`, `hasta no` and similar (it must contain a digit) |
| `USER` | the value after `kullanıcı adı:` / `username:` |
| `MAC` / `WALLET` / `LOCATION` / `BIC` / `EXPIRY` | MAC addresses, `0x...` / `bc1...` wallets, latitude-longitude pairs, the code after `SWIFT` / `BIC`, card expiry after `skt` / `son kullanma` |
| `SECRET` (URL) | the value of `?token=`, `&key=`, `&signature=`, `&password=` and similar query parameters |
| `TERM` | your own rules (see below) |

### Your own rules (panel and `/mask`)

Run `/mask` to open the **Mask** panel. Type a rule and press Enter; each rule has a `sil` (delete) button. Rules are stored across sessions.

| You type | Effect |
|---|---|
| `Proje Atlas` | replaced with `[MASKED:TERM]` |
| `ali veli -> MÜŞTERİ_1` | replaced with exactly `MÜŞTERİ_1` (key -> value) |
| `/ABC-\d+/ -> [PROJE]` | regular expression: every match becomes `[PROJE]` |

Matching ignores case, including Turkish `i`/`İ`/`ı`/`I`; longer rules win. Without the panel: `/mask add <rule>`, `/mask rm <no>`, `/mask list`.

The plugin config menu also has a **Custom terms** field (`a -> B; c`) with the same term syntax, for rules you want kept in settings.

## Files, PDFs and pictures

When a prompt carries a `.docx`, `.xlsx`, `.xlsm`, `.pptx`, `.csv`, `.txt`, `.pdf` or a picture (`.png`, `.jpg`, `.gif`, `.webp`, `.bmp`), as an attachment, as an `@path` in the text, or as a `Read` of that path, the mod gets the file's text and runs the same rules (and the local model, if on) over it. If anything sensitive is found it asks **before** sending, naming the file and counting findings by type (never the values).

| File | How its text is read |
|---|---|
| Word, Excel, PowerPoint, CSV, TXT | extracted with the system `python3` |
| PDF | `pdftotext` if installed, else macOS PDFKit through `tools/pdftext.swift`. A scanned PDF (only a picture of text) has no text and passes unchecked |
| Pictures | the **local vision model** reads the text off the picture, so this needs the Ollama option (see below); without it a picture passes unchecked |

What you can choose:

- **A path** to a text-based file (`@/path/rapor.xlsx`, a PDF, or a `Read` of it): *Maskeli gönder* (the model gets only the masked text of the file; a later `Read` of it is answered with the masked text too), *Olduğu gibi gönder*, or *Vazgeç*.
- **A picture, or anything dropped into the chat as an attachment:** its bytes cannot be rewritten, so the choice is *Gönder* as is or *Vazgeç*. To send a document masked, reference it by path instead.

Dismissing the dialog cancels. Each file is asked once per session. Reading a picture takes about a second or two.

Checked end to end with real files (a Word file made by `textutil`, a minimal Excel file, CSV, TXT, a PDF and a PNG, each in a sensitive and a clean version): all six sensitive files were flagged and all six clean ones passed. In the PDF, PNG and TXT the model did not pick out the name, the flag came from the e-mail, phone, IBAN and amount rules; names are the model's weakest spot.

## Names with a local Ollama model (optional, off by default)

Rules cannot know that "kemal aksoy" is a person. With a small **local** model in [Ollama](https://ollama.com), the mod also masks person names (`[MASKED:PERSON]`) in your prompts, shell output and scanned files. Nothing leaves your computer: the mod only talks to `127.0.0.1:11434`.

Setup: run `./install.sh` (see Quick start), or do it by hand: have Ollama running with a model pulled (tested with `gemma4:e2b`) and set the plugin option **Local Ollama model** to its name. Empty means off.

- **Cloud models are refused.** A name ending in `:cloud` or `-cloud` would send your text to a remote service, so the mod ignores it and shows a toast.
- **Teaching the model (its "skill").** The instructions it follows are the file [llm/skill.md](llm/skill.md): what to look for, what to ignore, and worked examples. Edit it, then `/reload-plugins`. It finds four types: `PERSON`, `CUSTOMER` (a firm that is *your* customer), `PROJECT` (a secret project or code name) and `ADDRESS`, masked as `[MASKED:PERSON]` etc. For quick company-specific hints without touching the file, use the plugin option **Extra rules for the model**, for example `Müşterilerimiz: Atlas Lojistik, Demir Çelik. Kod adları: Phoenix.`; it is appended to the instructions. If the file cannot be read, a short built-in text is used.
- **Speed and accuracy** (9 sample sentences, `gemma4:e2b`, warm): about 70-250 ms per call. With the skill and extra rules it found `kemal aksoy`, `ali veli`, `selim bey`, `Ayşe Hanım`, a listed customer, a listed code name and a street address, and ignored banks, dates and versions. It is still not perfect: it can miss a name in one phrasing and catch it in another, and it may name something that is not in the text (that is harmless, only text really present is replaced) or return a shortened form that does not match ("Kuzey" for "Proje Kuzey"). Treat it as an extra net on top of the rules, never a guarantee.
- **Pictures:** the same model reads text off screenshots and photos (it has a vision mode), so sensitive text inside a picture triggers the question too.
- **Size limits:** the first 9,000 characters of a prompt or shell output (3,000 per call) and the first 30,000 of a file go through the model; the rules always cover everything.
- If Ollama does not answer, only the rules apply and one toast says so, so a name may pass in that case.

## Limitations

- Only the model-bound text is masked. Whether the original text still shows in the on-screen chat history is untested.
- Output of `Read`, `Grep` and MCP tools is not masked (`Read` is blocked on secret files instead).
- Pattern based: unusual secret formats can slip through. Treat it as a safety net, not a guarantee.

## Requirements

- Claude Code with mod (hooks module) support. Developed on **Claude Code 2.1.352** and confirmed working on **2.1.345** (loaded with `--plugin-dir`). The one-step `/plugin install` line below needs **2.1.275 or later**; the earliest version with mod support itself has not been checked, so older builds may not work.
- Mods must be allowed in your session (Claude Code asks "Turn on the mods..." the first time one loads).

## Install

From GitHub, in one step on Claude Code 2.1.275 or later:

```
/plugin install mask --marketplace yildizib/claude-code-mask-plugin
```

Or try it locally without installing:

```bash
claude --plugin-dir /path/to/claude-code-mask-plugin
```

Run `/reload-plugins` after changing files.

## Develop

```bash
claude plugin validate .      # manifest + types
claude plugin test .          # the mod's own tests
./test/install.test.sh        # install.sh against a fake Ollama in a temp dir (installs nothing)
```

Layout: `.claude-plugin/plugin.json` (manifest), `.claude-plugin/marketplace.json` (install catalog), `hooks/hooks.json` and `hooks/register.tsx` (the mod).
