# AMORIlab by W3FDE

Website for [w3fde.com](https://w3fde.com): radio lab, projects, the Crafts by Whit 3D print shop and the store.
Plain HTML, CSS and JavaScript with no build step, hosted on GitHub Pages.

## Pages

| File | Page |
|---|---|
| `index.html` | Home |
| `about.html` | About W3FDE |
| `projects.html` | Projects |
| `lab.html` | Inside the lab |
| `print-shop.html` | 3D print shop and print request form |
| `store.html` | Store listings and "Request to buy" form |
| `crafts.html` | Crafts by Whit gallery (pieces live in `data/crafts.json`; edit them in Pages CMS) |
| `404.html` | Page not found |

Styles are in `assets/css/site.css`, and the menu, forms and store code is in `assets/js/site.js`.
Each page has its own copy of the header menu and footer, so a menu change has to be made in every page.

## Editing the store and gallery (Pages CMS)

The easy way is [Pages CMS](https://app.pagescms.org): sign in with GitHub, open
`amorilab/amorilab-site`, and you'll see **Store** and **Crafts by Whit gallery**.

- Add, edit, reorder (drag) or delete items, and upload a photo for each. Saving commits to GitHub,
  and w3fde.com updates a minute or two later.
- Photos go to `assets/uploads/`. Store photos look best landscape (4:3), gallery photos square.
  Phone photos are fine but large; shrinking them to about 1600 px wide first makes pages load faster.
- **Availability**: In stock, Made to order, or Sold out (sold-out items show but can't be requested).
- **Hide** takes an item off the site without deleting it.
- Categories become the filter buttons automatically, so spell each one the same way every time.
- The yellow "sample" banner shows while any entry is marked as a sample. Delete the samples once
  real entries are in.
- The settings for these forms are in `.pages.yml`.

The same data can be edited by hand in `data/products.json` and `data/crafts.json`.

## Forms (print requests and store orders)

Both forms post to a Cloudflare Worker in `worker/` that checks Cloudflare Turnstile and emails each
submission through Resend, the same setup as the TARA site. Print request files (STL, 3MF, OBJ, STEP,
images, PDF; up to 5 files, 25 MB total) arrive as email attachments. The forms show
"still being set up" until steps 1 to 5 are done.

1. **Turnstile:** Cloudflare dashboard → Turnstile → Add widget. Hostnames: `w3fde.com`, `www.w3fde.com`.
   Keep the site key and secret key.
2. **Resend:** add and verify `w3fde.com` as a sending domain (Resend shows the DNS records to add in
   Cloudflare). Create an API key, or reuse the TARA one.
3. **Worker settings:** check `FROM_EMAIL` in `worker/wrangler.jsonc`. The receiving inbox is a secret (step 4), so it stays out of this public repo.
4. **Deploy** from the `worker` folder:
   ```bash
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put TO_EMAIL
   npx wrangler secret put TURNSTILE_SECRET
   npx wrangler secret put RESEND_API_KEY
   ```
   This also creates `forms.w3fde.com` for the Worker.
5. **Site key:** in `assets/js/site.js`, set `turnstileSiteKey` to the Turnstile site key, then commit and push.

## Previewing locally

Any static server works from the repo folder, for example `npx serve .`, then open http://localhost:3000.
The store needs a server (not a double-clicked file) because it loads `data/products.json`.

## After changing the CSS or JavaScript

Bump the `?v=` number on the `site.css` and `site.js` links in every page (for example `?v=3` to `?v=4`),
so visitors' browsers load the new files instead of a cached copy.
