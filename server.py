import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer as HTTPServer
from threading import BoundedSemaphore, Lock
from email.utils import parsedate_to_datetime
from math import ceil
from pathlib import Path
from time import monotonic, time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen

from group_results import GroupResultError, get_group_result, save_group_choices, validate_movie_choices

PROJECT_DIR = Path(__file__).resolve().parent
ENV_FILE = PROJECT_DIR / ".env.local"
DDD_REQUEST_SLOTS = BoundedSemaphore(4)
DDD_LIMIT_LOCK = Lock()
ddd_retry_at = 0.0


def retry_seconds(headers):
    value = (headers or {}).get("Retry-After", "").strip()
    if value.isascii() and value.isdecimal() and len(value) <= 9:
        return max(1, int(value))
    try:
        return max(1, ceil(parsedate_to_datetime(value).timestamp() - time()))
    except (TypeError, ValueError, OverflowError, OSError):
        return 60


def load_api_key(key_name="TMDB_API_KEY"):
    configured = os.environ.get(key_name, "").strip()
    if configured:
        return configured

    # Read the API key without exposing the configuration file.
    if not ENV_FILE.is_file():
        return ""

    for line in ENV_FILE.read_text(encoding="utf-8-sig").splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() == key_name:
            return value.strip().strip('"').strip("'")

    return ""


def get_ddd_json(path, api_key):
    global ddd_retry_at
    request = Request(
        f"https://www.doesthedogdie.com/api/v3/{path}",
        headers={"X-API-KEY": api_key, "Accept": "application/json"},
    )
    with DDD_REQUEST_SLOTS:
        with DDD_LIMIT_LOCK:
            remaining = ceil(ddd_retry_at - monotonic())
        if remaining > 0:
            raise HTTPError(request.full_url, 429, "Rate limited", {"Retry-After": str(remaining)}, None)
        try:
            with urlopen(request, timeout=10) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code == 429:
                with DDD_LIMIT_LOCK:
                    ddd_retry_at = max(ddd_retry_at, monotonic() + retry_seconds(error.headers))
            raise


def summarize_movie_details(data):
    """Keep only the TMDB fields the movie details dialog shows."""
    def names(rows, limit=None):
        found = [row["name"] for row in rows or [] if isinstance(row, dict) and isinstance(row.get("name"), str)]
        return found[:limit] if limit else found

    credits = data.get("credits") or {}
    directors = [
        person for person in credits.get("crew") or []
        if isinstance(person, dict) and person.get("job") == "Director"
    ]
    certification = ""
    for country in (data.get("release_dates") or {}).get("results") or []:
        if isinstance(country, dict) and country.get("iso_3166_1") == "US":
            for release in country.get("release_dates") or []:
                if isinstance(release, dict) and release.get("certification"):
                    certification = release["certification"]
                    break
    runtime = data.get("runtime")
    return {
        "title": data.get("title"),
        "original_title": data.get("original_title"),
        "tagline": data.get("tagline"),
        "release_date": data.get("release_date"),
        "overview": data.get("overview"),
        "poster_path": data.get("poster_path"),
        "runtime": runtime if type(runtime) is int and runtime > 0 else None,
        "genres": names(data.get("genres")),
        "countries": names(data.get("production_countries"), 2),
        "directors": names(directors, 2),
        "cast": names(credits.get("cast"), 3),
        "certification": certification,
    }


def lookup_movie_triggers(tmdb_id, api_key):
    result = {
        "tmdbId": tmdb_id,
        "status": "unknown",
        "triggers": [],
        "source": {
            "label": "Powered by DoesTheDogDie.com",
            "url": "https://www.doesthedogdie.com",
        },
    }
    items = get_ddd_json(f"items?{urlencode({'tmdb': tmdb_id})}", api_key)
    if not isinstance(items, list):
        raise ValueError("Unexpected DDD item search response")
    matches = {
        item["id"] for item in items
        if isinstance(item, dict)
        and item.get("tmdbId") == tmdb_id
        and item.get("itemTypeName") == "Movie"
        and type(item.get("id")) is int
        and item["id"] > 0
    }
    if len(matches) != 1:
        return result

    item_id = next(iter(matches))
    try:
        item = get_ddd_json(f"items/{item_id}", api_key)
    except HTTPError as error:
        if error.code == 404:
            return result
        raise

    if not isinstance(item, dict):
        raise ValueError("Unexpected DDD item detail response")
    if (
        item.get("id") != item_id
        or item.get("tmdbId") != tmdb_id
        or item.get("itemTypeName") != "Movie"
    ):
        return result

    stats = item.get("topicItemStats")
    if not isinstance(stats, list):
        return result

    # A positive report takes priority over negative or unrated duplicates.
    by_topic = {}
    for topic in stats:
        if not isinstance(topic, dict):
            continue
        topic_id, name = topic.get("topicId"), topic.get("topicName")
        yes, no = topic.get("yesSum"), topic.get("noSum")
        if type(topic_id) is not int or topic_id <= 0 or not isinstance(name, str) or not name.strip():
            continue
        if type(yes) is not int or type(no) is not int or min(yes, no) < 0:
            continue

        report = by_topic.setdefault(
            topic_id, {"topicId": topic_id, "name": name, "status": "unknown", "yes": 0, "no": 0}
        )
        report["yes"] += yes
        report["no"] += no
        if yes > 0:
            report["status"] = "reported"
        elif no > 0 and report["status"] == "unknown":
            report["status"] = "not_reported"

    result["triggers"] = list(by_topic.values())
    if any(topic["status"] != "unknown" for topic in result["triggers"]):
        result["status"] = "available"
    return result


