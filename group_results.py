import json
import os
from contextlib import nullcontext
from threading import Lock
from functools import lru_cache
from pathlib import Path

from group_candidates import group_candidates


CATALOG = Path(__file__).resolve().parent / "src" / "data" / "recommendationMovies.json"


# Keep simultaneous checks for one room from repeating the external movie lookup.
RESULT_LOCKS = tuple(Lock() for _ in range(64))


class GroupResultError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@lru_cache(maxsize=1)
def firebase_services():
    from firebase_admin import firestore, initialize_app

    project_id = os.environ.get("FIREBASE_PROJECT_ID", "").strip()
    if not project_id:
        raise GroupResultError(503, "Group results are not configured.")
    app = initialize_app(options={"projectId": project_id, "httpTimeout": 10})
    return app, firestore.client(app)


FIREBASE_INIT_LOCK = Lock()


def read_or_finalize_group_result(transaction, database, code, uid, discover=None):
    room = database.collection("rooms").document(code)
    settings = room.get(transaction=transaction, timeout=10).to_dict() or {}
    members = room.collection("members")
    if settings.get("hostUid") != uid and not members.document(uid).get(transaction=transaction, timeout=10).exists:
        raise GroupResultError(403, "You must be a room participant.")

    expected = settings.get("expectedCount")
    capacity = room.collection("meta").document("capacity").get(transaction=transaction, timeout=10)
    if type(expected) is not int or not 2 <= expected <= 30 or not capacity.exists:
        raise GroupResultError(409, "Group results require a room with a participant count.")

    result_ref = room.collection("meta").document("result")
    published = result_ref.get(transaction=transaction, timeout=10)
    if published.exists:
        return published.to_dict()

    roster = {member.id for member in members.limit(expected + 1).stream(transaction=transaction, timeout=10)}
    preferences = room.collection("preferences")
    submitted = {
        choice.id: choice.to_dict()
        for choice in database.get_all(
            [preferences.document(member_id) for member_id in roster],
            transaction=transaction,
            timeout=10,
        )
        if choice.exists
    } if roster else {}

    live = discover is not None and any(choice.get("catalog") == "live" for choice in submitted.values())
    if live:
        result = group_candidates(expected, roster, submitted, [])
        if result["state"] == "ready":
            result.update(movies=discover(submitted), catalog="live")
    else:
        with CATALOG.open(encoding="utf-8") as handle:
            movies = json.load(handle)
        result = group_candidates(expected, roster, submitted, movies)
    if result["state"] == "ready":
        transaction.create(result_ref, result)
    return result


def validate_movie_choices(choices, options_provider):
    if not isinstance(choices, dict) or choices.keys() != {"genres", "avoidedTriggers"}:
        raise GroupResultError(400, "Invalid choices.")
    for values in choices.values():
        if (not isinstance(values, list)
                or any(not isinstance(value, str) or not value.isascii() or not value.isdecimal() for value in values)
                or len(set(values)) != len(values)):
            raise GroupResultError(400, "Invalid choices.")
    options = options_provider()
    for field, option_key in (("genres", "genres"), ("avoidedTriggers", "triggers")):
        values = choices[field]
        allowed = {str(item["id"]) for item in options[option_key]}
        if not allowed.issuperset(values):
            raise GroupResultError(400, "Invalid choices.")


def write_group_choices(transaction, database, code, uid, choices, options_provider):
    room = database.collection("rooms").document(code)
    if not room.collection("members").document(uid).get(transaction=transaction, timeout=10).exists:
        raise GroupResultError(403, "You must be a room participant.")
    if room.collection("meta").document("result").get(transaction=transaction, timeout=10).exists:
        raise GroupResultError(409, "Group results have already been finalized.")
    validate_movie_choices(choices, options_provider)
    transaction.set(room.collection("preferences").document(uid), {**choices, "catalog": "live"})
    return {"saved": True}


def save_group_choices(code, token, choices, options_provider):
    return run_group_transaction(code, token, write_group_choices, choices, options_provider)


def get_group_result(code, token, discover=None):
    return run_group_transaction(code, token, read_or_finalize_group_result, discover)


def run_group_transaction(code, token, operation, *args):
    try:
        from firebase_admin import auth, exceptions
        from google.api_core.exceptions import AlreadyExists, GoogleAPICallError, RetryError
        from google.auth.exceptions import DefaultCredentialsError
        from google.cloud.firestore import transactional
    except ImportError:
        raise GroupResultError(503, "Group results are not configured.") from None

    try:
        with FIREBASE_INIT_LOCK:
            app, database = firebase_services()
        uid = auth.verify_id_token(token, app=app)["uid"]
        finalize = transactional(operation)
        lock = RESULT_LOCKS[hash(code) % len(RESULT_LOCKS)] if operation is read_or_finalize_group_result else nullcontext()
        with lock:
            try:
                return finalize(database.transaction(), database, code, uid, *args)
            except AlreadyExists:
                return finalize(database.transaction(), database, code, uid, *args)
    except auth.CertificateFetchError:
        raise GroupResultError(503, "Group results are temporarily unavailable.") from None
    except (auth.InvalidIdTokenError, auth.ExpiredIdTokenError):
        raise GroupResultError(401, "A valid guest session is required.") from None
    except (DefaultCredentialsError, exceptions.FirebaseError, GoogleAPICallError, RetryError):
        raise GroupResultError(503, "Group results are temporarily unavailable.") from None
