# PROTEGO Design System

**PROTEGO** este infrastructura de siguranță personală a României — un strat gratuit de siguranță (Shield: SOS real, Walk With Me, cerc de încredere, apel fals) plus misiuni de protecție plătite (Protect Ride, Escortă 1–2h, Protecție cu ora 2h+), operate de o firmă de pază licențiată (Legea 333/2003). Trei fețe de produs: **aplicația Client** (mobile-first, Expo), **aplicația Agent** (Expo) și **Dispeceratul** (web desktop). Oraș pilot: **Oradea**. Bilingv RO/EN din prima zi, monedă RON, dark mode nativ = tema de brand.

**Surse:** `uploads/PROTEGO_MASTERPROMPT_v2.2.md` (decizii de brand & produs, obligatorii) · `uploads/prd.md` (cerințe MVP) · `uploads/protego-prototip.html` (prototipul de referință — limbajul vizual de păstrat).

## Reguli de brand nenegociabile

- **Zero imagerie de arme, zero militarism.** Puterea se exprimă prin calm, nu prin agresivitate.
- **„PROTEGO nu înlocuiește 112"** — formulare vizibilă pe orice suprafață SOS. Componenta `Disclaimer112` există exact pentru asta.
- **Risc ridicat = „în verificare"**, în auriu calm — niciodată tratat ca eroare, niciodată roșu.
- **Prețuri = defalcare transparentă** (QuoteBox + RowLine), niciodată sume opace. Valorile demo (180 lei/h agent, 60 lei/h vehicul, 20 lei taxă) sunt configurabile, nu hardcodate.
- **Lupul Dacic** (moștenirea stindardului Draco) rămâne minimal și elegant — line art auriu, niciodată agresiv/gaming. Nu se redesenează; se folosesc `assets/wolf-gradient.svg` / `assets/wolf-line.svg`.
- Anulare gratuită până la 60 min înainte; Escortă minim 1h; Protecție cu ora de la 2h, degresiv peste 8h — aceste reguli apar în copy, nu se ascund.

## CONTENT FUNDAMENTALS

- **Limbă:** română ca limbă principală, diacritice corecte întotdeauna; EN complet la handoff (i18n din ziua 1).
- **Adresare:** „tu" informal, cald dar sobru — „Unde ai nevoie de protecție azi?", „Cere codul agentului la sosire."
- **Ton:** calm, premium dar accesibil. Fără urgență artificială, fără semne de exclamare în UI, fără CAPS în afara etichetelor de sistem (eyebrow/seg). Sub fiecare acțiune sensibilă există o propoziție de reasigurare („Suma se preautorizează pe card și se încasează doar la finalul misiunii.").
- **Vocabular:** „misiune" (nu „comandă"), „agent atestat", „dispecerat", „cod de verificare", „cerc de încredere", „preautorizare". Statusuri: confirmat → agent pe drum → agent a ajuns → protecție activă → încheiat; risc ridicat = „în verificare".
- **Micro-legal:** referințe scurte, demne de încredere: „Operat de o firmă de pază licențiată · Lege 333/2003", „PROTEGO nu înlocuiește 112".
- **Emoji:** nu se folosesc. (Prototipul avea 💬📞📍 pe quick actions — se înlocuiesc cu iconografie liniară.)
- **Moștenire daco-latină:** lexiconul „protegō — lat. «a proteja, a acoperi, a apăra»" apare pe splash/onboarding ca semnătură culturală.

## VISUAL FOUNDATIONS

- **Culoare:** negru `#0C0D0F` ca fundal nativ; suprafețe grafit `#15171B`/`#1C1F24` cu bordură `#2A2E35`; text alb-hârtie `#F2F3F4`, secundar oțel `#9AA0A8`/`#6B7178`. **Auriul `#C9A227→#E6C868` este singurul accent de brand** — butoane primare, selecții, statusuri, iconografie. Roșu `#E5484D` este rezervat exclusiv SOS/eroare; verde `#4CAF7D` pentru succes; chihlimbar `#DE8B3F` pentru expirări de documente. Maxim: auriu + o culoare semantică pe ecran.
- **Gradiente:** discrete, doar pe momente de brand — butonul primar (`--grad-gold`), textul wordmark (`--grad-gold-text`), suprafețe „de încredere" cu tentă aurie caldă (`--grad-trust`, `--grad-quote`), splash radial (`--grad-splash`). Niciodată gradiente colorate reci.
- **Tipografie:** **Cinzel** exclusiv pentru wordmark „PROTEGO" și monograme (capitale, letter-spacing .3–.34em + padding-left egal pentru recentrare). **Manrope** pentru tot UI-ul: 800 pe butoane/totale/titluri, 600–700 pe corp funcțional, etichete de sistem uppercase cu tracking .14–.18em. Cifre mari (total ofertă 40px/800) ca moment de transparență.
- **Formă:** colțuri 12–18px (carduri 16–18, controale 14, pastile 999). Bordura de 1px definește ierarhia — nu umbrele. Selecția = bordură aurie + fill `--gold-dim`, nu îngroșare.
- **Umbre:** aproape absente; doar glow-ul cadrului (`--shadow-frame`) și glow-ul SOS roșu (`--shadow-sos`). Fără elevation stack.
- **Animație:** calmă și scurtă — fade+slide 8px la schimbarea ecranului (.35s), pulse lent 2.6s pe elemente „vii" (logomark, punct de tracking), tranziții .2s pe borduri/culori. Press = scale .985. Tot ce pulsează respectă `prefers-reduced-motion`.
- **Layout mobil:** o coloană, gutter 20px, CTA-ul principal ancorat jos (full-width minus gutter, safe-area aware), tab bar cu 3–4 taburi. Liste = rânduri despărțite de bordură (RowLine), nu carduri per rând.
- **Hărți:** fundal `#101216`, străzi `#1B1E24`/`#22252C`, traseu auriu punctat, puncte cu halou `--gold-dim-2` pulsând.
- **Transparență/blur:** doar pe pastila de status de pe hartă (`rgba(12,13,15,.88)` + blur 8px).
- **Imagini vehicule:** categorie „vehicul negru premium/SUV", generic — fără marcă/model identificabile în design; placeholders până la fotografii reale.

