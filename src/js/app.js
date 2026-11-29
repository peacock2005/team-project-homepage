import { createMoviePoster } from "./moviePoster.js";
import { searchMovies } from "./api.js";
const initialView = document.documentElement.dataset.view;
const inSearch = initialView === "home" || initialView === "search";
const filterForm = document.querySelector("#filters-form");
if (inSearch) {
    const panel = document.querySelector(".search-row_filters");
    const sidebar = document.querySelector("#filters");
    panel.append(sidebar);
}

async function startApp() {
    const searchInput = document.querySelector("#search-input");
    const searchForm = document.querySelector(".search-row");
    const movieGrid = document.querySelector("#movie-grid");
    const movieCount = document.querySelector(".search-row_number");
    const searchButton = searchForm.querySelector("#search-button");
    const soloResults = document.querySelector("#solo-recommendations");
    const more = document.querySelector("#search-load-more");
    const pageStatus = document.querySelector("#search-page-status");
    let activeSearch;

    function showMovies(movieList) {
        movieList.forEach((movie) => {
            // Create a card for each movie.
            const card = document.createElement("article");
            card.className = "movie-card";

            // Use a button so both the poster and title open the details.
            const openButton = document.createElement("button");
            openButton.type = "button";
            openButton.className = "movie-card_button";

            const movieTitle = movie.title || "Untitled movie";
            openButton.append(createMoviePoster(movie.poster_path, { size: "w500" }));

            const title = document.createElement("span");
            title.className = "movie-card_title";
            title.textContent = movieTitle;
        
            openButton.appendChild(title);
            card.appendChild(openButton);
            movieGrid.appendChild(card);

            // Open a dialog with the selected movie's details.
            openButton.addEventListener("click", () => {
                const dialog = document.createElement("dialog");
                dialog.className = "movie-dialog";
                dialog.setAttribute("aria-labelledby", "movie-dialog-title");

                const closeButton = document.createElement("button");
                closeButton.type = "button";
                closeButton.className = "movie-dialog_close";
                closeButton.textContent = "×";
                closeButton.setAttribute("aria-label", "Close movie details");
            
                const dialogPoster = createMoviePoster(movie.poster_path, { size: "w500", alt: `${movieTitle} poster`, eager: true });
                dialogPoster.classList.add("movie-dialog_poster");
                dialog.append(dialogPoster);

                const content = document.createElement("div");
                content.className = "movie-dialog_content";

                const dialogTitle = document.createElement("h2");
                dialogTitle.id = "movie-dialog-title";
                dialogTitle.textContent = movieTitle;

                const releaseDate = document.createElement("p");
                releaseDate.textContent = movie.release_date
                ? `Release date: ${movie.release_date}`
                : "Release date unavailable";

                const overview = document.createElement("p");
                overview.textContent = movie.overview || "No overview available.";

                content.append(dialogTitle, releaseDate, overview);
                dialog.prepend(closeButton);
                dialog.appendChild(content);
                document.body.appendChild(dialog);

                closeButton.addEventListener("click", () => dialog.close());
                dialog.addEventListener("close", () => dialog.remove());

                dialog.showModal();
            });
        });
    }

    async function loadPage(search, page) {
        more.disabled = true;
        pageStatus.textContent = page > 1 ? "Loading more movies…" : "";
        try {
            const { results, total_pages: totalPages } = await searchMovies(search.query, { ...search.choices, page });
            if (activeSearch !== search) return;
            if (page === 1) movieGrid.replaceChildren();
            const newMovies = results.filter(movie => {
                if (search.seen.has(movie.id)) return false;
                search.seen.add(movie.id);
                return true;
            });
            showMovies(newMovies);
            search.page = page;
            movieCount.textContent = search.seen.size;
            more.hidden = page >= Math.min(totalPages || page, 500);
            movieGrid.querySelector("[data-empty-search]")?.remove();
            if (!search.seen.size) {
                const empty = document.createElement("p");
                empty.dataset.emptySearch = "";
                empty.textContent = more.hidden ? "No movies found." : "No matches yet. Load more to check the next page.";
                movieGrid.append(empty);
            }
            pageStatus.textContent = page > 1 && !newMovies.length && search.seen.size
                ? "No additional matches on this page." : "";
        } catch {
            if (activeSearch !== search) return;
            if (page === 1) movieGrid.textContent = "Could not load movies. Please try again.";
            else pageStatus.textContent = "Could not load more movies. Try again.";
        } finally {
            if (activeSearch === search) more.disabled = false;
        }
    }

    function handleSearch(choices) {
        const search = { query: searchInput.value.trim(), choices, page: 0, seen: new Set() };
        activeSearch = search;
        more.hidden = true;
        movieCount.textContent = "0";
        movieGrid.textContent = "Searching…";
        void loadPage(search, 1);
    }

    more.addEventListener("click", () => {
        if (activeSearch && !more.disabled && !more.hidden) void loadPage(activeSearch, activeSearch.page + 1);
    });

    if (inSearch) {
        const params = new URLSearchParams(window.location.search);
        const updateButton = () => {
            searchButton.textContent = searchInput.value.trim() ? "Search" : "Recommend for me";
        };
        searchInput.value = params.get("q") ?? "";
        updateButton();
        searchInput.addEventListener("input", updateButton);
        searchForm.addEventListener("submit", event => {
            event.preventDefault();
            document.querySelector(".search-row_filters").open = false;
            const query = searchInput.value.trim();
            const data = new FormData(filterForm);
            const choices = { genres: data.getAll("genre"), avoidedTriggers: data.getAll("content-warning") };
            const url = new URL(window.location.href);
            if (!query) {
                activeSearch = undefined;
                more.hidden = true;
                pageStatus.textContent = "";
                document.documentElement.dataset.view = "home";
                url.search = "";
                history.replaceState(null, "", url);
                filterForm.requestSubmit();
                return;
            }
            soloResults.hidden = true;
            url.search = new URLSearchParams({ view: "search", q: query });
            for (const genre of choices.genres) url.searchParams.append("genre", genre);
            // Keep content warning preferences out of the browser URL.
            history.replaceState({ avoidedTriggers: choices.avoidedTriggers }, "", url);
            document.documentElement.dataset.view = "search";
            void handleSearch(choices);
        });
        if (initialView === "search" && searchInput.value.trim()) {
            void handleSearch({ genres: params.getAll("genre"), avoidedTriggers: history.state?.avoidedTriggers ?? [] });
            return;
        }
    }

    // Wait for the user to enter a search query.
    movieGrid.textContent = "Search for a movie by title.";
    movieCount.textContent = "0";
}

startApp();