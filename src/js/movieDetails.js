import { createMoviePoster } from "./moviePoster.js";

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function formatRuntime(minutes) {
    if (!minutes) return "";
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours ? `${hours} h ${rest} min` : `${rest} min`;
}

// Show a movie in a modal dialog.
// loadDetails(signal) fetches the full TMDB details, and loadTriggers(signal)
// fetches the DoesTheDogDie content warnings. Both are optional.
export function showMovieDetails(movie, loadDetails, loadTriggers) {
    const returnFocus = document.activeElement;
    const movieTitle = movie.title || "Untitled movie";
    const dialog = element("dialog", "movie-dialog");
    dialog.setAttribute("aria-labelledby", "movie-dialog-title");

    const closeButton = element("button", "movie-dialog_close", "×");
    closeButton.type = "button";
    closeButton.autofocus = true;
    closeButton.setAttribute("aria-label", "Close movie details");

    // Top part: poster on the left, information on the right.
    const hero = element("div", "movie-dialog_hero");
    let poster = createMoviePoster(movie.poster_path, { size: "w500", alt: `${movieTitle} poster`, eager: true });
    poster.classList.add("movie-dialog_poster");

    const info = element("div", "movie-dialog_info");
    const eyebrow = element("p", "movie-dialog_eyebrow");
    const title = element("h2", "movie-dialog_title", movieTitle);
    title.id = "movie-dialog-title";
    const originalTitle = element("p", "movie-dialog_original-title");
    const meta = element("div", "movie-dialog_meta");
    const tagline = element("p", "movie-dialog_tagline");
    const overview = element("p", "movie-dialog_overview");
    overview.setAttribute("role", "status");
    const credits = element("p", "movie-dialog_credits");
    info.append(eyebrow, title, originalTitle, meta, tagline, overview, credits);
    hero.append(poster, info);

    // Bottom part: content guide from DoesTheDogDie.
    const guide = element("section", "movie-dialog_guide");
    guide.setAttribute("aria-labelledby", "movie-dialog-guide-title");
    const guideHeader = element("div", "movie-dialog_guide-header");
    const guideTitle = element("h3", "movie-dialog_guide-title", "Is this the right film for you?");
    guideTitle.id = "movie-dialog-guide-title";
    const guideCount = element("span", "movie-dialog_guide-count");
    guideCount.hidden = true;
    guideHeader.append(guideTitle, guideCount);
    const guideStatus = element("p", "movie-dialog_guide-status");
    guideStatus.setAttribute("role", "status");
    const guideGrid = element("ul", "movie-dialog_guide-grid");
    guideGrid.setAttribute("role", "list");
    const guideNote = element("p", "movie-dialog_note",
        "What feels sensitive varies from person to person. Reports come from the community and may be incomplete.");
    guide.append(guideHeader, guideStatus, guideNote);

    function displayDetails(details) {
        const year = details.release_date?.slice(0, 4);
        eyebrow.textContent = year ? `Movie / ${year}` : "Movie";

        const original = details.original_title;
        originalTitle.textContent = original && original !== movieTitle ? original : "";
        originalTitle.hidden = !originalTitle.textContent;

        meta.replaceChildren();
        for (const genre of details.genres ?? []) meta.append(element("span", "movie-dialog_chip", genre));
        const facts = [
            year,
            details.countries?.join(", "),
            formatRuntime(details.runtime),
            details.certification ? `Rated ${details.certification}` : "",
        ].filter(Boolean);
        if (facts.length) meta.append(element("span", "movie-dialog_facts", facts.join(" · ")));
        meta.hidden = !meta.children.length;

        tagline.textContent = details.tagline || "";
        tagline.hidden = !details.tagline;
        overview.textContent = details.overview || "No overview available.";

        credits.replaceChildren();
        const addCredit = (label, names) => {
            if (!names?.length) return;
            if (credits.children.length) credits.append(" · ");
            credits.append(element("span", "movie-dialog_credit-label", label), ` ${names.join(", ")}`);
        };
        addCredit(details.directors?.length > 1 ? "Directors" : "Director", details.directors);
        addCredit("Cast", details.cast);
        credits.hidden = !credits.children.length;
    }

    function displayTriggers(data) {
        guideGrid.replaceChildren();
        if (data.status === "unknown") {
            guideStatus.textContent = "Content warnings for this movie have not been confirmed yet.";
            return;
        }
        // A single "yes" vote is not enough: only show a warning when most voters agree.
        const yes = trigger => trigger.yes ?? (trigger.status === "reported" ? 1 : 0);
        const no = trigger => trigger.no ?? 0;
        const checked = data.triggers.filter(trigger => trigger.status !== "unknown");
        const confirmed = checked.filter(trigger => yes(trigger) > no(trigger))
            .sort((a, b) => yes(b) - yes(a));
        const disputed = checked.filter(trigger => yes(trigger) > 0 && yes(trigger) <= no(trigger))
            .sort((a, b) => yes(b) - yes(a));

        guideCount.textContent = `${checked.length} topics reviewed`;
        guideCount.hidden = false;
        guideStatus.textContent = confirmed.length
            ? "A spoiler-light guide to help you decide. Most voters say this movie contains:"
            : "No reviewed warning received more yes than no votes.";

        if (disputed.length) {
            guideStatus.textContent += disputed.length === 1
                ? " One warning has conflicting reports."
                : ` ${disputed.length} warnings have conflicting reports.`;
        }

        const addCard = (list, trigger, label, modifier) => {
            const card = element("li", "movie-dialog_guide-card");
            const text = element("span", "movie-dialog_guide-text");
            text.append(
                element("span", "movie-dialog_guide-name", trigger.name),
                element("span", "movie-dialog_guide-votes", `${yes(trigger)} yes · ${no(trigger)} no`),
            );
            card.append(text, element("span", `movie-dialog_badge movie-dialog_badge--${modifier}`, label));
            list.append(card);
        };
        for (const trigger of confirmed) addCard(guideGrid, trigger, "Yes", "reported");
        if (confirmed.length) guideNote.before(guideGrid);

        if (disputed.length) {
            const more = element("details", "movie-dialog_disputed");
            more.append(element("summary", "", `Conflicting reports (${disputed.length})`));
            const list = element("ul", "movie-dialog_guide-grid");
            list.setAttribute("role", "list");
            for (const trigger of disputed) addCard(list, trigger, "Disputed", "disputed");
            more.append(list);
            guideNote.before(more);
        }

        const source = element("a", "movie-dialog_source", "Powered by DoesTheDogDie.com");
        source.href = data.source?.url || "https://www.doesthedogdie.com";
        source.target = "_blank";
        source.rel = "noopener";
        guideNote.after(source);
    }

    dialog.append(closeButton, hero);
    if (loadTriggers) dialog.append(guide);
    document.body.append(dialog);

    const request = new AbortController();
    closeButton.addEventListener("click", () => dialog.close());
    // Close when clicking on the dark backdrop outside the dialog.
    dialog.addEventListener("click", event => {
        if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
        request.abort();
        dialog.remove();
        if (returnFocus?.isConnected) returnFocus.focus();
    });
    dialog.showModal();

    displayDetails(movie);

    if (loadDetails) {
        overview.textContent = "Loading movie details…";
        loadDetails(request.signal).then(details => {
            if (request.signal.aborted) return;
            displayDetails({ ...movie, ...details });
            if (!movie.poster_path && details.poster_path) {
                const loaded = createMoviePoster(details.poster_path, { size: "w500", alt: `${movieTitle} poster`, eager: true });
                loaded.classList.add("movie-dialog_poster");
                poster.replaceWith(loaded);
                poster = loaded;
            }
        }).catch(() => {
            if (!request.signal.aborted) overview.textContent = movie.overview
                || "Could not load movie details. Close and try again.";
        });
    }

    if (loadTriggers) {
        guideStatus.textContent = "Loading content warnings…";
        loadTriggers(request.signal).then(data => {
            if (!request.signal.aborted) displayTriggers(data);
        }).catch(() => {
            if (!request.signal.aborted) guideStatus.textContent = "Could not load content warnings. Close and try again.";
        });
    }
}