## ICONOGRAPHY

- **Stil:** line icons 24×24, stroke 1.8, capete și îmbinări rotunjite, desaturat — auriu `#E6C868` în containere `--gold-dim` (52px, r 14) pentru servicii; oțel pentru acțiuni neutre; roșu doar SOS.
- **Set:** [Lucide](https://lucide.dev) prin CDN — potrivire exactă de stil cu iconografia din prototip (stroke rotunjit). Încărcare: `<script src="https://unpkg.com/lucide@latest"></script>` + `lucide.createIcons()`, sau SVG-urile copiate. **Substituție semnalată:** prototipul avea SVG-uri inline desenate manual; Lucide le standardizează.
- **Logomark:** doar fișierele din `assets/` (nu se redesenează). `wolf-gradient.svg` pe splash/moment hero; `wolf-line.svg` (currentColor) pentru contexte mici — trust bar, watermark, favicon.
- **Unicode ca icoane:** doar în prototip (◆ ≡ ● la taburi, › la chevron) — la handoff se înlocuiesc cu Lucide. Fără emoji.
- **Interdicție:** nicio iconiță de armă, cătușe, insignă polițienească, cross-hair.

## ACCESSIBILITY

- Contrast pe `--ink`: `--paper` 17.4:1 · `--steel` 7.5:1 · `--gold-hi` 10.7:1 · `--steel-dim` 4.0:1 (doar text ≥18px sau decorativ) · `--gold` pe `--ink` 6.3:1 · `--text-on-gold` pe gold 8+:1. Danger `#E5484D` pe ink 5.0:1.
- Ținte tactile ≥ 44px (`--tap-min`); butonul SOS 58px+, mereu în thumb zone.
- Statusurile nu se comunică doar prin culoare: pastile cu text + punct/✓, timeline cu etichete.
- `prefers-reduced-motion` dezactivează pulse/motion path; fade-urile rămân sub 350ms.
- Focus vizibil: inel `--gold` 2px offset 2px pe orice control (`:focus-visible`).
- SOS accesibil: buton unic, etichetat („SOS — alertează dispeceratul"), fără gesturi complexe; confirmare cu anulare 3s în loc de dublu-tap.
- RO/EN: `lang` corect pe rădăcină și pe stringuri mixte; cifrele RON formatate local („260 lei", nu „RON 260").

## Index

- `styles.css` — punct de intrare (importă tot din `tokens/`).
- `tokens/` — `colors.css`, `typography.css`, `spacing.css`, `fonts.css`, `base.css`.
- `assets/` — `wolf-gradient.svg`, `wolf-line.svg`.
- `guidelines/` — specimen cards (Brand, Colors, Type, Spacing, States) + `handoff.md` (tokens→cod, i18n, stări).
- `components/actions/` — Button, BackButton, SOSButton.
- `components/forms/` — Field, Chip, OptionCard, Counter.
- `components/navigation/` — TopBar, TabBar, Stepper.
- `components/display/` — Card, RowLine, Badge, StatusPill, QuoteBox, ServiceCard, AgentCard, TrustBar.
- `components/feedback/` — Toast, Banner, Timeline, EmptyState, Skeleton, Disclaimer112.
- `SKILL.md` — instrucțiuni pentru agenți (Claude Code).

**Intentional additions** (fără corespondent 1:1 în prototip): `Banner`, `EmptyState`, `Skeleton` — cerute explicit de brief („all states: empty/loading/error/success"); `Disclaimer112` — regula legală de pe orice suprafață SOS; `BackButton` extras din topbar-ul prototipului.

**Urmează (livrabile separate, după review):** UI kit Client (ecrane + prototip clickabil Protect Ride + SOS), UI kit Agent, UI kit Dispecerat.
