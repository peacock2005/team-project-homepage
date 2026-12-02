// Search for movies through the local Python server.
export async function searchMovies(query) {
    const response = await fetch(
        `/api/search?query=${encodeURIComponent(query)}`
    );

    if (!response.ok) {
        throw new Error("Failed to fetch movies.");
    }

    const data = await response.json();

    return data.results;
}
export async function getMovieTriggers(tmdbId, signal) {
    const params = new URLSearchParams({ tmdbId });
    const response = await fetch(`/api/movie-triggers?${params}`, { signal });
    if (!response.ok) {
        throw new Error("Could not load movie triggers.");
    }
    return response.json();
}
