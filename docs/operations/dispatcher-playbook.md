# PROTEGO — Playbook Dispecerat

**Sursă de adevăr:** `PROTEGO_MASTERPROMPT_v2.2.md` §5C. Acest playbook este documentul operațional de referință pentru dispecerii PROTEGO din pilot (dispecerat manual, un singur oraș).

---

## 1. Rolul dispeceratului

Dispeceratul este singurul punct uman care: asignează misiuni manual, monitorizează hărți/statusuri live, gestionează consola SOS (inclusiv alerte gratuite din Shield), decide asupra misiunilor de risc ridicat, și jurnalizează orice intervenție critică. Nimic din aceste responsabilități nu e automatizat în MVP.

## 2. Monitorizare & asignare manuală

1. Hartă live cu toți agenții activi + toate misiunile în curs, codate pe culori după status.
2. Coada de misiuni neasignate, afișată cu un timer de așteptare vizibil (pentru a preveni întârzieri).
3. La asignare, dispecerul primește **sugestii ordonate** (distanță până la pickup, rating agent, badge-uri relevante, disponibilitate vehicul) — decizia finală rămâne manuală.
4. La refuz sau expirare a ferestrei de 45 secunde din partea agentului, misiunea revine automat în coadă pentru realocare de către dispecer.
5. Orice reasignare (refuz, anulare, incident) se jurnalizează.
6. **Dus-întors cu întoarcere la altă adresă (Drum protejat, din 2026-12-24).** Clientul poate cere ca drumul de întoarcere să se termine la altă adresă decât cea de preluare. În detaliile misiunii, la „Servicii în plus plătite”, scrie „dus-întors (întoarcere la altă adresă: …)”. Prețul întoarcerii se ia din configurarea de tarife, după zona lungimii ei (măsurată de la destinație la adresa de întoarcere); o adresă în afara zonelor nu poate fi rezervată. Agentul vede pe ofertă doar că întoarcerea e la altă adresă și cât de lungă e; adresa o vede după ce acceptă, ca orice altă adresă a misiunii.
7. **Încheiate azi (din 2026-12-24).** Prima filă a consolei are, sub „Misiuni cu agent”, lista misiunilor care s-au încheiat de la miezul nopții (ora României): la ce oră, serviciul, cum s-a mers, agentul, cum s-a încheiat (încheiată, anulată de client sau de agent, închisă de dispecerat cu cauza aleasă, fără agent disponibil) și suma confirmată de bancă ca încasată de pe card. Un rând deschide detaliile misiunii. Lista se citește din nou la jumătate de minut; la predarea turei, de aici se vede ce a fost în ziua respectivă.

## 3. Consola SOS — protocol pas-cu-pas

**Se aplică identic** indiferent dacă alerta vine dintr-o misiune plătită activă sau de la un utilizator Shield gratuit fără misiune activă — consola SOS nu prioritizează diferit în funcție de tipul de cont.

1. **Recepție alertă** — sonor + vizual, cu locația atașată afișată imediat pe hartă.
2. **Apel imediat** — dispecerul apasă „apel cu un click" către persoana care a declanșat SOS (client sau agent, după caz).
3. **Urmărire script** — protocol afișat pas-cu-pas în interfață:
   a. confirmă identitatea și situația persoanei;
   b. evaluează nivelul de urgență (pericol imediat vs. disconfort/precauție);
   c. liniștește și obține informații esențiale (locație exactă confirmată, natura amenințării, dacă mai e cineva implicat);
   d. dacă situația indică pericol real și imediat, **îndrumă/facilitează contactul cu 112** — dispecerul nu se substituie serviciului de urgență public, ci facilitează și oferă context (locație, istoric misiune) dacă e util.
4. **Escaladare internă** — dacă e nevoie de sprijin suplimentar (ex.: alt agent trimis în zonă, notificare management), dispecerul escaladează conform procedurii interne a firmei.
5. **Jurnalizare obligatorie** — indiferent de rezultat, fiecare intervenție SOS se înregistrează complet (oră, acțiuni luate, rezultat) în `audit_log`/`shield_events` sau `incidents`, după caz.

**Regulă de formulare, valabilă pe tot parcursul apelului:** dispecerul nu promite niciodată un timp de răspuns echivalent 112 și nu afirmă că PROTEGO înlocuiește intervenția poliției/ambulanței. Vezi `docs/legal/compliance-checklist.md` §2.

## 4. Coada de risc ridicat

