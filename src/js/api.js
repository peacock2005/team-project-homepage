// Search for movies through the local Python server.
export async function searchMovies(query, { genres = [], avoidedTriggers = [], page = 1 } = {}) {
    const params = new URLSearchParams({ query, page });
    for (const genre of genres) params.append("genre", genre);
    for (const trigger of avoidedTriggers) params.append("trigger", trigger);
    const response = await fetch(`/api/search?${params}`);
    if (!response.ok) throw new Error("Failed to fetch movies.");
    return response.json();
}
