import { getGuestSession, sdk } from "./groupAuth.js";

export async function createRoom(code, expectedCount) {
    const [{ app, user }, { doc, getFirestore, serverTimestamp, writeBatch }] = await Promise.all([
        getGuestSession(),
        import(sdk + "firebase-firestore.js"),
    ]);
    const database = getFirestore(app);
    const room = doc(database, "rooms", code);
    const batch = writeBatch(database);
    batch.set(room, { hostUid: user.uid, expectedCount, createdAt: serverTimestamp() });
    batch.set(doc(room, "meta", "capacity"), { limit: expectedCount, count: 1 });
    batch.set(doc(room, "members", user.uid), { joinedAt: serverTimestamp() });
    await batch.commit();
}

export async function joinRoom(code) {
    const [{ app, user }, { doc, getFirestore, runTransaction, serverTimestamp }] = await Promise.all([
        getGuestSession(),
        import(sdk + "firebase-firestore.js"),
    ]);
    const database = getFirestore(app);
    const member = doc(database, "rooms", code, "members", user.uid);
    const capacity = doc(database, "rooms", code, "meta", "capacity");
    await runTransaction(database, async transaction => {
        if ((await transaction.get(member)).exists()) return;

        const capacitySnapshot = await transaction.get(capacity);
        if (capacitySnapshot.exists()) {
            const { limit, count } = capacitySnapshot.data();
            if (count >= limit) {
                throw Object.assign(new Error("The room is full."), { code: "room-full" });
            }
            transaction.update(capacity, { count: count + 1 });
        }
        transaction.set(member, { joinedAt: serverTimestamp() });
    });
}

export async function saveRoomPreferences(code, preferences) {
    const { user } = await getGuestSession();
    const response = await fetch(`/api/group-preferences?${new URLSearchParams({ code })}`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${await user.getIdToken()}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(preferences),
    });
    if (!response.ok) throw new Error("Could not save group choices.");
}

export async function loadRoomPreferences(code) {
    const [{ app, user }, { doc, getDocFromServer, getFirestore }] = await Promise.all([
        getGuestSession(),
        import(sdk + "firebase-firestore.js"),
    ]);
    const preferences = doc(getFirestore(app), "rooms", code, "preferences", user.uid);
    return (await getDocFromServer(preferences)).data();
}

export async function loadRoomResult(code, signal) {
    const { user } = await getGuestSession();
    const params = new URLSearchParams({ code });
    const response = await fetch(`/api/group-results?${params}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
        signal,
    });
    if (response.status === 409) return { state: "legacy" };
    if (response.status === 429) {
        const data = await response.json().catch(() => ({}));
        const retryAfter = Number.isSafeInteger(data?.retryAfter) && data.retryAfter > 0 ? data.retryAfter : 60;
        throw Object.assign(new Error("Movie data is rate limited."), { status: 429, retryAfter });
    }
    if (!response.ok) throw Object.assign(new Error("Group results unavailable."), { status: response.status });
    return response.json();
}
