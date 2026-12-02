import json
import os
import re
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen

from group_results import GroupResultError, get_group_result

PROJECT_DIR = Path(__file__).resolve().parent
ENV_FILE = PROJECT_DIR / ".env.local"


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
    request = Request(
        f"https://www.doesthedogdie.com/api/v3/{path}",
        headers={"X-API-KEY": api_key, "Accept": "application/json"},
    )
    with urlopen(request, timeout=10) as response:
        return json.load(response)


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

        report = by_topic.setdefault(topic_id, {"topicId": topic_id, "name": name, "status": "unknown"})
        if yes > 0:
            report["status"] = "reported"
        elif no > 0 and report["status"] == "unknown":
            report["status"] = "not_reported"

    result["triggers"] = list(by_topic.values())
    if any(topic["status"] != "unknown" for topic in result["triggers"]):
        result["status"] = "available"
    return result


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
        query = parse_qs(query_string).get("query", [""])[0].strip()

        if not query:
            self.send_json(400, {"error": "A search query is required."})
            return

        api_key = load_api_key()
        if not api_key:
            self.send_json(500, {"error": "TMDB API key is not configured."})
            return

        params = urlencode({
            "query": query,
            "language": "en-US",
        })
        url = f"https://api.themoviedb.org/3/search/movie?{params}"
        request = Request(
            url,
            headers={
                "Accept": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
        )

        try:
            with urlopen(request, timeout=10) as response:
                data = json.load(response)
            self.send_json(200, data)
        except HTTPError as error:
            self.send_json(502, {"error": f"TMDB request failed: HTTP {error.code}."})
        except (URLError, TimeoutError, ValueError):
            self.send_json(502, {"error": "Could not retrieve movie data from TMDB."})

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/group-results":
            self.send_json(404, {"error": "Not found."})
            return
        self.group_results(parsed.query)

    def group_results(self, query_string):
        code = parse_qs(query_string).get("code", [""])[0].strip().upper()
        if not re.fullmatch(r"[A-HJ-NP-Z2-9]{8}", code):
            self.send_json(400, {"error": "A valid room code is required."}, no_store=True)
            return

        auth_header = self.headers.get("Authorization", "").split()
        if len(auth_header) != 2 or auth_header[0].lower() != "bearer":
            self.send_json(401, {"error": "A valid guest session is required."}, no_store=True)
            return

        try:
            result = get_group_result(code, auth_header[1])
        except GroupResultError as error:
            self.send_json(error.status, {"error": str(error)}, no_store=True)
            return
        self.send_json(200, result, no_store=True)


if __name__ == "__main__":
    server = HTTPServer(("127.0.0.1", 8000), FramecheckHandler)
    print("Framecheck is running at http://127.0.0.1:8000")
    print("Press Ctrl+C to stop the server.")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()
