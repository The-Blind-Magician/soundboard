import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { loadWalkUpSongs, setWalkUpSongForUser } from "./walk-up";

const tempDirs: string[] = [];

const makeTempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "walk-up-tests-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loads persisted walk-up songs for each user", async () => {
  const dir = makeTempDir();
  const file = path.join(dir, "walk-up-songs.json");
  writeFileSync(file, JSON.stringify({ "1": "sound-a", "42": "sound-b" }));

  await expect(loadWalkUpSongs(file)).resolves.toEqual({
    1: "sound-a",
    42: "sound-b",
  });
});

test("stores the assigned walk-up song for a user", async () => {
  const dir = makeTempDir();
  const file = path.join(dir, "walk-up-songs.json");

  await setWalkUpSongForUser(file, 7, "sound-z");

  await expect(loadWalkUpSongs(file)).resolves.toEqual({ 7: "sound-z" });
});
