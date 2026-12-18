# mask

Claude Code mod that masks secrets and personal data (API keys, tokens, e-mail, phone, TC kimlik no, IBAN, credit cards, custom dictionary) in prompts and Bash output before the model sees them, and blocks reading `.env`-style files.

Edit `DICTIONARY` in `hooks/register.tsx` to add your own terms. Check with `claude plugin validate .`.
