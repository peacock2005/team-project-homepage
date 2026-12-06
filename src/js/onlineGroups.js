import { getMovieTriggers, loadMovieDetails } from "./api.js";
import { showMovieDetails } from "./movieDetails.js";
import { createMoviePoster } from "./moviePoster.js";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const roomCodePattern = /^[A-HJ-NP-Z2-9]{8}$/;

export function normalizeRoomCode(value) {
    const code = value.trim().toUpperCase();
    return roomCodePattern.test(code) ? code : null;
}

export function makeInviteLink(pageUrl, code) {
    const url = new URL(pageUrl);
    url.search = "";
    url.hash = "";
    url.searchParams.set("view", "group");
    url.searchParams.set("room", code);
    return url.href;
}

function generateRoomCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
}

export function setupOnlineGroups(section) {
    const joinForm = section.querySelector("form");
    const codeInput = joinForm.elements.roomCode;
    const room = section.querySelector(".online-groups_room");
    const heading = room.querySelector("h3");
    const details = room.querySelector("p");
    const inviteField = room.querySelector("input");
    const inviteLabel = room.querySelector("label");
    const status = section.querySelector("[role=status]");
    const preferences = room.querySelector(".online-groups_preferences");
    const preferenceStatus = preferences.querySelector("[role=status]");
    const saveButton = preferences.querySelector('button[type="submit"]');
    const triggerSearch = preferences.querySelector("[data-trigger-search]");
    const triggerOptions = preferences.querySelector("[data-trigger-options]");
    const genreOptions = preferences.querySelector("[data-genre-options]");
    const resultSources = room.querySelector("[data-result-sources]");
    let optionsRequest;

    function loadOptions() {
        optionsRequest ??= fetch("/api/group-options")
            .then(response => {
                if (!response.ok) throw new Error("Group options unavailable.");
                return response.json();
            })
            .catch(error => {
                optionsRequest = undefined;
                throw error;
            });
        return optionsRequest;
    }

    function addChoice(parent, name, option, checked) {
        const label = document.createElement("label");
        label.className = name === "genre" ? "genre-option" : "content-warning-option";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.name = name;
        input.value = String(option.id);
        input.checked = checked;
        label.append(input, " ", option.name);
        parent.append(label);
    }

    function showOptions(options, selected) {
        triggerSearch.value = "";
        triggerOptions.replaceChildren();
        genreOptions.replaceChildren();
        for (const genre of options.genres) {
            addChoice(genreOptions, "genre", genre,
                selected.genre.has(String(genre.id)) || selected.genre.has(genre.name));
        }
        const categories = new Map();
        for (const category of options.categories) {
            const details = document.createElement("details");
            const summary = document.createElement("summary");
            summary.textContent = category.name;
            details.append(summary);
            triggerOptions.append(details);
            categories.set(category.id, details);
        }
        for (const trigger of options.triggers) {
            const category = categories.get(trigger.topicCategoryId) ?? triggerOptions;
            const checked = selected.trigger.has(String(trigger.id));
            addChoice(category, "trigger", trigger, checked);
            if (checked && category instanceof HTMLDetailsElement) category.open = true;
        }
        filterTriggers();
    }

    function filterTriggers() {
        const query = triggerSearch.value.trim().toLowerCase();
        for (const label of triggerOptions.querySelectorAll("label")) {
            label.hidden = !label.textContent.toLowerCase().includes(query);
        }
        for (const details of triggerOptions.querySelectorAll("details")) {
            details.hidden = !details.querySelector("label:not([hidden])");
            if (query && !details.hidden) details.open = true;
        }
    }
    triggerSearch.addEventListener("input", filterTriggers);
    triggerSearch.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.isComposing) event.preventDefault();
    });
    let activeRoom;
    const choiceGroups = preferences.querySelectorAll("fieldset, [data-preferences-divider]");
    const editButton = preferences.querySelector("[data-edit-choices]");
    const createButton = section.querySelector("[data-create-room]");
    const groupSizeInput = section.querySelector("#group-size");
    const joinButton = joinForm.querySelector('button[type="submit"]');
    let preferencesReady = false;
    let resultRequest;
    let resultTimer;
    let resultDelay = 5000;
    let temporaryFailures = 0;
    const resultPanel = room.querySelector(".online-groups_results");
    const resultHeading = resultPanel.querySelector("#group-results-title");
    const resultStatus = resultPanel.querySelector("[role=status]");
    const resultList = resultPanel.querySelector("ul");
    const refreshButton = resultPanel.querySelector("[data-refresh-results]");

    function resetResults() {
        clearTimeout(resultTimer);
        resultDelay = 5000;
        resultRequest?.abort();
        resultPanel.hidden = true;
        resultList.replaceChildren();
        resultSources.hidden = true;
        refreshButton.hidden = false;
        refreshButton.removeAttribute("aria-disabled");
    }

    async function refreshResults(code, automatic = false) {
        clearTimeout(resultTimer);
        if (!automatic) {
            resultDelay = 5000;
            temporaryFailures = 0;
        }
        resultRequest?.abort();
        const request = new AbortController();
        resultRequest = request;
        resultPanel.hidden = false;
        refreshButton.setAttribute("aria-disabled", "true");
        if (!automatic) {
            resultStatus.textContent = "Checking submissions and searching for group recommendations…";
        }
        try {
            const { loadRoomResult } = await import("./groupRooms.js");
            const result = await loadRoomResult(code, request.signal);
            if (request.signal.aborted) return;
            temporaryFailures = 0;

            if (result.state === "legacy") {
                resultStatus.textContent = "Create a new room to use group recommendations.";
                if (document.activeElement === refreshButton) resultHeading.focus();
                refreshButton.hidden = true;
                return;
            }
            if (result.state === "waiting") {
                const message = `${result.submittedCount}/${result.expectedCount} submitted. Results appear when everyone finishes.`;
                if (resultStatus.textContent !== message) resultStatus.textContent = message;
                resultTimer = setTimeout(() => void refreshResults(code, true), resultDelay);
                resultDelay = Math.min(resultDelay * 2, 30000);
                return;
            }
            if (result.state !== "ready" || !Array.isArray(result.movies)) {
                throw new Error("Unexpected group result.");
            }

            for (const movie of result.movies) {
                const card = document.createElement("li");
                const title = document.createElement("span");
                title.className = "group-recommendation_title";
                const genres = document.createElement("span");
                genres.className = "group-recommendation_genres";
                title.textContent = movie.title;
                genres.textContent = movie.genres.join(" · ");
                const button = document.createElement("button");
                button.type = "button";
                button.className = "group-recommendation_movie";
                button.setAttribute("aria-label", movie.title);
                button.append(createMoviePoster(movie.posterPath), title, genres);
                button.addEventListener("click", () => showMovieDetails(
                    { title: movie.title, poster_path: movie.posterPath },
                    result.catalog === "live" ? signal => loadMovieDetails(movie.id, signal) : undefined,
                    result.catalog === "live" ? signal => getMovieTriggers(movie.id, signal) : undefined,
                ));
                card.append(button);
                resultList.append(card);
            }
            const sample = result.catalog === "live" ? "" : "sample ";
            resultStatus.textContent = result.movies.length
                ? `${result.movies.length} matching ${sample}${result.movies.length === 1 ? "movie" : "movies"}.`
                : `No ${sample}movies match the group’s choices.`;
            resultSources.hidden = result.catalog !== "live";
            if (document.activeElement === refreshButton || preferences.contains(document.activeElement)) {
                resultHeading.focus();
            }
            refreshButton.hidden = true;
            preferences.hidden = true;
        } catch (error) {
            if (!request.signal.aborted) {
                if (error.status === 429) {
                    resultStatus.textContent = `Movie data is temporarily rate limited. Checking again automatically in ${error.retryAfter} seconds.`;
                    resultTimer = setTimeout(() => void refreshResults(code, true), Math.min(error.retryAfter * 1000, 2147483647));
                } else if ([502, 503, 504].includes(error.status) && temporaryFailures < 2) {
                    const seconds = ++temporaryFailures * 5;
                    resultStatus.textContent = `Group recommendations are temporarily unavailable. Checking again in ${seconds} seconds.`;
                    resultTimer = setTimeout(() => void refreshResults(code, true), seconds * 1000);
                } else {
                    resultStatus.textContent = "Could not load group recommendations. Check again to retry.";
                }
            }
        } finally {
            if (!request.signal.aborted) refreshButton.removeAttribute("aria-disabled");
        }
    }

    refreshButton.addEventListener("click", () => {
        if (!refreshButton.hasAttribute("aria-disabled")) void refreshResults(activeRoom);
    });

    function showCompleted(completed) {
        for (const group of choiceGroups) group.hidden = completed;
        saveButton.hidden = completed;
        editButton.hidden = !completed;
    }

    editButton.addEventListener("click", () => {
        resetResults();
        showCompleted(false);
        preferenceStatus.textContent = "";
        triggerSearch.focus();
    });

    preferences.addEventListener("submit", async event => {
        event.preventDefault();
        if (!preferencesReady || saveButton.disabled || saveButton.hidden) return;
        const code = activeRoom;
        const data = new FormData(preferences);
        saveButton.disabled = true;
        createButton.disabled = true;
        joinButton.disabled = true;
        preferenceStatus.textContent = "Submitting choices…";
        try {
            const { saveRoomPreferences } = await import("./groupRooms.js");
            await saveRoomPreferences(code, {
                avoidedTriggers: data.getAll("trigger"),
                genres: data.getAll("genre"),
            });
            showCompleted(true);
            preferenceStatus.textContent = "Your choices are submitted.";
            editButton.focus();
            void refreshResults(code);
        } catch {
            preferenceStatus.textContent = "Could not submit your choices. Try again.";
        } finally {
            saveButton.disabled = false;
            createButton.disabled = false;
            joinButton.disabled = false;
        }
    });

    async function showRoom(code, isHost) {
        preferences.hidden = false;
        preferences.reset();
        showCompleted(false);
        preferencesReady = false;
        saveButton.disabled = true;
        triggerSearch.disabled = true;
        triggerOptions.replaceChildren();
        genreOptions.replaceChildren();
        activeRoom = code;
        preferenceStatus.textContent = "Loading your choices…";
        heading.textContent = isHost ? `Room created · ${code}` : `Room joined · ${code}`;
        details.textContent = isHost
            ? "Share the invite link for one-click joining, or share the room code."
            : "You joined using a guest session.";
        inviteLabel.hidden = !isHost;
        inviteField.value = isHost ? makeInviteLink(window.location.href, code) : "";
        status.textContent = "";
        room.hidden = false;
        heading.focus();

        try {
            const { loadRoomPreferences } = await import("./groupRooms.js");
            const saved = await loadRoomPreferences(code);
            const selected = {
                trigger: new Set(saved?.avoidedTriggers),
                genre: new Set(saved?.genres),
            };
            if (saved) {
                showCompleted(true);
                preferenceStatus.textContent = "Your choices are submitted.";
                void refreshResults(code);
            }
            showOptions(await loadOptions(), selected);
            triggerSearch.disabled = false;
            preferencesReady = true;
            saveButton.disabled = false;
            showCompleted(Boolean(saved));
            const hasLegacyWarnings = [...selected.trigger].some(value => !/^\d+$/.test(value));
            if (hasLegacyWarnings) editButton.hidden = true;
            preferenceStatus.textContent = hasLegacyWarnings
                ? "Your original choices are saved. Create a new room to choose updated triggers."
                : saved ? "Your choices are submitted." : "";

        } catch {
            preferenceStatus.textContent = "Could not load your choices. Reopen the invite to try again.";
        }
    }

    createButton.addEventListener("click", async () => {
        if (!groupSizeInput.reportValidity()) return;
        const expectedCount = groupSizeInput.valueAsNumber;
        createButton.disabled = true;
        joinButton.disabled = true;
        resetResults();
        room.hidden = true;
        status.textContent = "Creating room…";
        try {
            const code = generateRoomCode();
            const { createRoom } = await import("./groupRooms.js");
            await createRoom(code, expectedCount);
            await showRoom(code, true);
        } catch {
            status.textContent = "Could not create the room. Check your connection and try again.";
        } finally {
            createButton.disabled = false;
            joinButton.disabled = false;
        }
    });

    let joining = false;

    async function join(code) {
        if (joining || createButton.disabled) return;
        joining = true;
        codeInput.value = code;
        createButton.disabled = true;
        joinButton.disabled = true;
        resetResults();
        room.hidden = true;
        status.textContent = "Joining room…";
        try {
            const { joinRoom } = await import("./groupRooms.js");
            await joinRoom(code);
            await showRoom(code, false);
        } catch (error) {
            status.textContent = error.code === "room-full"
                ? "This room is full."
                : "Could not join this room. Check the invitation and try again.";
        } finally {
            joining = false;
            createButton.disabled = false;
            joinButton.disabled = false;
        }
    }

    joinForm.addEventListener("submit", event => {
        event.preventDefault();
        const code = normalizeRoomCode(codeInput.value);
        if (!code) {
            status.textContent = "Enter the eight-character code from your invitation.";
            codeInput.focus();
            return;
        }
        void join(code);
    });

    const inviteCode = new URLSearchParams(window.location.search).get("room");
    if (inviteCode !== null) {
        section.open = true;
        const code = normalizeRoomCode(inviteCode);
        if (code) {
            void join(code);
        } else {
            status.textContent = "This invitation contains an invalid room code.";
        }
    }
}

if (typeof document !== "undefined") {
    setupOnlineGroups(document.querySelector(".online-groups"));
}
