# UI Kit — Aplicația Client PROTEGO

Prototip clickabil complet (`index.html`), construit pe `styles.css` + clasele `pg-*` din design system. Acoperă:

- Splash · Onboarding (3) · Auth telefon + OTP + verificare identitate nivel 2 (CI + selfie)
- Home (3 servicii + trust bar) · **Shield** (SOS hold 3s → ecran SOS activ, Walk With Me setup + activ, cerc de încredere, apel fals + ecran incoming)
- Booking 10 pași: serviciu (Home) → traseu → când → cine e protejat → echipă → mobilitate (cu condițiile vehiculului clientului) → chestionar context → ofertă defalcată → plată (preautorizare) → agent confirmat
- Ramura risc ridicat: „Da" la amenințare → ecran **„în verificare"** (auriu calm, niciodată eroare)
- Tracking live (hartă + pill status + SOS + chat + partajare) · Chat mascat · Rezumat + rating cu etichete · Istoric + re-book · Profil & persoane protejate · Abonamente (placeholder Valul 2)

Happy paths cerute: **Protect Ride** (Home → … → tracking → rezumat) și **SOS** (Shield → hold 3s → SOS activ).

Reguli respectate în UX: „PROTEGO nu înlocuiește 112" pe fiecare suprafață SOS · anulare gratuită −60 min · Escortă min 1h · Protecție cu ora min 2h, degresiv 8h+ · prețuri doar ca defalcare (valori demo 180/60/20, configurabile).