@lru_cache(maxsize=1)
def load_group_options():
    tmdb_key = load_api_key()
    ddd_key = load_api_key("DDD_API")
    if not tmdb_key or not ddd_key:
        raise GroupResultError(503, "Group options are not configured.")

    request = Request(
        "https://api.themoviedb.org/3/genre/movie/list?language=en-US",
        headers={"Accept": "application/json", "Authorization": f"Bearer {tmdb_key}"},
    )
    with urlopen(request, timeout=10) as response:
        genres = json.load(response)
    if not isinstance(genres, dict) or not isinstance(genres.get("genres"), list):
        raise ValueError("Unexpected TMDB genre list")

      print("Group options: TMDB genres loaded", flush=True)

    print("Group options: loading DDD topics", flush=True)
    topics = get_ddd_json("topics", ddd_key)

    print("Group options: loading DDD categories", flush=True)
    categories = get_ddd_json("topiccategories", ddd_key)

    print("Group options: DDD data loaded", flush=True)
    if not isinstance(topics, list) or not isinstance(categories, list):
        raise ValueError("Unexpected DDD topic list")

    def public_options(rows, fields):
        return [
            {field: row[field] for field in fields if field in row}
            for row in rows
            if isinstance(row, dict)
            and type(row.get("id")) is int
            and isinstance(row.get("name"), str)
        ]

    return {
        "genres": public_options(genres["genres"], ("id", "name")),
        "triggers": public_options(topics, ("id", "name", "topicCategoryId")),
        "categories": public_options(categories, ("id", "name")),
    }


@lru_cache(maxsize=256)
def reported_absent_warnings(tmdb_id, ddd_key, cache_window):
    trigger_data = lookup_movie_triggers(tmdb_id, ddd_key)
    return frozenset(
        str(topic["topicId"]) for topic in trigger_data["triggers"]
        if topic["status"] == "not_reported"
    )


