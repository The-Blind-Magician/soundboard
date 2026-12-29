import { memo, useEffect, useState } from "react";
import { callAction, useSoundboard, useUserIds } from "./store";
import { MutedText, Stack } from "./ui";
import { UserList } from "./user-list";

const WalkUpTab = memo(() => {
  const { sounds } = useSoundboard();
  const users = useUserIds();
  const [currentSoundIds, setCurrentSoundIds] = useState<Record<number, string>>(
    {},
  );

  useEffect(() => {
    callAction("getWalkUpSongs")
      .then(setCurrentSoundIds)
      .catch(() => setCurrentSoundIds({}));
  }, []);

  return (
    <Stack style={{ padding: 16 }}>
      <MutedText>{sounds.length} sound(s) uploaded on this server.</MutedText>
      <UserList
        users={users}
        sounds={sounds}
        currentSoundIds={currentSoundIds}
        onSelect={async (soundId, userId) => {
          await callAction("assignSoundToUser", { soundId, userId });
          setCurrentSoundIds((previous) => ({ ...previous, [userId]: soundId }));
        }}
      />
    </Stack>
  );
});

export { WalkUpTab };