- Orice misiune rutată de chestionarul de context al clientului către risc ridicat intră într-o **coadă separată**, vizibilă distinct de coada normală.
- **Regulă necondiționată:** aceste misiuni **nu se confirmă niciodată automat** — un dispecer trebuie să evalueze explicit și să decidă asignarea (sau să solicite informații suplimentare clientului înainte de a decide).
- Dacă dispecerul consideră că informațiile disponibile sunt insuficiente pentru o decizie sigură, poate contacta clientul direct înainte de alocare.

### 2a. Poziția agentului cu telefonul în buzunar (din 2026-12-27, aplicația instalată pe Android)

Între „pe drum” și sfârșitul misiunii, telefonul agentului trimite poziția și cu ecranul stins sau cu altă aplicație în față. Cât timp o trimite, pe telefon stă o notificare: „PROTEGO · misiune în desfășurare”. Se oprește singură când misiunea se încheie sau e anulată și când agentul închide aplicația. Cere doar permisiunea de locație „cât timp folosești aplicația”, nu „tot timpul”. Dacă pe hartă semnul agentului nu se mai mișcă mult timp, sună agentul: fie a închis aplicația, fie telefonul nu are semnal. În browser și pe iPhone poziția pleacă, deocamdată, doar cu ecranul misiunii deschis.

### 4a. Verificarea identității clientului (din 2026-12-27)

Un client rezervă prima dată doar după ce dispeceratul i-a verificat identitatea (nivel 2). Clientul trimite din aplicație o fotografie a cărții de identitate și una cu fața lui; cererea apare în consolă, în fila „Identități”, iar numărul celor care așteaptă se vede și sus, la „Ce te așteaptă”.

- **Cum se verifică.** „Arată fotografiile”, apoi dispecerul se uită dacă actul se vede întreg și clar, dacă e în termen și dacă persoana din fotografie e cea din act. Verificarea o face un om; nimic nu e comparat de un program și aplicația nu îi spune clientului altceva.
- **Numele.** Înainte de aprobare, numele din cont trebuie să fie cel de pe act, prenume și nume („Scrie numele de pe act” / „Corectează numele după act”). Fără el nu se poate aproba. După aprobare clientul nu își mai poate schimba numele din aplicație.
- **Aprobare / refuz.** „Aprobă identitatea” îl trece pe client la nivelul 2 și el poate rezerva imediat. „Refuză…” cere un motiv dintr-o listă scurtă sau scris de dispecer; clientul citește motivul în aplicație și poate face fotografiile din nou. Cine a hotărât și când rămâne înregistrat.
- **Fotografiile sunt private.** Se deschid doar la cerere, prin legături care expiră după două minute, și dispar de pe ecran după hotărâre. Nu se copiază, nu se salvează și nu se trimit mai departe.
- **Risc ridicat.** La o cerere cu amenințare cunoscută clientul poate trimite cererea imediat ce a trimis fotografiile; dispecerul le verifică în timpul apelului, înainte de confirmare (serverul nu confirmă o misiune pentru un client neverificat).
- **De stabilit cu avocatul (GDPR):** cât timp se păstrează fotografiile după hotărâre și temeiul prelucrării. Până atunci nu se șterge nimic automat.

### 4b. Când un client își șterge contul (din 2026-12-27)

Clientul își șterge contul singur, din aplicație: Profil → „Șterge contul”. Aplicația îi spune înainte ce se șterge și ce rămâne. Nu se poate șterge cât are o misiune în desfășurare sau în verificare, o plată neîncheiată sau o alertă pe care dispeceratul nu a închis-o; aplicația îi spune care dintre ele.

- **Se șterg:** numele, telefonul și e-mailul cu care intra, fotografiile de identitate, cardul ținut minte, persoanele pentru care a rezervat (cele care au fost într-o misiune rămân fără nume și fără dată de naștere), adresele salvate, cercul de încredere, codurile de notificare.
- **Rămân, fără nume:** misiunile lui și plățile lor, conversațiile, notele, rapoartele de incident, alertele și jurnalul. În consolă, o misiune veche a unui cont șters apare fără numele clientului.
- **Nu se poate anula.** Același număr de telefon poate face mai târziu un cont nou, care trece din nou prin verificarea identității.
- **Agenții și dispecerii** nu își șterg contul din aplicație; trece prin administrator.
- **O copie a datelor** (dreptul de acces, GDPR) se dă la cerere, de către dispecerat, în cel mult o lună.
- **De stabilit cu avocatul:** cât se păstrează misiunile, adresele și conversațiile unui cont șters.

