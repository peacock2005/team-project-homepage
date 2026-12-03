import { createMoviePoster } from "./moviePoster.js";

export function showMovieDetails(movie, loadDetails) {
    const movieTitle = movie.title || "Untitled movie";
    const dialog = document.createElement("dialog");
    dialog.className = "movie-dialog";
    dialog.setAttribute("aria-labelledby", "movie-dialog-title");

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "movie-dialog_close";
    closeButton.textContent = "×";
    closeButton.setAttribute("aria-label", "Close movie details");

    const poster = createMoviePoster(movie.poster_path, {
        size: "w500",
        alt: `${movieTitle} poster`,
        eager: true,
    });
    poster.classList.add("movie-dialog_poster");

    const content = document.createElement("div");
    content.className = "movie-dialog_content";
    const title = document.createElement("h2");
    title.id = "movie-dialog-title";
    title.textContent = movieTitle;
    const releaseDate = document.createElement("p");
    const overview = document.createElement("p");
    overview.setAttribute("role", "status");

    function displayDetails(details) {
        releaseDate.textContent = details.release_date
            ? `Release date: ${details.release_date}`
            : "Release date unavailable";
        overview.textContent = details.overview || "No overview available.";
    }

    content.append(title, releaseDate, overview);
    dialog.append(closeButton, poster, content);
    document.body.append(dialog);
    const request = new AbortController();
    closeButton.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
        request.abort();
        dialog.remove();
    });
    dialog.showModal();

    if (!loadDetails) {
        displayDetails(movie);
        return;
    }
    overview.textContent = "Loading movie details…";
    loadDetails(request.signal).then(details => {
        if (request.signal.aborted) return;
        displayDetails(details);
        if (!movie.poster_path && details.poster_path) {
            const loaded = createMoviePoster(details.poster_path, { size: "w500", alt: `${movieTitle} poster`, eager: true });
            loaded.classList.add("movie-dialog_poster");
            poster.replaceWith(loaded);
        }
    }).catch(() => {
        if (!request.signal.aborted) overview.textContent = "Could not load movie details. Close and try again.";
    });
}
