# Exportul complet al proiectului de design PROTEGO

Acesta este proiectul „PROTEGO mobile safety system design” din Claude Design, exportat pe
2026-12-03, înainte ca Claude Design de sine stătător să se închidă (14 decembrie 2026).
În aceeași zi proiectul a fost mutat în Claude; exportul de aici e copia din repo, ca
designul să nu depindă de un serviciu extern.

**Aceasta este sursa de adevăr pentru înfățișarea aplicației.** Folderul vecin,
`design/PROTEGO mobile safety system design/`, conține doar handoff-ul (rezumatul); regula lui
rămâne valabilă: la orice conflict cu prototipul vechi, designul câștigă.

- `readme.md` — regulile de brand, de conținut și vizuale.
- `tokens/` — culori, tipografie, spațiere; `tokens/components.css` descrie fiecare componentă (`pg-*`).
- `components/` — contractele componentelor (`.d.ts`), implementarea de referință (`.jsx`), exemple (`.prompt.md`).
- `ui_kits/client`, `ui_kits/agent`, `ui_kits/dispatcher` — prototipurile clickabile ale celor trei fețe
  (se deschid direct în browser: `index.html`). Clientul are 29 de ecrane.
- `guidelines/` — planșe de specimen și `handoff.md`.
- `design/` — handoff-ul livrat (identic cu folderul vecin).
- `uploads/` — sursele din care a pornit designul (MASTERPROMPT v2.2, PRD, prototipul inițial).

Valorile de preț din ecrane (180 / 60 / 20 lei) sunt DEMO. Prețurile reale vin din baza de date.
Fișierele sunt lăsate exact cum au fost exportate; nu se editează aici.
