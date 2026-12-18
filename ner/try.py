import time, sys
from transformers import pipeline
t=time.time()
nlp = pipeline("ner", model="savasy/bert-base-turkish-ner-cased", aggregation_strategy="simple")
print("load", round(time.time()-t,1), "s")
S = [
 "müşteri ibni haldun bize 5 milyon tl borcu vardır.",
 "Ahmet Yılmaz yarın Ankara'daki Garanti Bankası şubesine gidecek.",
 "ibrahim yıldız ile görüştüm, Koç Holding'in Kadıköy ofisinde.",
 "Ayşe Hanım'ın siparişi Trendyol üzerinden Beşiktaş adresine gönderildi.",
 "haldun'a söyle toplantı 15:00'te, Mehmet Bey de gelsin.",
 "yıldız teknik üniversitesi ve yıldız holding farklı kurumlardır.",
 "bugün hava çok güzel ve sürüm 2.1.352 yayınlandı.",
 "Fatma Kaya, Atatürk Mahallesi 12. Sokak No 5 İstanbul adresinde oturuyor.",
]
for s in S:
    t=time.time(); r=nlp(s); ms=round((time.time()-t)*1000)
    print(f"\n{s}  [{ms} ms]")
    for e in r: print("   ", e["entity_group"], repr(s[e["start"]:e["end"]]), round(float(e["score"]),2))
