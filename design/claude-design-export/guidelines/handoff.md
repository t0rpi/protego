# PROTEGO — Dev Handoff

Țintă: monorepo pnpm · Next.js (dispecerat/admin) · Expo/React Native (client/agent) · i18n RO/EN din ziua 1 (M0 „design tokens" din roadmap).

## 1. Tokens → cod

Sursa: `tokens/*.css` (custom properties pe `:root`). Reguli de purtare:
- **Web (Next.js/Tailwind):** importă `styles.css` global; mapează variabilele în `tailwind.config` (`colors.ink = 'var(--ink)'` etc.). Nu duplica valorile hex.
- **Expo/RN:** generează `packages/ui/tokens.ts` din aceleași valori (un script de sync, nu copiere manuală). Gradientele (`--grad-*`) devin `expo-linear-gradient` cu aceleași stopuri.
- **Prețurile din demo (180/60/20 lei) NU sunt tokens** — vin din motorul de prețuri (DB), niciodată constante în cod.

## 2. Fonturi

- Cinzel 500/600/700 — DOAR wordmark „PROTEGO" + monograme agent. Nu se folosește pe titluri de UI.
- Manrope 400–800 — tot UI-ul. RN: `@expo-google-fonts/manrope`, `@expo-google-fonts/cinzel`.
- Wordmark: uppercase, `letter-spacing .34em` + `padding-left .34em` (recentrare optică); fill gradient `--grad-gold-text`.

## 3. Componente → props

Contractele sunt în `components/**/*.d.ts` (React web). Pentru RN, păstrează aceleași nume + props; stilurile se traduc din `tokens/components.css`. Componentele cu reguli de business:
- `SOSButton` — orice ecran care îl randează trebuie să randeze și `Disclaimer112`. Confirmare: hold 3s sau tap + fereastră de anulare 3s — nu dublu-tap.
- `Banner tone="review"` / `StatusPill status="review"` — singurul tratament permis pentru risc ridicat („în verificare", auriu + termen de contact). `tone="error"` este interzis pentru acest caz.
- `QuoteBox` — obligatoriu urmat de defalcarea completă (Card + RowLine); totalul nu apare niciodată fără defalcare.
- `Timeline` — oglindește mașina de statusuri `missions`: confirmat → agent pe drum → agent a ajuns → protecție activă → încheiat.

## 4. Stări (matricea minimă per ecran)

| Stare | Tratament |
|---|---|
| Loading | `Skeleton` în forma conținutului (nu spinner de pagină); CTA `loading` la acțiuni |
| Empty | `EmptyState` cu un pas următor concret (buton ghost) |
| Error | `Banner tone="error"` + acțiune de recuperare; câmpuri cu `Field error` |
| Success | `Banner tone="success"` sau ecran de rezumat cu disc auriu ✓ |
| În verificare | `Banner/StatusPill review` — auriu, termen de contact, fără ton de eroare |

## 5. i18n — convenții + eșantion

Chei `domeniu.ecran.element`, RO implicit. Formate: „260 lei" (nu „RON 260"), oră 24h, date `d MMM`.

```json
{
  "home.greeting.evening": { "ro": "Bună seara, {name}.", "en": "Good evening, {name}." },
  "home.greeting.sub": { "ro": "Unde ai nevoie de protecție azi?", "en": "Where do you need protection today?" },
  "booking.quote.note": { "ro": "Estimare. Suma se preautorizează pe card și se încasează doar la finalul misiunii.", "en": "Estimate. The amount is pre-authorized on your card and captured only when the mission ends." },
  "booking.cancel.policy": { "ro": "Anulare gratuită cu până la {min} min înainte de misiune.", "en": "Free cancellation up to {min} min before the mission." },
  "mission.code.hint": { "ro": "Cere codul agentului la sosire. Dacă nu se potrivește, apasă SOS.", "en": "Ask the agent for the code on arrival. If it doesn't match, press SOS." },
  "mission.status.review": { "ro": "Misiunea ta este în verificare — te contactăm în ~{min} minute.", "en": "Your mission is being reviewed — we'll contact you in ~{min} minutes." },
  "sos.disclaimer": { "ro": "PROTEGO nu înlocuiește 112. Dacă ești în pericol imediat, sună mai întâi la 112.", "en": "PROTEGO does not replace 112. If you are in immediate danger, call 112 first." }
}
```

Textele cu valori de business (60 min anulare, minim 1h Escortă, prag degresiv 8h) primesc placeholders — valorile vin din config admin, nu din stringuri.

## 6. Accesibilitate (rezumat operațional)

- Contrast: perechile aprobate în `readme.md` §ACCESSIBILITY; `--steel-dim` doar ≥18px sau decorativ.
- Ținte ≥44px; SOS ≥58px în thumb zone.
- `role="status"` + `aria-live="polite"` pe pill/toast; `role="alert"` doar pe erori reale.
- Focus: inel `--gold` 2px, offset 2px (deja în `tokens/components.css`).
- `prefers-reduced-motion`: pulse/motion-path oprite (deja în CSS); în RN, respectă `AccessibilityInfo.isReduceMotionEnabled`.
- Statusuri comunicate prin text + formă, nu doar culoare.
