export function createMoviePoster(path, { size = "w185", alt = "", eager = false } = {}) {
    const frame = document.createElement("span");
    frame.className = "movie-poster";
    const showFallback = () => {
        const fallback = document.createElement("span");
        fallback.className = "movie-card_no-poster";
        fallback.textContent = "No poster available";
        frame.replaceChildren(fallback);
    };

    if (typeof path !== "string" || !/^\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(path)) {
        showFallback();
        return frame;
    }

    const image = document.createElement("img");
    image.className = "movie-card_poster";
    image.alt = alt;
    image.loading = eager ? "eager" : "lazy";
    image.addEventListener("error", showFallback, { once: true });
    frame.append(image);
    image.src = `https://image.tmdb.org/t/p/${size}${path}`;
    return frame;
}
