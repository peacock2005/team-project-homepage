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

    function showMovies(movieList) {
        // Clear the previous search results.
        movieGrid.replaceChildren();

        // Show the number of movies currently displayed.
        movieCount.textContent = movieList.length;

        if (movieList.length === 0) {
            movieGrid.textContent = "No movies found.";
            return;
        }

        movieList.forEach((movie) => {
            // Create a card for each movie.
            const card = document.createElement("article");
            card.className = "movie-card";

            // Use a button so both the poster and title open the details.
            const openButton = document.createElement("button");
            openButton.type = "button";
            openButton.className = "movie-card_button";

            const movieTitle = movie.title || "Untitled movie";
            const posterUrl = movie.poster_path
            ? `https://image.tmdb.org/t/p/w500${movie.poster_path}`
            : "";
        
            if (posterUrl) {
                const poster = document.createElement("img");
                poster.className = "movie-card_poster";
                poster.src = posterUrl;
                poster.alt = "";
                poster.loading = "lazy";
                openButton.appendChild(poster);
            } else {
                const noPoster = document.createElement("div");
                noPoster.className = "movie-card_no-poster";
                noPoster.textContent = "No poster available";
                openButton.appendChild(noPoster);
            }
        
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
            
                if (posterUrl) {
                    const dialogPoster = document.createElement("img");
                    dialogPoster.className = "movie-dialog_poster";
                    dialogPoster.src = posterUrl;
                    dialogPoster.alt = `${movieTitle} poster`;
                    dialog.appendChild(dialogPoster);
                }
            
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

                const triggers = document.createElement("section");
                const triggerHeading = document.createElement("h3");
                triggerHeading.textContent = "Content triggers";
                const triggerStatus = document.createElement("p");
                triggerStatus.setAttribute("role", "status");
                triggerStatus.textContent = "Loading trigger information…";
                triggers.append(triggerHeading, triggerStatus);

                content.append(dialogTitle, releaseDate, overview, triggers);
                dialog.prepend(closeButton);
                dialog.appendChild(content);
                document.body.appendChild(dialog);

                closeButton.addEventListener("click", () => dialog.close());
                const triggerRequest = new AbortController();
                dialog.addEventListener("close", () => {
                    triggerRequest.abort();
                    dialog.remove();
                });

                dialog.showModal();
                if (Number.isInteger(movie.id) && movie.id > 0) {
                    void showMovieTriggers(triggers, movie.id, triggerRequest.signal);
                } else {
                    triggerStatus.textContent = "Trigger information for this movie has not been confirmed yet.";
                }
            });
        });
    }

    async function handleSearch() {
        const query = searchInput.value.trim();

        if (!query) {
            movieGrid.textContent = "Please enter a movie title.";
            movieCount.textContent = "0";
            return;
        }

        movieGrid.textContent = "Searching...";
        movieCount.textContent = "0";

        try {
            const movies = await searchMovies(query);
            showMovies(movies);
        } catch (error) {
            console.error("Movie search failed:", error);
            movieGrid.textContent = "Could not load movies. Please try again.";
        }
    }

    if (document.documentElement.dataset.view === "search") {
        searchForm.addEventListener("submit", event => {
            event.preventDefault();
            const url = new URL(window.location.href);
            url.searchParams.set("q", searchInput.value.trim());
            history.replaceState(null, "", url);
            void handleSearch();
        });
        searchInput.value = new URLSearchParams(window.location.search).get("q") ?? "";
        if (searchInput.value.trim()) {
            void handleSearch();
            return;
        }
    }

    // Wait for the user to enter a search query.
    movieGrid.textContent = "Search for a movie by title.";
    movieCount.textContent = "0";
}

startApp();