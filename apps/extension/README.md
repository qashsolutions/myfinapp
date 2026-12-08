# Qash Orders (browser extension)

Reads your Amazon orders in your own browser and hands them to the Qash app's tab on the same
computer, where each order is matched to the card charge it paid for and splits it by its items.
One build for Chrome and Firefox (Manifest V3).

**What it reads:** on Amazon's Your Orders and order details pages only: the order date, the
total, each item's name and (on the details page) its price. Never a name, an address, a payment
card, or the order number (it keeps a hash of it to know an order twice).

**Where it goes:** into this browser's extension storage, then to the Qash tab
(`https://app.qash.solutions`) through `window.postMessage` on that tab only. The extension has no
network permission and makes no request; Qash keeps the orders on the device (in the encrypted
backup if on, and in the export). A test fails if the code gains a request, a socket or `eval`.

## Build

```bash
pnpm -C apps/extension build   # dist/ (load unpacked) and dist/qash-orders.zip (the stores)
pnpm -C apps/extension test    # the reader on made-up pages, the bridge, no network
```

Load in Chrome: `chrome://extensions` → Developer mode → Load unpacked → `apps/extension/dist`.
Firefox: `about:debugging` → This Firefox → Load Temporary Add-on → `dist/manifest.json`.

## Before the stores (the owner's steps)

1. **Check the reader on a real page.** The fixtures are made up from Amazon's layout. Save one
   real Your Orders page (File → Save Page As), check that Qash Orders reads it in Chrome, and if
   it doesn't, make a *made-up* fixture from its structure (no real names, addresses or orders)
   and fix `src/amazon.ts`. Never commit the real page.
2. **Chrome Web Store:** a developer account ($5 once, the owner's), upload `qash-orders.zip`,
   the listing words above, the privacy practices ("Personal communications / Financial info:
   not collected; data stays on the device"), and the privacy policy link.
3. **Firefox Add-ons (addons.mozilla.org):** free account, upload the same zip, the same words;
   the add-on id is `orders@qash.solutions`.
4. **Privacy policy:** a line for the extension needs the one-time legal review before listing.
5. Then Qash's Store orders screen can link to both store pages.