## 5. Alerte Shield (nivel gratuit)

- Utilizatorii Shield (fără misiune plătită activă) pot genera: SOS direct, expirare Walk With Me fără check-in, activare manuală a partajării locației către cercul de încredere.
- Toate aceste evenimente ajung în aceeași consolă SOS, cu același protocol de la punctul 3.
- **Notă de guvernanță importantă:** Shield nu se activează pentru publicul larg până când acest protocol nu este validat funcțional pe misiunile plătite (M6, condiționat de M4–M5 rodate) — vezi `docs/product/roadmap.md`.

## 6. Verificarea agenților

- Coadă dedicată pentru aplicații noi și reînnoiri de documente (agenți Verified).
- Dispecerul/echipa de operațiuni verifică documentele încărcate (atestat, cazier, CI, permis, asigurare) înainte de a aproba trecerea la statusul „activ".
- Documentele cu expirare declanșează alerte automate; la expirare fără reînnoire, agentul e blocat automat din alocări — dispecerul nu poate suprascrie manual această blocare fără o procedură explicită de excepție (de definit, nu implicit permisă).

- **Permisul de conducere (din 2026-12-23).** În fila „Agenți” dispecerul înregistrează, după original, data până la care e valabil permisul agentului (numărul permisului nu se păstrează). Regula, aplicată de server: o misiune la care conduce agentul (vehicul PROTEGO, sau mașina clientului cu agentul la volan) se trimite doar unui agent cu permisul verificat și neexpirat. Un agent fără permis verificat primește misiuni pe jos, misiuni la care clientul își conduce singur mașina și un loc într-o echipă (ultimul loc liber al unei echipe cu mașină e păstrat pentru un agent care conduce). Retragerea verificării cere un motiv scris și rămâne în jurnalul de audit. Serviciul e protecție, nu transport: agentul care conduce e tot agent de protecție, iar încadrarea legală a agentului la volanul mașinii clientului rămâne întrebare pentru avocat. Din 2026-12-24, un permis aflat în ultimele 30 de zile e semnalat în capul filei „Agenți” și pe rândul agentului („expiră în 12 zile”), ca dispecerul să ceară permisul nou înainte de ziua în care agentul nu mai poate fi trimis să conducă.
- **Conturile dispeceratului (din 2026-12-25).** Fiecare dispecer are contul lui, cu numele lui; nu există cont comun, ca jurnalul să poată spune cine a făcut fiecare lucru. Fila „Echipă” a consolei o vede doar administratorul: lista conturilor de dispecer și de administrator, „Scrie numele” / „Schimbă numele”, „Retrage rolul” (întreabă întâi) și „Adaugă un dispecer”: caută contul după e-mailul sau telefonul întreg cu care omul intră în cont, îi scrie numele, apoi îi dă rolul. Un cont de agent nu primește rolul de dispecer. Rolul de administrator nu se dă și nu se retrage din consolă. Fiecare căutare de cont rămâne în jurnal.
- **Numele agentului (din 2026-12-24).** Tot în fila „Agenți”, dispecerul scrie numele agentului întocmai ca pe atestat, prenume și nume („Scrie numele” / „Schimbă numele”). Clientul îl recunoaște pe agent după acest nume, de aceea agentul nu și-l poate schimba singur: serverul refuză. Un agent fără nume e semnalat în capul filei. În jurnal rămâne cine a scris numele, nu și numele. La fel, un dispecer nu își scrie singur numele: i-l scrie un administrator; un client și-l scrie singur doar până îi e verificată identitatea.
- **Telefonul agentului (din 2026-12-24).** Tot în fila „Agenți”, sub numele agentului, dispecerul trece numărul pe care firma îl sună în misiune („Trece telefonul”); îl scrie cum se spune (0712 345 678), iar consola îl păstrează în forma internațională. Numărul apare apoi în „Misiuni”, sub numele agentului fiecărei misiuni cu agent, ca legătură care sună. Îl văd doar dispecerul și administratorul (și agentul, pe al lui); agentul nu îl poate schimba, iar clientul nu îl vede. Serverul ține minte cine l-a schimbat și când, nu și numărul. Din același lot, numărul apare și în detaliile misiunii, pe rândul „Agent:”, la toți agenții care au acceptat-o.
- **Echipa pe rândul misiunii (din 2026-12-24).** La o misiune cu mai mulți agenți, rândul din „Misiuni cu agent” îi numește pe toți, primul fiind cel care a acceptat primul (el conduce echipa), fiecare cu numărul lui de sunat sau „fără telefon”. Detaliile misiunii arată aceiași agenți, în aceeași ordine.
- **Ce vede agentul pe ofertă despre loc (din 2026-12-24).** Orașul și, dacă telefonul lui îi dă aplicației locația, distanța în linie dreaptă până la zona locului de întâlnire, în kilometri întregi („Oradea · aprox. 3 km în linie dreaptă”). Zona e un pătrat de aproximativ un kilometru în jurul locului; adresa exactă, punctul și numele clientului rămân ascunse până acceptă. La o misiune la care clientul nu a confirmat locul pe hartă, oferta arată doar orașul.

