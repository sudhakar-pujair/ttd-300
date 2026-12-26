# Pilgrim fill notes

Two ways to fill the TTD pilgrim form, both using the existing Google Sheet flow.

## START (automatic flow)

The automatic flow on the **Actions** tab: set Darshan, Date, Slot times, Tickets,
Laddus and the user-controlled **Click Pay Now automatically** (`autoPay`) /
**Test mode** options, then click **START**. It opens the chosen darshan tile,
selects the date/slot/tickets/laddus, and stops on the Pilgrim Details page — it
does **not** fill pilgrim or general details and does not click Continue there.
Once Pay Now appears, `autoPay` is honoured if checked (payment itself is still
done by the user). **STOP** disarms it.

## FILL NOW (fill-only action)

In the **Pilgrims** tab, pick the family and click **LOAD** to fetch the sheet rows,
then open the TTD pilgrim details page and click **FILL NOW**. It fills only the
loaded pilgrims and general contact details on the current tab, and stops — it never
arms START, presses Continue, Submit or Pay Now, solves CAPTCHA/OTP, or uploads files.

The **Actions** tab also has an **Open TTD page ↗** link.

## Implementation

- `sheet-adapter.js`: shared CSV parser and `cfg` → `{name, age, gender, idType, idNumber}`
  / contact adapters. `popup.js` uses it for both LOAD paths and FILL NOW.
- `pilgrim-filler.js` (MAIN world): FILL NOW filler; reuses `page.js`'s React value
  setter and dropdown picker via `pilgrim-form-set` / `pilgrim-form-pick` bridge
  events, uses trusted `insertText`, and reports failures, blockers and CAPTCHA/OTP.
- `content.js`: START orchestration (`ttd-start`, `autoPay`, `testMode`) for
  booking options only — pilgrim/general details filling removed — plus a separate
  `ttd-fill-now` listener.
- `page.js`: original `ttd-react-*` handlers plus the `pilgrim-form-*` bridge.
- `manifest.json`: registers `pilgrim-filler.js` in MAIN world; no new permissions.

## Tests

Run with the already installed Node.js runtime (no dependencies or installs):

```
cd ~/Desktop/extension-300 && node --test test/*.test.js
```
