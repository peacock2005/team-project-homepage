// Search for movies through the local Python server.
export async function searchMovies(query, { genres = [], avoidedTriggers = [], page = 1 } = {}) {
    const params = new URLSearchParams({ query, page });
    for (const genre of genres) params.append("genre", genre);
    for (const trigger of avoidedTriggers) params.append("trigger", trigger);
    const response = await fetch(`/api/search?${params}`);
    if (!response.ok) throw new Error("Failed to fetch movies.");
    return response.json();
}

export async function loadMovieDetails(id, signal) {
    const params = new URLSearchParams({ id });
    const response = await fetch(`/api/movie-details?${params}`, { signal });
    if (!response.ok) throw new Error("Could not retrieve movie details.");
    return response.json();
}

export async function getMovieTriggers(tmdbId, signal) {
    const params = new URLSearchParams({ tmdbId });
    const response = await fetch(`/api/movie-triggers?${params}`, { signal });
    if (!response.ok) throw new Error("Could not load movie triggers.");
    return response.json();
}
