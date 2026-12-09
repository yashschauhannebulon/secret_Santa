# Secret Santa (Vercel)

## Deploy in about 5 minutes
1. Put this folder on GitHub (or use the Vercel CLI: `npm i -g vercel && vercel`).
2. On vercel.com choose **Add New → Project** and import it. Pick your own project name; that becomes your link (`your-name.vercel.app`).
3. In the project open **Storage → Marketplace → Upstash Redis** (free plan) and connect it. This adds the database variables automatically.
4. Open **Settings → Environment Variables** and add `ORGANISER_KEY` with a secret word of your choice.
5. **Redeploy** once so the variables take effect.

## Using it
- Share the link. Everyone opens it, types a name and joins.
- Organisers tap "I'm an organiser" at the bottom of the page and enter the key. Only people you give the key to can start or reset.
- Draw logic runs on the server: nobody gets themselves, nobody gets the same name as someone else, and each person only ever receives their own pick.
