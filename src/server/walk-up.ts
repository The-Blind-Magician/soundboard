import path from "path";

const getWalkUpSongsPath = (dataPath: string) =>
  path.join(dataPath, "walk-up-songs.json");

const loadWalkUpSongs = async (
  filePath: string,
): Promise<Record<number, string>> => {
  try {
    const data = await Bun.file(filePath).json();

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(data)
        .map(([userId, soundId]) => [Number(userId), soundId])
        .filter(
          ([userId, soundId]) =>
            Number.isFinite(userId) && typeof soundId === "string" && soundId,
        ) as [number, string][],
    );
  } catch {
    return {};
  }
};

const saveWalkUpSongs = async (
  filePath: string,
  walkUpSongs: Record<number, string>,
) => {
  const normalized = Object.fromEntries(
    Object.entries(walkUpSongs)
      .filter(([userId, soundId]) => Number.isFinite(Number(userId)) && soundId)
      .sort(([left], [right]) => Number(left) - Number(right)),
  );

  await Bun.write(filePath, JSON.stringify(normalized, null, 2));
};

const setWalkUpSongForUser = async (
  filePath: string,
  userId: number,
  soundId?: string,
) => {
  const walkUpSongs = await loadWalkUpSongs(filePath);

  if (soundId && soundId.trim()) {
    walkUpSongs[userId] = soundId.trim();
  } else {
    delete walkUpSongs[userId];
  }

  await saveWalkUpSongs(filePath, walkUpSongs);

  return walkUpSongs;
};

export { getWalkUpSongsPath, loadWalkUpSongs, saveWalkUpSongs, setWalkUpSongForUser };
