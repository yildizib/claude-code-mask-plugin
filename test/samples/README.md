# Sample files for trying the mask mod

All data is made up. In Claude Code send a message that mentions a file by path, for example:

```
bu dosyayı özetle @test/samples/gizli.xlsx
```

| File | Expected |
|---|---|
| `gizli.txt`, `gizli.csv`, `gizli.docx`, `gizli.xlsx`, `gizli.pdf` | a question: "... içinde hassas veri bulundu: ..." with *Maskeli gönder* / *Olduğu gibi gönder* / *Vazgeç* |
| `gizli.png` | the same question, but only *Gönder* / *Vazgeç* (a picture cannot be masked); needs the local Ollama model |
| `temiz.*` | no question, the file goes through |

What is inside the sensitive files: a name (Ali Veli), an e-mail, a phone number, an IBAN and an amount (`2 milyon TL`). The question lists the types and counts, never the values.
