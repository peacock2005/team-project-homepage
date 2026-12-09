import { showMovieDetails } from "./movieDetails.js";
import { createMoviePoster } from "./moviePoster.js";

const initialView = document.documentElement.dataset.view;
const currentNavigation = initialView === "group" ? "group" : "home";
document.querySelector(`.site-nav [data-nav="${currentNavigation}"]`)?.setAttribute("aria-current", "page");
const inSearch = initialView === "home" || initialView === "search";
const filterForm = document.querySelector("#filters-form");
if (inSearch) {
    const panel = document.querySelector(".search-row_filters");
    const sidebar = document.querySelector("#filters");
    panel.append(sidebar);
}

import { getMovieTriggers, loadMovieDetails, searchMovies } from "./api.js";

import { setupGroupSurvey } from "./groupSurvey.js";

setupGroupSurvey(document.querySelector(".group-survey"));
// Open the filters on wider screens and collapse them on small screens.
const filtersPanel = document.querySelector(".filters-panel");
const smallScreen = window.matchMedia("(max-width: 767px)");

function updateFiltersPanel(event) {
    if (!filtersPanel) return;

    // The outer Filters disclosure controls visibility on home and search.
    filtersPanel.open = inSearch || document.documentElement.dataset.view === "solo" || !event.matches;
}

updateFiltersPanel(smallScreen);
smallScreen.addEventListener("change", updateFiltersPanel);


async function startApp() {
    const searchInput = document.querySelector("#search-input");
    const searchForm = document.querySelector(".search-row");
    const movieGrid = document.querySelector("#movie-grid");
    const movieCount = document.querySelector(".search-row_number");
    const resultsLabel = document.querySelector(".search-row_label");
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

            openButton.addEventListener("click", () => showMovieDetails(
                movie,
                signal => loadMovieDetails(movie.id, signal),
                signal => getMovieTriggers(movie.id, signal),
            ));
        });
    }

    async function loadPage(search, page) {
        const restorePaginationFocus = page > 1 && document.activeElement === more;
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
            if (more.hidden && restorePaginationFocus
                && (document.activeElement === more || document.activeElement === document.body)) {
                const nextMovie = newMovies.length
                    ? movieGrid.children[movieGrid.childElementCount - newMovies.length].querySelector("button")
                    : null;
                (nextMovie ?? pageStatus).focus();
            }
        } catch {
            if (activeSearch !== search) return;
            if (page === 1) movieGrid.replaceChildren();
            pageStatus.textContent = page === 1
                ? "Could not load movies. Please try again."
                : "Could not load more movies. Try again.";
        } finally {
            if (activeSearch === search) more.disabled = false;
        }
    }

    function handleSearch(choices) {
        const search = { query: searchInput.value.trim(), choices, page: 0, seen: new Set() };
        activeSearch = search;
        more.hidden = true;
        movieCount.textContent = "0";
        resultsLabel.textContent = search.query ? "Search results" : "Popular movies";
        movieGrid.textContent = search.query ? "Searching…" : "Loading popular movies…";
        void loadPage(search, 1);
    }

    more.addEventListener("click", () => {
        if (activeSearch && !more.disabled && !more.hidden) void loadPage(activeSearch, activeSearch.page + 1);
    });

    if (inSearch) {
        const params = new URLSearchParams(window.location.search);
        searchInput.value = params.get("q") ?? "";
        searchForm.addEventListener("submit", event => {
            event.preventDefault();
            const query = searchInput.value.trim();
            if (!query) {
                searchInput.focus();
                return;
            }
            document.querySelector(".search-row_filters").open = false;
            const data = new FormData(filterForm);
            const choices = { genres: data.getAll("genre"), avoidedTriggers: data.getAll("content-warning") };
            const url = new URL(window.location.href);
            soloResults.hidden = true;
            url.search = new URLSearchParams({ view: "search", q: query });
            for (const genre of choices.genres) url.searchParams.append("genre", genre);
            // Keep content warning preferences out of the browser URL.
            history.replaceState({ avoidedTriggers: choices.avoidedTriggers }, "", url);
            document.documentElement.dataset.view = "search";
            void handleSearch(choices);
        });
        // "Recommend for me" in the filter panel: leave the search results and show recommendations.
        filterForm.addEventListener("submit", () => {
            activeSearch = undefined;
            more.hidden = true;
            pageStatus.textContent = "";
            document.querySelector(".search-row_filters").open = false;
            document.documentElement.dataset.view = "home";
            const url = new URL(window.location.href);
            url.search = "";
            history.replaceState(null, "", url);
        });
        if (initialView === "search" && searchInput.value.trim()) {
            void handleSearch({ genres: params.getAll("genre"), avoidedTriggers: history.state?.avoidedTriggers ?? [] });
            return;
        }
    }

    // On the home page, show popular movies until the user searches.
    if (initialView === "home") handleSearch({ genres: [], avoidedTriggers: [] });
}

startApp();
