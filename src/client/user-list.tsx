import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  IconButton,
  Input,
  Select,
} from "@sharkord/ui";
import { Pencil, Play, Trash2 } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { MAX_NAME_LENGTH, type TSound } from "../contract";
import { playSound } from "./audio";
import {
  useErrorState,
  usePlaybackOptions,
  useUserName
} from "./store";
import { ErrorText, Row, Stack } from "./ui";

type TUserRowProps = {
  sounds: TSound[];
  currentSoundId: string;
  userId: number;
  onSelect: (soundId: string, userId: number) => Promise<void>;
};

const UserRow = memo((props: TUserRowProps) => {
  const { sounds, userId, onSelect } = props;
  const { error, run } = useErrorState();
  const playbackOptions = usePlaybackOptions();
  const [selectedSoundId, setSelectedSoundId] = useState<string>(
    props.currentSoundId ?? "",
  );
  const [searchText, setSearchText] = useState<string>(
    sounds.find((sound) => sound.id === props.currentSoundId)?.name ?? "",
  );
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const isKnownSound = sounds.some((sound) => sound.id === props.currentSoundId);
    const nextSoundId = isKnownSound ? props.currentSoundId : "";
    const nextName =
      sounds.find((sound) => sound.id === nextSoundId)?.name ?? "";

    setSelectedSoundId(nextSoundId);
    setSearchText(nextName);
  }, [props.currentSoundId, sounds]);

  const filteredSounds = sounds.filter((sound) =>
    sound.name.toLowerCase().includes(searchText.toLowerCase()),
  );

  return (
    <Row
      gap={12}
      style={{
        padding: "8px 12px",
        borderRadius: "var(--radius)",
        background: "var(--secondary)",
      }}
    >
      <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
        <span style={{ color: "var(--foreground)", fontSize: 16 }}>
            {useUserName(userId) ?? `#${userId}`}
        </span>
        <div
          style={{
            position: "relative",
            minWidth: 180,
            maxWidth: 220,
            width: "100%",
          }}
        >
          <input
            type="text"
            value={searchText}
            placeholder="Search sound..."
            onFocus={(event) => {
              setIsOpen(true);
              event.target.select();
            }}
            onChange={(event) => {
              setSearchText(event.target.value);
              setIsOpen(true);
            }}
            onBlur={() => window.setTimeout(() => setIsOpen(false), 120)}
            style={{
              width: "100%",
              background: "var(--foreground)",
              color: "var(--background)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "6px 10px",
              fontSize: 13,
              cursor: "text",
              outline: "none",
              boxSizing: "border-box",
            }}
          />
          {isOpen && filteredSounds.length > 0 && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 0,
                right: 0,
                background: "var(--background)",
                border: "1px solid var(--border)",
                borderRadius: 12,
                boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
                maxHeight: 220,
                overflowY: "auto",
                zIndex: 10,
              }}
            >
              {filteredSounds.map((sound) => (
                <button
                  key={sound.id}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setSelectedSoundId(sound.id);
                    setSearchText(sound.name);
                    setIsOpen(false);
                    void onSelect(sound.id, userId);
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    padding: "8px 10px",
                    border: "none",
                    background:
                      sound.id === selectedSoundId
                        ? "var(--secondary)"
                        : "transparent",
                    color: "var(--foreground)",
                    cursor: "pointer",
                  }}
                >
                  {sound.name}
                </button>
              ))}
            </div>
          )}
        </div>
        </Stack>
        <span style={{ flex: 1 }} />
        {selectedSoundId ? (
        <IconButton
            icon={Play}
            size="sm"
            variant="ghost"
            title="Preview (only you hear it)"
            onClick={() => run(() => playSound(selectedSoundId, playbackOptions))}
        />) : 
        <IconButton
            icon={Play}
            size="sm"
            disabled
            variant="ghost"
            title="Preview (only you hear it)"
            onClick={() => console.log("No sound selected")}
        />}
        <ErrorText error={error} />
    </Row>
  );
});

type TUserListProps = {
  users: number[];
  sounds: TSound[];
  currentSoundIds: Record<number, string>;
  onSelect: (soundId: string, userId: number) => Promise<void>;
};

const UserList = memo(({ ...rowProps }: TUserListProps) => (
  <Stack gap={6}>
    {rowProps.users.map((userId) => (
      <UserRow
        key={userId}
        userId={userId}
        sounds={rowProps.sounds}
        onSelect={rowProps.onSelect}
        currentSoundId={rowProps.currentSoundIds[userId] ?? ""}
      />
    ))}
  </Stack>
));

export { UserList };
