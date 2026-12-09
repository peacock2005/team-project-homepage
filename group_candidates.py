# The demo catalog describes these categories more broadly than the group form.
# An avoidance choice excludes the broader sample category when detail is unknown.
SAMPLE_TRIGGER_GROUPS = {
    "explicit-scenes": {"explicit-scenes", "sexual-content"},
    "graphic-violence": {"graphic-violence", "violence"},
}


def group_candidates(expected_count, member_ids, preferences, movies):
    """Build a public result from server-side member and preference records."""
    if type(expected_count) is not int or not 2 <= expected_count <= 30:
        raise ValueError("Expected a participant count between 2 and 30")

    members = set(member_ids)
    submitted = []
    for uid in members:
        choice = preferences.get(uid)
        if isinstance(choice, dict) and all(
            isinstance(choice.get(field), list)
            and all(isinstance(value, str) for value in choice[field])
            for field in ("avoidedTriggers", "genres")
        ):
            submitted.append(choice)

    result = {
        "expectedCount": expected_count,
        "submittedCount": len(submitted),
        "state": "waiting",
    }
    if len(members) != expected_count or len(submitted) != expected_count:
        return result

    avoided = {
        tag
        for choice in submitted
        for trigger in choice["avoidedTriggers"]
        for tag in SAMPLE_TRIGGER_GROUPS.get(trigger, (trigger,))
    }
    preferred = {genre.casefold() for choice in submitted for genre in choice["genres"]}
    candidates = []
    for movie in movies:
        tags = movie.get("triggers")
        if avoided and (not isinstance(tags, list) or avoided.intersection(tags)):
            continue
        if preferred and not any(genre.casefold() in preferred for genre in movie["genres"]):
            continue
        candidates.append({field: movie[field] for field in ("id", "title", "genres")})
        if len(candidates) == 5:
            break

    return {**result, "state": "ready", "movies": candidates}
