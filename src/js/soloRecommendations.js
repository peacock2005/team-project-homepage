import { getMovieTriggers, loadMovieDetails } from "./api.js";
import { showMovieDetails } from "./movieDetails.js";
import { createMoviePoster } from "./moviePoster.js";

const form = document.querySelector("#filters-form");
const section = document.querySelector("#solo-recommendations");
const heading = section.querySelector("h2");
const status = section.querySelector("[role=status]");
const results = section.querySelector("ul");
const submitButton = document.querySelector('button[form="filters-form"]');
const optionsStatus = document.querySelector("[data-solo-options-status]");
const triggerSearch = form.querySelector("[data-solo-trigger-search]");
const genresPanel = form.querySelector(".genre-options");
const triggersPanel = form.querySelector(".content-warning-options");
const sources = document.createElement("p");
sources.hidden = true;
for (const [name, url] of [
    ["Movie data from TMDB", "https://www.themoviedb.org/"],
    ["Powered by DoesTheDogDie.com", "https://www.doesthedogdie.com/"],
]) {
    const link = document.createElement("a");
    link.textContent = name;
    link.href = url;
    if (sources.childNodes.length) sources.append(" · ");
    sources.append(link);
}
section.append(sources);
let request;

function addOption(panel, option, name, className) {
    const label = document.createElement("label");
    label.className = className;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = name;
    input.value = String(option.id);
    label.append(input, " ", option.name);
    panel.append(label);
}

function filterTriggers() {
    const query = triggerSearch.value.trim().toLowerCase();
    for (const label of triggersPanel.querySelectorAll("label")) {
        label.hidden = !label.textContent.toLowerCase().includes(query);
    }
    for (const category of triggersPanel.querySelectorAll("details")) {
        category.hidden = !category.querySelector("label:not([hidden])");
        if (query && !category.hidden) category.open = true;
    }
}

async function loadOptions() {
    submitButton.disabled = true;
    optionsStatus.textContent = "Loading movie genres and content warnings…";
    try {
        const response = await fetch("/api/group-options");
        if (!response.ok) throw new Error("Options unavailable");
        const { genres, triggers, categories } = await response.json();
        const byCategory = new Map();
        const savedGenres = new URLSearchParams(window.location.search).getAll("genre");
        for (const genre of genres) addOption(genresPanel, genre, "genre", "genre-option");
        for (const input of genresPanel.querySelectorAll("input")) input.checked = savedGenres.includes(input.value);
        for (const category of categories) {
            const details = document.createElement("details");
            const summary = document.createElement("summary");
            summary.textContent = category.name;
            details.append(summary);
            triggersPanel.append(details);
            byCategory.set(category.id, details);
        }
        for (const trigger of triggers) {
            addOption(byCategory.get(trigger.topicCategoryId) ?? triggersPanel,
                trigger, "content-warning", "content-warning-option");
        }
        const savedTriggers = new Set(history.state?.avoidedTriggers ?? []);
        for (const input of triggersPanel.querySelectorAll("input")) {
            if (!savedTriggers.has(input.value)) continue;
            input.checked = true;
            const category = input.closest("details");
            if (category) category.open = true;
        }
        filterTriggers();
        optionsStatus.textContent = "";
        submitButton.disabled = false;
    } catch {
        optionsStatus.textContent = "Could not load filters. Reload the page to try again.";
    }
}

triggerSearch.addEventListener("input", filterTriggers);
triggerSearch.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) event.preventDefault();
});
form.addEventListener("reset", () => {
    request?.abort();
    if (request) submitButton.disabled = false;
    request = undefined;
    triggerSearch.value = "";
    filterTriggers();
    section.hidden = true;
    results.replaceChildren();
    sources.hidden = true;
});

form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submitButton.disabled) return;

    const choices = new FormData(form);
    const controller = new AbortController();
    request = controller;
    section.hidden = false;
    heading.focus();
    results.replaceChildren();
    sources.hidden = true;
    status.textContent = "Finding matching movies…";
    submitButton.disabled = true;

    try {
        const response = await fetch("/api/solo-recommendations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ genres: choices.getAll("genre"), avoidedTriggers: choices.getAll("content-warning") }),
            signal: controller.signal,
        });
        if (!response.ok) throw new Error("Recommendations unavailable");
        const { movies } = await response.json();
        if (controller.signal.aborted) return;
        status.textContent = movies.length
            ? `${movies.length} matching ${movies.length === 1 ? "movie" : "movies"}.`
            : "No movies match your choices.";
        sources.hidden = false;
        for (const movie of movies) {
            const item = document.createElement("li");
            const title = document.createElement("span");
            title.className = "group-recommendation_title";
            title.textContent = movie.title;
            const genres = document.createElement("span");
            genres.className = "group-recommendation_genres";
            genres.textContent = movie.genres.join(" · ");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "group-recommendation_movie";
            button.setAttribute("aria-label", movie.title);
            button.append(createMoviePoster(movie.posterPath), title, genres);
            button.addEventListener("click", () => showMovieDetails(
                { title: movie.title, poster_path: movie.posterPath },
                signal => loadMovieDetails(movie.id, signal),
                signal => getMovieTriggers(movie.id, signal),
            ));
            const movieHeading = document.createElement("h3");
            movieHeading.append(button);
            item.append(movieHeading);
            results.append(item);
        }
    } catch {
        if (!controller.signal.aborted) status.textContent = "Could not load recommendations. Try again.";
    } finally {
        if (request === controller) {
            request = undefined;
            submitButton.disabled = false;
        }
    }
});

if (document.documentElement.dataset.view !== "group") void loadOptions();
