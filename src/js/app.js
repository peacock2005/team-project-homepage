import { showMovieDetails } from "./movieDetails.js";
import { createMoviePoster } from "./moviePoster.js";

const initialView = document.documentElement.dataset.view;
const inSearch = initialView === "home" || initialView === "search";
const filterForm = document.querySelector("#filters-form");
if (inSearch) {
    const panel = document.querySelector(".search-row_filters");
    const sidebar = document.querySelector("#filters");
    panel.append(sidebar);
}

import { getMovieTriggers, searchMovies } from "./api.js";

async function showMovieTriggers(section, movieId, signal) {
    const status = section.querySelector("[role=status]");
    try {
        const data = await getMovieTriggers(movieId, signal);
        if (data.status === "unknown") {
            status.textContent = "Trigger information for this movie has not been confirmed yet.";
            return;
        }

        const reported = data.triggers.filter(trigger => trigger.status === "reported");
        status.textContent = reported.length
            ? "The community has reported the following triggers."
            : "There are no positive trigger reports in the available data.";
        const source = document.createElement("a");
        source.href = "https://www.doesthedogdie.com";
        source.textContent = "Powered by DoesTheDogDie.com";
        section.append(source);

        if (reported.length) {
            const list = document.createElement("ul");
            for (const trigger of reported) {
                const item = document.createElement("li");
                item.textContent = trigger.name;
                list.append(item);
            }
            section.insertBefore(list, source);
        }
    } catch {
        if (!signal.aborted) {
            status.textContent = "Could not load trigger information. Please try again.";
        }
    }
}

import { setupGroupSurvey } from "./groupSurvey.js";

setupGroupSurvey(document.querySelector(".group-survey"));
// Open the filters on wider screens and collapse them on small screens.
const filtersPanel = document.querySelector(".filters-panel");
const smallScreen = window.matchMedia("(max-width: 767px)");

function updateFiltersPanel(event) {
    if (!filtersPanel) return;

    filtersPanel.open = document.documentElement.dataset.view === "solo" || !event.matches;
}

updateFiltersPanel(smallScreen);
smallScreen.addEventListener("change", updateFiltersPanel);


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

            openButton.addEventListener("click", () => showMovieDetails(movie));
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