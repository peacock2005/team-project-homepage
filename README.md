# Frame Check

Frame Check helps people find movies by title, get individual recommendations, and agree on what to watch as a group. Group participants use an invitation link or room code and submit their own genre and content preferences as guests.

## Run locally

1. Use a Python environment with `firebase-admin` installed (`python -m pip install firebase-admin`). Join the team's Firebase project (`framecheck-57e1b`) if you will run the group results server.
2. In Firebase Console, go to **Project settings → General → Your apps** and copy the web app's SDK configuration. Save it as `src/js/config.js` and export it as `export const firebaseConfig = { ... };`. Use only the web app settings in this file. The project uses Firebase Anonymous Authentication and the team's published Cloud Firestore rules.
3. Set `TMDB_API_KEY` (the TMDB API read access token) and `DDD_API` (the DoesTheDogDie API key) in the server environment or in the Git-ignored `.env.local` file in the repository root. Keep these keys and Google Cloud credentials out of Git, browser code, and logs.
4. In PowerShell, from the repository root, run the following. Sign in to Google Cloud with a team account that can read room data and write group results in Firestore. Only the person running the server needs these server credentials.

   ```powershell
   gcloud auth application-default login --project=framecheck-57e1b "--scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform"
   $env:FIREBASE_PROJECT_ID = "framecheck-57e1b"
   python server.py
   ```

5. Open [Frame Check on localhost](http://127.0.0.1:8000/). A localhost invitation works on the machine running the server. To join from separate devices, open the app from a shared server address before creating the room.

## Group recommendation rules

- The room creator sets the total number of participants (2–30, including the creator). Everyone submits before results are shown. Participants can edit their own submission until the result is finalized.
- Selected movie genres are combined across participants. A movie can match any selected genre. If everyone leaves genres blank, the search has no genre restriction.
- Selected content warnings are combined across participants. The server looks up each candidate by TMDB ID in DoesTheDogDie (DDD). A candidate passes only if DDD has a negative report and no positive report for every selected warning. Missing reports and unmatched titles are treated as unknown and excluded when a warning filter applies.
- With content warnings selected, the server checks the first eight TMDB candidates by popularity, then up to four more if fewer than five pass. Without content warnings, it takes the first five directly. Fewer candidates or an empty result are possible. An upstream API failure reports a retryable error.
- Firestore stores one finalized result per room. Reopening the invite returns that result. Participants see the same titles, genres, and available posters. Individual selections stay private, and changes are blocked after finalization.
- Previously finalized demo rooms still display their stored results. Use a new room to test the live movie catalog or to replace older demo warning selections.

## Open-source software and external services

| Open-source component | Use in Frame Check | License |
| --- | --- | --- |
| Firebase JavaScript SDK | Guest sign-in and browser access to Firestore | [Apache 2.0](https://github.com/firebase/firebase-js-sdk/blob/main/LICENSE) |
| Firebase Admin Python SDK | Verify guest tokens and manage group results on the server | [Apache 2.0](https://github.com/firebase/firebase-admin-python/blob/master/LICENSE) |
| Cloudflare cloudflared | Optional tool for sharing a temporary HTTPS demo | [Apache 2.0](https://github.com/cloudflare/cloudflared/blob/master/LICENSE) |

Frame Check stores room data in the managed [Cloud Firestore](https://firebase.google.com/docs/firestore) service. Movie metadata and posters come from [TMDB](https://www.themoviedb.org/), and content warning reports come from [DoesTheDogDie.com](https://www.doesthedogdie.com/). The services and their data are subject to their respective terms.

## Test with two guests

1. Open **Group recommendations** in a regular browser window and create a two-person room. Open the invitation link in a private window on the same PC to join as a second guest.
2. In the first window, open **Browse movie genres**, select **Drama**, and choose **Done choosing**. Confirm that `1/2 submitted` appears.
3. Reopen the invitation in the first window, click **Edit choices**, and confirm the saved option is selected. Submit it again before the other guest finishes.
4. Submit in the second window and wait for results to appear automatically in the first. Confirm both display the same real movies in the same order, then reload an invitation and check that the result persists.
5. In a new room, search for a DDD warning such as `a dog dies` and select it. Submit from both windows. Confirm both show the same filtered list or the same empty-result message.

## Git workflow

Use `main` for stable releases and `dev` for reviewed integration. Start each independent task on a `feature/...` branch based on the latest `dev`. If a feature needs another unmerged branch, agree on the branch base and record the dependency in the PR.

Check normal, empty, and failure cases before committing. Review the diff and check for conflicts against the latest `dev` before pushing. Make focused commits using `feat:`, `fix:`, `style:`, or `data:`. Push the feature branch and open a PR into `dev`. Share the PR and test instructions with the team, then delete the feature branch after merge. Direct pushes to `main` and `dev` are prohibited. Firebase rule publications, deployments, pushes, and PR creation require prior agreement.

Keep HTML at the root or in `pages/`, CSS in `src/css/`, JavaScript in `src/js/`, JSON in `src/data/`, and images in `assets/`. Keep generated files such as `__pycache__/` and local configuration out of commits.