def movie_passes_warnings(tmdb_id, avoided, ddd_key):
    return avoided <= reported_absent_warnings(tmdb_id, ddd_key, int(monotonic() // 300))


def discover_group_movies(choices):
    options = load_group_options()
    genre_names = {str(row["id"]): row["name"] for row in options["genres"]}
    genre_ids = {name.casefold(): identifier for identifier, name in genre_names.items()}
    selected_genres = {genre_ids.get(value.casefold(), value) for choice in choices.values() for value in choice["genres"]}
    avoided = {value for choice in choices.values() for value in choice["avoidedTriggers"]}
    # Legacy demo warning keys have no verified one-to-one mapping to DDD topics.
    if any(not value.isdecimal() for value in avoided):
        return []

    token = load_api_key()
    ddd_key = load_api_key("DDD_API")
    params = {"language": "en-US", "include_adult": "false", "sort_by": "popularity.desc"}
    if selected_genres:
        params["with_genres"] = "|".join(sorted(selected_genres))
    request = Request(
        f"https://api.themoviedb.org/3/discover/movie?{urlencode(params)}",
        headers={"Accept": "application/json", "Authorization": f"Bearer {token}"},
    )
    with urlopen(request, timeout=10) as response:
        movies = json.load(response)["results"]

    def check(movie):
        if avoided and not movie_passes_warnings(movie["id"], avoided, ddd_key):
            return None
        return {
            "id": movie["id"],
            "title": movie["title"],
            "posterPath": movie.get("poster_path"),
            "genres": [genre_names[str(genre)] for genre in movie["genre_ids"] if str(genre) in genre_names],
        }

    if not avoided:
        return [check(movie) for movie in movies[:5]]

    with ThreadPoolExecutor(max_workers=4) as workers:
        matches = [movie for movie in workers.map(check, movies[:8]) if movie is not None]
        if len(matches) < 5:
            matches.extend(movie for movie in workers.map(check, movies[8:12]) if movie is not None)
    return matches[:5]


class FramecheckHandler(BaseHTTPRequestHandler):
    def send_json(self, status, data, *, no_store=False):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if no_store:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)

        if parsed.path == "/api/search":
            self.search_movies(parsed.query)
            return

        if parsed.path == "/api/movie-details":
            self.movie_details(parsed.query)
            return

        if parsed.path == "/api/group-options":
            self.group_options()
            return
        if parsed.path == "/api/movie-triggers":
            self.movie_triggers(parsed.query)
            return

        # Serve only the files needed by the application.
        if parsed.path == "/":
            file_path = PROJECT_DIR / "index.html"
        elif parsed.path.startswith("/src/"):
            relative_path = parsed.path.lstrip("/")
            file_path = (PROJECT_DIR / relative_path).resolve()

            if not file_path.is_relative_to(PROJECT_DIR / "src"):
                self.send_error(403)
                return

            if any(part.startswith(".") for part in file_path.relative_to(PROJECT_DIR).parts):
                self.send_error(403)
                return
        else:
            self.send_error(404)
            return

        if not file_path.is_file():
            self.send_error(404)
            return

        content_types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".svg": "image/svg+xml",
        }

        content_type = content_types.get(file_path.suffix.lower())
        if not content_type:
            self.send_error(403)
            return

        body = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def group_options(self):
        try:
            result = load_group_options()
        except GroupResultError as error:
            self.send_json(error.status, {"error": str(error)}, no_store=True)
            return
        except (URLError, TimeoutError, ValueError) as error:
            self.log_error(
                "Group options failed: %s, HTTP status: %s",
                type(error).__name__,
                getattr(error, "code", "N/A")
            )
            self.send_json(502, {"error": "Could not retrieve group options."}, no_store=True)
            return
        self.send_json(200, result)

    def movie_details(self, query_string):
        movie_id = parse_qs(query_string).get("id", [""])[0]
        if not re.fullmatch(r"[1-9][0-9]{0,9}", movie_id):
            self.send_json(400, {"error": "Invalid movie ID."})
            return
        key = load_api_key()
        if not key:
            self.send_json(503, {"error": "Movie details are not configured."})
            return
        request = Request(
            f"https://api.themoviedb.org/3/movie/{movie_id}?language=en-US&append_to_response=credits,release_dates",
            headers={"Accept": "application/json", "Authorization": f"Bearer {key}"},
        )
        try:
            with urlopen(request, timeout=10) as response:
                data = json.load(response)
            self.send_json(200, summarize_movie_details(data))
        except HTTPError as error:
            self.send_json(404 if error.code == 404 else 502, {"error": "Could not retrieve movie details."})
        except (URLError, TimeoutError, ValueError, AttributeError):
            self.send_json(502, {"error": "Could not retrieve movie details."})
    def movie_triggers(self, query_string):
        tmdb_id = parse_qs(query_string).get("tmdbId", [""])[0].strip()
        if not tmdb_id.isascii() or not tmdb_id.isdecimal() or len(tmdb_id) > 10 or int(tmdb_id) == 0:
            self.send_json(400, {"error": "A positive TMDB movie ID is required."})
            return

        api_key = load_api_key("DDD_API")
        if not api_key:
            self.send_json(503, {"error": "Movie trigger lookup is not configured."})
            return

        try:
            result = lookup_movie_triggers(int(tmdb_id), api_key)
        except HTTPError as error:
            if error.code == 429:
                self.send_json(429, {"error": "Movie trigger lookup is temporarily rate limited."})
            else:
                self.send_json(502, {"error": "Could not retrieve movie trigger data."})
            return
        except (URLError, TimeoutError, ValueError):
            self.send_json(502, {"error": "Could not retrieve movie trigger data."})
            return

        self.send_json(200, result)

    def search_movies(self, query_string):
        params = parse_qs(query_string)
        query = params.get("query", [""])[0].strip()
        genres = set(params.get("genre", []))
        avoided = set(params.get("trigger", []))

        page = params.get("page", ["1"])[0]
        if not re.fullmatch(r"[0-9]{1,3}", page) or not 1 <= int(page) <= 500:
            self.send_json(400, {"error": "Invalid search page."})
            return

        if any(not value.isascii() or not value.isdecimal() or len(value) > 10 for value in genres | avoided):
            self.send_json(400, {"error": "Invalid movie filters."})
            return
        ddd_key = load_api_key("DDD_API") if avoided else ""
        if avoided and not ddd_key:
            self.send_json(503, {"error": "Movie trigger lookup is not configured."})
            return
        api_key = load_api_key()
        if not api_key:
            self.send_json(500, {"error": "TMDB API key is not configured."})
            return

        # Without a search query, show popular movies (used on the home page).
        if query:
            params = urlencode({"query": query, "language": "en-US", "page": int(page)})
            url = f"https://api.themoviedb.org/3/search/movie?{params}"
        else:
            params = urlencode({"language": "en-US", "page": int(page)})
            url = f"https://api.themoviedb.org/3/movie/popular?{params}"
        request = Request(
            url,
            headers={
                "Accept": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
        )

        provider = "TMDB"
        try:
            with urlopen(request, timeout=10) as response:
                data = json.load(response)
            movies = data["results"]
            if genres:
                movies = [movie for movie in movies if genres.intersection(map(str, movie.get("genre_ids", [])))]
            if avoided:
                provider = "DoesTheDogDie"
                with ThreadPoolExecutor(max_workers=4) as workers:
                    candidates = movies[:12]
                    matches = workers.map(lambda movie: movie_passes_warnings(movie["id"], avoided, ddd_key), candidates)
                    movies = [movie for movie, matches_warnings in zip(candidates, matches) if matches_warnings]
            self.send_json(200, {**data, "results": movies})
        except HTTPError as error:
            self.send_json(502, {"error": f"{provider} request failed: HTTP {error.code}."})
        except (URLError, TimeoutError, ValueError, KeyError, TypeError):
            self.send_json(502, {"error": f"Could not retrieve movie data from {provider}."})

    def read_movie_choices(self):
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or len(length) > 5 or not 0 < int(length) <= 8192:
            raise GroupResultError(400, "Invalid choices.")
        try:
            return json.loads(self.rfile.read(int(length)))
        except (ValueError, UnicodeError):
            raise GroupResultError(400, "Invalid choices.") from None

    def solo_recommendations(self):
        try:
            choices = self.read_movie_choices()
            validate_movie_choices(choices, load_group_options)
            movies = discover_group_movies({"solo": choices})
        except GroupResultError as error:
            self.send_json(error.status, {"error": str(error)}, no_store=True)
            return
        except (URLError, TimeoutError, ValueError, KeyError, TypeError):
            self.send_json(502, {"error": "Could not retrieve movie data."}, no_store=True)
            return
        self.send_json(200, {"movies": movies}, no_store=True)

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/solo-recommendations":
            self.solo_recommendations()
            return
        if parsed.path not in {"/api/group-results", "/api/group-preferences"}:
            self.send_json(404, {"error": "Not found."})
            return
        self.group_results(parsed.query, save=parsed.path == "/api/group-preferences")

    def group_results(self, query_string, *, save=False):
        code = parse_qs(query_string).get("code", [""])[0].strip().upper()
        if not re.fullmatch(r"[A-HJ-NP-Z2-9]{8}", code):
            self.send_json(400, {"error": "A valid room code is required."}, no_store=True)
            return

        auth_header = self.headers.get("Authorization", "").split()
        if len(auth_header) != 2 or auth_header[0].lower() != "bearer":
            self.send_json(401, {"error": "A valid guest session is required."}, no_store=True)
            return

        try:
            if save:
                result = save_group_choices(code, auth_header[1], self.read_movie_choices(), load_group_options)
            else:
                result = get_group_result(code, auth_header[1], discover_group_movies)
        except GroupResultError as error:
            self.send_json(error.status, {"error": str(error)}, no_store=True)
            return
        except HTTPError as error:
            self.log_error("Group movie provider HTTP %d (%s)", error.code, urlparse(error.url).hostname)
            if error.code == 429:
                self.send_json(429, {"error": "Movie data is temporarily rate limited.",
                                     "retryAfter": retry_seconds(error.headers)}, no_store=True)
                return
            self.send_json(502, {"error": "Could not retrieve movie data."}, no_store=True)
            return
        except (URLError, TimeoutError, ValueError, KeyError, TypeError) as error:
            self.log_error("Group movie data error: %s", type(error).__name__)
            self.send_json(502, {"error": "Could not retrieve movie data."}, no_store=True)
            return
        self.send_json(200, result, no_store=True)

if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    server = HTTPServer((host, port), FramecheckHandler)
    print(f"Framecheck is running at http://{host}:{port}")
    print("Press Ctrl+C to stop the server.")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()