### 6a. Cererea de agent (din 2026-12-28)

Contul unui agent îl începe agentul, din aplicația agenților. Sunt două aplicații făcute din același cod (hotărâre din 2026-12-28): „PROTEGO” pentru clienți și „PROTEGO Agent” pentru agenți, la fel ca cele două adrese de pe web. Cine intră în aplicația agenților cu un cont care nu e încă de agent vede direct cererea: își scrie numele și prenumele ca pe atestat, telefonul de lucru și, dacă vrea, câteva cuvinte. Aplicația clienților nu oferă cererea. Până la aprobare contul rămâne un cont obișnuit: nu primește oferte și nu vede nimic din ce vede un agent; în aplicația agenților vede doar „Cererea ta e la PROTEGO” și butonul „Verifică din nou”.

- **În consolă:** cererea apare în fila „Agenți”, pe rândul persoanei, cu „Cerere de agent · trimisă la …”. Numărul cererilor care așteaptă se vede pe filă și la „Ce te așteaptă”.
- **Dispecerul** face ce face pentru orice agent: verifică atestatul după original și îl înregistrează, scrie numele ca pe atestat, trece telefonul.
- **Doar administratorul aprobă sau respinge.** Un agent e colaborator cu contract al firmei licențiate; cine lucrează pentru firmă hotărăște firma. „Aprobă ca agent” se deschide doar când numele, atestatul verificat și telefonul sunt trecute, și se apasă după ce contractul e semnat. După aprobare contul devine de agent; persoana apasă „Verifică din nou” (sau deschide din nou aplicația) și aplicația agenților se deschide pe misiuni.
- **Respingerea** cere un motiv, pe care persoana îl citește în aplicație; poate trimite cererea din nou.
- Agenții introduși înainte de 28 decembrie nu au cerere și rămân cum sunt.
- Un cont de agent nu se folosește în aplicația clienților (îi spune să folosească „PROTEGO Agent”), iar un cont de dispecer sau de administrator nu intră în aplicația agenților.
- Firmele de securitate partenere nu se înscriu din aplicație în faza 1; vin mai târziu, cu marketplace-ul.

## 7. Plăți — vizibilitate operațională

- Dispeceratul are vizibilitate asupra preautorizărilor, capturilor și refund-urilor legate de misiuni, pentru a putea răspunde la întrebări ale clienților sau agenților în timp real.
- Disputele de plată se escaladează către rolul Admin/financiar — dispeceratul nu procesează direct refund-uri fără procedura stabilită.

## 8. Rapoarte operaționale zilnice

- Număr de misiuni/zi, timp mediu de răspuns (asignare + SOS), rating mediu, număr de incidente.
- Aceste rapoarte alimentează KPI-urile propuse în `docs/product/prd.md` §1 (neconfirmate încă ca decizii finale).

## 9. Predarea turei (shift handover)

Recomandare operațională (nu decizie formală în MASTERPROMPT): la schimbarea turei, dispecerul care predă trebuie să comunice explicit misiunile active, orice situație de risc ridicat în curs de evaluare, și orice incident/SOS recent nerezolvat complet. De formalizat ca procedură scrisă înainte de pilot.

În consolă (din 2026-12-24), fila „Predare tură” arată la fiecare predare anterioară: când a fost (ora României), cine a predat, ce era deschis în acel moment (misiuni cu agent, alerte SOS nerezolvate, misiuni cu risc ridicat în așteptare) și nota scrisă, sau „Fără notă.”.

## 10. Ce nu face dispeceratul (limite explicite)

- Nu confirmă automat nicio misiune de risc ridicat.
- Nu promite intervenție de tip 112.
- Nu autorizează plăți/refund-uri în afara procedurii stabilite cu rolul Admin.
- Nu suprascrie blocarea automată a unui agent cu documente expirate fără o procedură de excepție documentată separat.
