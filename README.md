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

   If `python server.py` does not work, try `python3 server.py` instead. The command depends on how Python is installed and configured on your system.

5. Open [Frame Check on localhost](http://127.0.0.1:8000/). A localhost invitation works on the machine running the server. To join from separate devices, open the app from a shared server address before creating the room.

## Search and personal recommendations

1. The home screen shows popular TMDB movies until you search. **Load more** appends the next page.
2. Expand **Filters** to choose from all 19 TMDB movie genres and search or browse DoesTheDogDie (DDD) content warnings. Filters are optional. Use **Reset** to clear your choices.
3. Enter a title and select **Search** to see matching TMDB titles. To get recommendations without a title, open **Filters** and select **Recommend for me**. With no filters selected, it returns up to five popular movies.
4. Submitting closes the filter panel and keeps the selected filters available for the next search. Title search shows up to 20 results per TMDB page. **Load more** appends the next page using the same filters. A page may add fewer than 20 movies if filters exclude results or if titles are already displayed. When a page has no matches, **Load more** stays available if there are more pages.
5. Movie cards open a details dialog with genres, runtime, age rating, director, cast and a content guide. The guide shows the DDD topics most voters reported for that movie. Topics with mostly "no" votes are collapsed under **Disputed**. A movie whose poster is unavailable shows **No poster available**.
6. Use the navigation in the header to switch between **Search movies** and **Group recommendations**. On screens narrower than 768px, the navigation is behind the menu button.

Title search with content warnings checks up to 12 candidates per TMDB page. Personal recommendations use the shared movie selection rules below.

## Personal and group recommendation algorithm

Both modes use the same rule-based movie selection and preserve TMDB popularity order. The input is one person's selections for personal recommendations and the combined selections of all participants for group recommendations.

| Rule             | Personal recommendations                | Group recommendations                                  |
| ---------------- | --------------------------------------- | ------------------------------------------------------ |
| Genres           | Match any genre you select              | Match any genre selected by at least one participant   |
| Content warnings | Apply every warning you choose to avoid | Apply every warning chosen by at least one participant |

1. **Build the candidate list.** Use TMDB Discover in descending popularity order. Apply the selected genres as an OR filter. If no genre is selected, fetch candidates without a genre restriction.
2. **Check content warnings.** If no warning is selected, return the first five candidates. Otherwise, match candidates to DoesTheDogDie (DDD) by TMDB movie ID. For each selected warning, require at least one report of absence and zero reports of presence. A positive report takes precedence when reports conflict. An unmatched title, a missing warning entry, or an entry without a usable vote is treated as unknown. A candidate with any selected warning reported or unknown is excluded.
3. **Limit the checks and select results.** Check up to the first eight candidates. If fewer than five pass, check up to four more from the same list. Return up to five passing movies in their original popularity order, including titles, genres, and available posters. An empty list means none of the checked candidates met the conditions. A provider error leaves the request retryable, and the group result is finalized only after the lookup succeeds.

For example, if one guest chooses Drama and another chooses Comedy and avoids `a dog dies`, the group can receive either genre. Each recommended title must have a DDD report that no dog dies and no report that one does. A title with unknown data for that warning is excluded.

### Recommendation limits

DDD relies on viewer reports. Coverage varies by movie and by warning. A vote that a scene is absent is evidence from a viewer, and the scene may still occur. A movie can have reports for one warning and lack information for another. Selecting several warnings can therefore exclude movies even when nobody has reported the scenes the group wants to avoid.

To keep API calls bounded, a recommendation request with warnings checks at most 12 popular candidates and displays up to five matches. A result of two means two of the checked movies qualified. A result of zero means none qualified in that batch. Other movies farther down the TMDB list may still qualify. **Load more** is currently available for title searches and the popular movies on the home screen only.

### Where the filters and reports come from

- The browser loads available filters from `/api/group-options`. The server gets genres from TMDB, trigger IDs and names from DDD's `topics`, and category names from `topiccategories`. The UI groups triggers by category ID and matches searches against their display names. Selections are submitted as IDs, such as `153` for `a dog dies`. API keys stay on the server.
- For each candidate, the server looks for exactly one DDD movie record with the same TMDB ID. No exact match or multiple exact matches leave the title unconfirmed. For a matched movie, the server checks the yes/no report counts for each selected DDD topic ID.
- The server temporarily reuses recent movie checks and serializes concurrent result requests for the same room to reduce repeated calls. A group lookup rate-limited by an external provider shows a retry message. The room result is still pending until a lookup succeeds.

### Group submissions and results

- The creator sets the total number of participants (2–30, including the creator). Results are calculated once the expected number of participants has submitted. Each participant can update their own choices until a result is finalized.
- Firestore stores one finalized list per room. All participants receive the same list and order, including after reopening the invitation. Select a recommended title to open its movie details. Individual selections stay private.
- Previously finalized demo rooms keep their stored results. Use a new room to test the live catalog or replace legacy demo warnings.

After submitting, keep the room open. Every participant’s screen checks for results automatically, including the screen of the person who submitted first. Both guests can wait without pressing **Check results**.

| Message on screen                                                            | What to do                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1/2 submitted`                                                              | Wait for the other guest to submit.                                                                                                                                                                |
| `Checking submissions and searching for group recommendations…`              | Wait while the server checks submissions and looks up movies. Checking content warnings can take time.                                                                                             |
| `Checking again automatically in … seconds` or `Checking again in … seconds` | Leave the page open. For a rate limit (HTTP 429), the page waits for the displayed interval. For temporary errors (502, 503, 504), it retries after 5 seconds and then after 10 seconds if needed. |
| `Could not load group recommendations. Check again to retry.`                | Press **Check results** once. This retries the lookup using the choices already submitted.                                                                                                         |
| `No movies match the group’s choices.`                                       | The lookup finished successfully. None of the checked movies passed all the group’s filters.                                                                                                       |

## Open-source software and external services

| Open-source component     | Use in Frame Check                                                  | License                                                                             |
| ------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Firebase JavaScript SDK   | Guest sign-in and browser access to Firestore                       | [Apache 2.0](https://github.com/firebase/firebase-js-sdk/blob/main/LICENSE)         |
| Firebase Admin Python SDK | Verify guest tokens and manage group results on the server          | [Apache 2.0](https://github.com/firebase/firebase-admin-python/blob/master/LICENSE) |
| Cloudflare cloudflared    | Optional tool for sharing a temporary HTTPS demo                    | [Apache 2.0](https://github.com/cloudflare/cloudflared/blob/master/LICENSE)         |
| Bootstrap                 | Collapsible navigation menu on small screens (loaded from jsDelivr) | [MIT](https://github.com/twbs/bootstrap/blob/main/LICENSE)                          |

Frame Check stores room data in the managed [Cloud Firestore](https://firebase.google.com/docs/firestore) service. Movie metadata and posters come from [TMDB](https://www.themoviedb.org/), and content warning reports come from [DoesTheDogDie.com](https://www.doesthedogdie.com/). The services and their data are subject to their respective terms.

## Test with two guests

1. Open **Group recommendations** in a regular browser window and create a two-person room. Open the invitation link in a private window on the same PC to join as a second guest.
2. In the first window, select **Drama** under **Genre**, and choose **Done choosing**. Confirm that `1/2 submitted` appears.
3. Reopen the invitation in the first window, click **Edit choices**, and confirm the saved option is selected. Submit it again before the other guest finishes.
4. Submit in the second window and wait for results to appear automatically in the first. Confirm both display the same real movies in the same order, then reload an invitation and check that the result persists.
5. In a new room, search for a DDD warning such as `a dog dies` and select it. Submit from both windows. Confirm both show the same filtered list or the same empty-result message.

## Demo checklist and troubleshooting

| Check                    | Steps and expected result                                                                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title search and details | Search for `Spirited Away` and open the matching movie card. The title and detail dialog should appear.                                                                                              |
| Search pagination        | Search for `a` and select **Load more**. An unfiltered page usually adds 20 cards and preserves the earlier results. A new search starts from page one.                                              |
| Personal recommendations | Open **Filters**, choose **Drama**, then select **Recommend for me**. The results show up to five movies with titles and available posters. **Reset** clears the choices and recommendation results. |
| Group recommendations    | Select **Group recommendations** in the header. Use the two-guest procedure above and confirm the lists match after the last submission and after reload.                                            |

- If the page fails to load, confirm the Python server is still running and use the port printed at startup. Restart the server after changing Python code.
- If filters or movies fail to load, check the server's TMDB and DDD credentials. DDD can rate-limit requests during repeated tests. Try again later if that happens. A successful empty result is shown separately from an API failure.
- If group results fail, check the server's Firebase project and Firestore permissions. Use separate browser sessions for the two guests.
- If using a temporary HTTPS demo, create the room from the shared HTTPS address before copying the invitation. The link works while the host's local server and tunnel are running.

## Git workflow

Use `main` for stable releases and `dev` for reviewed integration. Start each independent task on a `feature/...` branch based on the latest `dev`. If a feature needs another unmerged branch, agree on the branch base and record the dependency in the PR.

Check normal, empty, and failure cases before committing. Review the diff and check for conflicts against the latest `dev` before pushing. Make focused commits using `feat:`, `fix:`, `style:`, or `data:`. Push the feature branch and open a PR into `dev`. Share the PR and test instructions with the team, then delete the feature branch after merge. Direct pushes to `main` and `dev` are prohibited. Firebase rule publications, deployments, pushes, and PR creation require prior agreement.

Keep HTML at the root or in `pages/`, CSS in `src/css/`, JavaScript in `src/js/`, JSON in `src/data/`, and images in `assets/`. Keep generated files such as `__pycache__/` and local configuration out of commits.
