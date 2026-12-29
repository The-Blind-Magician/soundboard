import { actions, useSettings } from "@sharkord/plugin-sdk/client";
import {
  Button,
  IconButton,
  Group,
  Input,
  Slider,
  Stepper,
} from "@sharkord/ui";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Upload,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { MAX_NAME_LENGTH, type TSharkord } from "../contract";
import { toMaxBytes, toMaxDurationMs } from "../helpers";
import { MAX_CHANNELS } from "../ogg";
import { getNormalizationGain } from "../loudness";
import { getWaveformColumns } from "../waveform";
import { decodeAudio, encodeOpus, getAudioContext, playBuffer } from "./audio";
import { CategorySelect } from "./categories";
import {
  PLUGIN_ID,
  formatDuration,
  useErrorState,
  usePlaybackOptions,
  useSoundboard,
} from "./store";
import { ErrorText, MutedText, Row, Stack } from "./ui";


/**
 * The part of the clip between `startMs` and `endMs`, one array per channel.
 * Views into the buffer, not copies: never write to them.
 * Mono and stereo are kept as they are; anything wider keeps its first two
 * channels, which are left and right.
 *
 * ponytail: drops the rest of a surround file rather than mixing it in. Mix
 * centre and surrounds into left and right if 5.1 uploads ever show up.
 */
const sliceChannels = (
  buffer: AudioBuffer,
  startMs: number,
  endMs: number,
): Float32Array[] => {
  const from = Math.floor((startMs / 1000) * buffer.sampleRate);
  const to = Math.min(
    buffer.length,
    Math.floor((endMs / 1000) * buffer.sampleRate),
  );

  return Array.from(
    { length: Math.min(buffer.numberOfChannels, MAX_CHANNELS) },
    (_, channel) => buffer.getChannelData(channel).subarray(from, to),
  );
};

const WAVEFORM_HEIGHT = 64;

const formatTimeField = (ms: number) => {
  const seconds = ms / 1000;
  return seconds.toFixed(2);
};

const parseTimeField = (value: string) => {
  const cleaned = value.trim().toLowerCase().replace(/s$/, "");
  if (!cleaned) return undefined;

  if (cleaned.includes(":")) {
    const [minutesText, secondsText, extra] = cleaned.split(":");
    if (extra !== undefined) return undefined;

    const minutes = Number(minutesText);
    const seconds = Number(secondsText);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || minutes < 0 || seconds < 0) {
      return undefined;
    }

    return Math.round((minutes * 60 + seconds) * 1000);
  }

  const seconds = Number(cleaned);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;

  return Math.round(seconds * 1000);
};

type TPreviewPlayback = {
  /** on the audio context's clock, which is what the sound plays to */
  startedAt: number;
  fromMs: number;
};

type TDraft = {
  /** the file input's order, unique within one pick */
  id: number;
  buffer: AudioBuffer;
  durationMs: number;
  range: [number, number];
  name: string;
  categoryId: string | undefined;
};

type TWaveformProps = {
  peaks: number[];
  /** the selected part, as fractions of the whole clip */
  from: number;
  to: number;
  /** current playback position as a fraction of the whole clip */
  playhead?: number;
};

const Waveform = memo(({ peaks, from, to, playhead }: TWaveformProps) => {
  const marker =
    playhead === undefined ? undefined : Math.max(0, Math.min(1, playhead));
  const clipId = useId().replace(/:/g, "_");
  const barCount = peaks.length;
  const playedTo =
    marker === undefined ? from : Math.min(to, Math.max(from, marker));

  if (!barCount) return null;

  return (
    <svg
      viewBox={`0 0 ${barCount} 56`}
      preserveAspectRatio="none"
      style={{ display: "block", width: "100%", height: 56 }}
    >
      <defs>
        <clipPath id={clipId}>
          {peaks.map((peak, bar) => {
            const barHeight = Math.max(4, peak * 56);
            const barY = (56 - barHeight) / 2;

            return (
              <rect
                key={bar}
                x={bar}
                y={barY}
                width={0.75}
                height={barHeight}
              />
            );
          })}
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect x={0} y={0} width={barCount} height={56} fill="var(--muted)" />
        <rect
          x={from * barCount}
          y={0}
          width={(to - from) * barCount}
          height={56}
          fill="var(--primary)"
        />
        <rect
          x={from * barCount}
          y={0}
          width={(playedTo - from) * barCount}
          height={56}
          fill="#3584fc"
        />
      </g>
    </svg>
  );
});

const UploadForm = memo(({ onUploaded }: { onUploaded?: () => void }) => {
  const { categories } = useSoundboard();
  const settings = useSettings<TSharkord>();
  const maxMs = toMaxDurationMs(settings.maxDurationSeconds);
  const maxBytes = toMaxBytes(settings.maxFileSizeKb);
  const { normalizeLoudness } = settings;
  const { error, setError, run } = useErrorState();
  const playbackOptions = usePlaybackOptions();
  // one per picked file not uploaded yet, each trimmed and named on its own
  const [drafts, setDrafts] = useState<TDraft[]>([]);
  const [step, setStep] = useState(0);
  // the last category picked, for every file after it: a batch tends to
  // share one, and it is kept after an upload too
  const [lastCategoryId, setLastCategoryId] = useState<string>();
  const [isUploading, setIsUploading] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewProgressMs, setPreviewProgressMs] = useState<number>();
  const [startText, setStartText] = useState("0");
  const [endText, setEndText] = useState("0");
  const [isEditingStart, setIsEditingStart] = useState(false);
  const [isEditingEnd, setIsEditingEnd] = useState(false);
  // a new key clears the file input after an upload
  const [fileInputKey, setFileInputKey] = useState(0);
  const previewRef = useRef<AudioBufferSourceNode>(undefined);
  const previewAnimationRef = useRef<number>(undefined);
  const previewStartedAtRef = useRef(0);

  // an upload removes its draft, so the step can point one past the end
  const currentIndex = Math.min(step, drafts.length - 1);
  const current = drafts[currentIndex];
  const range: [number, number] = current?.range ?? [0, 0];
  const durationMs = current?.durationMs ?? 0;

  const peaks = useMemo(() => {
    if (!current) return [];

    const columnCount = 160;
    const columns = getWaveformColumns(
      sliceChannels(current.buffer, 0, current.durationMs),
      columnCount,
    );

    return Array.from({ length: columnCount }, (_, column) =>
      Math.max(
        Math.abs(columns.min[column] ?? 0),
        Math.abs(columns.max[column] ?? 0),
      ),
    );
  }, [current]);

  useEffect(() => {
    if (!isEditingStart) setStartText(formatTimeField(range[0]));
  }, [isEditingStart, range]);

  useEffect(() => {
    if (!isEditingEnd) setEndText(formatTimeField(range[1]));
  }, [isEditingEnd, range]);

  const stopPreview = useCallback(() => {
    previewRef.current?.stop();
    previewRef.current = undefined;
    if (previewAnimationRef.current !== undefined) {
      cancelAnimationFrame(previewAnimationRef.current);
      previewAnimationRef.current = undefined;
    }
    setPreviewProgressMs(undefined);
    setIsPreviewing(false);
  }, []);

  const startPreviewProgress = useCallback((previewDurationMs: number) => {
    previewStartedAtRef.current = getAudioContext().currentTime;
    setPreviewProgressMs(0);

    const tick = () => {
      const elapsedMs =
        (getAudioContext().currentTime - previewStartedAtRef.current) * 1000;
      const progressMs = Math.min(previewDurationMs, Math.max(0, elapsedMs));

      setPreviewProgressMs(progressMs);

      if (progressMs < previewDurationMs && previewRef.current) {
        previewAnimationRef.current = requestAnimationFrame(tick);
      }
    };

    previewAnimationRef.current = requestAnimationFrame(tick);
  }, []);

  const previewPlayhead =
    !isPreviewing || previewProgressMs === undefined || !durationMs
      ? undefined
      : (range[0] + previewProgressMs) / durationMs;
  const startInputWidthCh = Math.max(4, startText.length);
  const endInputWidthCh = Math.max(4, endText.length);

  const updateCurrent = (changes: Partial<TDraft>) =>
    setDrafts((list) =>
      list.map((draft) =>
        draft.id === current?.id ? { ...draft, ...changes } : draft,
      ),
    );

  const removeDraft = (id: number) =>
    setDrafts((list) => {
      const next = list.filter((draft) => draft.id !== id);

      if (next.length === 0) setFileInputKey((key) => key + 1);

      return next;
    });

  const goTo = (index: number) => {
    stopPreview();
    setStep(index);
  };

  const onFilesChange = async (files: File[]) => {
    stopPreview();
    setDrafts([]);
    setStep(0);
    setError("");

    // all at once: the browser decodes off the main thread
    const results = await Promise.allSettled(
      files.map(async (file) => decodeAudio(await file.arrayBuffer())),
    );
    const unreadable: string[] = [];
    const decoded: TDraft[] = [];

    results.forEach((result, id) => {
      const file = files[id]!;

      if (result.status === "rejected") return unreadable.push(file.name);

      const buffer = result.value;
      const durationMs = Math.floor(buffer.duration * 1000);

      decoded.push({
        id,
        buffer,
        durationMs,
        range: [0, Math.min(durationMs, maxMs)],
        name: file.name.replace(/\.[^.]+$/, "").slice(0, MAX_NAME_LENGTH),
        categoryId: lastCategoryId,
      });
    });

    setDrafts(decoded);

    if (unreadable.length > 0) {
      setError(
        `Not audio this browser can read, so left out: ${unreadable.join(", ")}`,
      );
    }
  };

  // dragging past the limit drags the other end along, so the selection is
  // never longer than the server accepts
  const onRangeChange = ([start = 0, end = 0]: number[]) => {
    if (!current) return;

    stopPreview();

    if (end - start <= maxMs) return updateCurrent({ range: [start, end] });

    updateCurrent({
      range:
        start !== current.range[0]
          ? [start, start + maxMs]
          : [end - maxMs, end],
    });
  };

  const commitStartText = () => {
    const parsed = parseTimeField(startText);

    if (parsed === undefined) {
      setStartText(formatTimeField(range[0]));
      return;
    }

    const start = Math.max(0, Math.min(parsed, range[1], durationMs));

    onRangeChange([start, range[1]]);
  };

  const commitEndText = () => {
    const parsed = parseTimeField(endText);

    if (parsed === undefined) {
      setEndText(formatTimeField(range[1]));
      return;
    }

    const end = Math.max(range[0], Math.min(parsed, durationMs));

    onRangeChange([range[0], end]);
  };

  // the same for the preview and the upload, so what you hear is what is kept
  const getGain = (channels: Float32Array[]) =>
    normalizeLoudness ? getNormalizationGain(channels) : 1;

  const togglePreview = async () => {
    if (!current) return;

    if (previewRef.current) return stopPreview();

    const { buffer, range } = current;
    // at the loudness it will be stored at, so the preview is honest
    const gain = getGain(sliceChannels(buffer, range[0], range[1]));
    const source = await playBuffer(buffer, {
      ...playbackOptions,
      volume: playbackOptions.volume * gain,
      startMs: range[0],
      endMs: range[1],
    });

    source.onended = () => {
      if (previewRef.current === source) stopPreview();
    };

    previewRef.current = source;
    startPreviewProgress(range[1] - range[0]);
    setIsPreviewing(true);
  };

  /** Encodes and uploads one draft, or throws why the server refused it. */
  const uploadDraft = async ({ buffer, range, name, categoryId }: TDraft) => {
    const channels = sliceChannels(buffer, range[0], range[1]);
    const file = await encodeOpus(channels, getGain(channels));

    // checked here so a too large clip never leaves the browser
    if (file.size > maxBytes) {
      throw new Error(
        `"${name}" is ${Math.ceil(file.size / 1024)}KB, over the ${Math.floor(maxBytes / 1024)}KB limit. Trim it shorter.`,
      );
    }

    const res = await actions.fetchPluginRoute(
      PLUGIN_ID,
      `/sounds?${new URLSearchParams({ name, categoryId: categoryId ?? "" })}`,
      {
        method: "POST",
        headers: { "content-type": "audio/ogg" },
        body: file,
      },
    );

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));

      throw new Error(body.error ?? `"${name}" failed to upload.`);
    }
  };

  // in order, stopping at the first failure with its step shown, so it can
  // be fixed and the rest uploaded after it
  const upload = (toUpload: TDraft[]) =>
    run(async () => {
      stopPreview();
      setIsUploading(true);

      // all of them go from the front, so the one uploading is always shown
      if (toUpload.length > 1) setStep(0);

      try {
        for (const draft of toUpload) {
          await uploadDraft(draft);

          removeDraft(draft.id);
        }

        if (toUpload.length === drafts.length) onUploaded?.();
      } finally {
        setIsUploading(false);
      }
    });

  const canUpload = (draft: TDraft) => !isUploading && !!draft.name.trim();

  return (
    <Stack>
      <Input
        key={fileInputKey}
        type="file"
        accept="audio/*"
        multiple
        disabled={!maxMs || isUploading}
        onChange={(event) =>
          onFilesChange([...(event.target.files ?? [])])
        }
      />

      {drafts.length > 1 && (
        <Row>
          {/* scrolls sideways once a big batch outgrows the width */}
          <div style={{ flex: 1, minWidth: 0, overflowX: "auto" }}>
            <Stepper
              current={currentIndex}
              // the stepper only opens earlier steps; Next goes forward
              onStepClick={isUploading ? undefined : goTo}
              steps={drafts.map((draft) => ({
                label: (
                  <span
                    title={draft.name}
                    style={{
                      display: "block",
                      maxWidth: 96,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {draft.name || "Untitled"}
                  </span>
                ),
              }))}
            />
          </div>
          <IconButton
            icon={ChevronLeft}
            size="sm"
            variant="ghost"
            title="Previous file"
            disabled={isUploading || currentIndex === 0}
            onClick={() => goTo(currentIndex - 1)}
          />
          <IconButton
            icon={ChevronRight}
            size="sm"
            variant="ghost"
            title="Next file"
            disabled={isUploading || currentIndex === drafts.length - 1}
            onClick={() => goTo(currentIndex + 1)}
          />
        </Row>
      )}

      {current && (
        <>
          <Group
            label={`Trim · ${formatDuration(current.range[1] - current.range[0])} of at most ${formatDuration(maxMs)}`}
          >
            <Waveform
              peaks={peaks}
              from={range[0] / durationMs}
              to={range[1] / durationMs}
              playhead={previewPlayhead}
            />
            <Slider
              // a fresh slider per file, not one sliding between them
              key={current.id}
              min={0}
              max={current.durationMs}
              step={10}
              minStepsBetweenThumbs={10}
              value={current.range}
              onValueChange={onRangeChange}
            />
            <Row
              gap={6}
              style={{
                alignItems: "center",
                flexWrap: "nowrap",
                alignSelf: "flex-start",
                width: "fit-content",
              }}
            >
              <Input
                value={startText}
                inputMode="decimal"
                aria-label="Trim start time in seconds"
                style={{
                  width: `${startInputWidthCh}ch`,
                  height: 24,
                  padding: "0 6px",
                  boxSizing: "content-box",
                  minWidth: 0,
                  flex: "0 0 auto",
                  textAlign: "center",
                  fontVariantNumeric: "tabular-nums",
                }}
                onFocus={() => setIsEditingStart(true)}
                onChange={(event) => setStartText(event.target.value)}
                onBlur={() => {
                  commitStartText();
                  setIsEditingStart(false);
                }}
                onEnter={() => commitStartText()}
              />
              <MutedText>to</MutedText>
              <Input
                value={endText}
                inputMode="decimal"
                aria-label="Trim end time in seconds"
                style={{
                  width: `${endInputWidthCh}ch`,
                  height: 24,
                  padding: "0 6px",
                  boxSizing: "content-box",
                  minWidth: 0,
                  flex: "0 0 auto",
                  textAlign: "center",
                  fontVariantNumeric: "tabular-nums",
                }}
                onFocus={() => setIsEditingEnd(true)}
                onChange={(event) => setEndText(event.target.value)}
                onBlur={() => {
                  commitEndText();
                  setIsEditingEnd(false);
                }}
                onEnter={() => commitEndText()}
              />
            </Row>
          </Group>

          <Row style={{ alignItems: "end" }}>
            <Group label="Name" className="flex-1">
              <Input
                value={current.name}
                maxLength={MAX_NAME_LENGTH}
                onChange={(event) => updateCurrent({ name: event.target.value })}
              />
            </Group>
            {categories.length > 0 && (
              <Group label="Category">
                <CategorySelect
                  categories={categories}
                  value={current.categoryId}
                  onChange={(categoryId) => {
                    setLastCategoryId(categoryId);
                    updateCurrent({ categoryId });
                  }}
                />
              </Group>
            )}
          </Row>

          <Row style={{ flexWrap: "wrap" }}>
            <Button variant="secondary" onClick={togglePreview}>
              {isPreviewing ? <Pause /> : <Play />}
              Preview
            </Button>
            {drafts.length > 1 && (
              <Button
                variant="ghost"
                disabled={isUploading}
                onClick={() => {
                  stopPreview();
                  removeDraft(current.id);
                }}
              >
                <X />
                Skip
              </Button>
            )}
            <div style={{ flex: 1 }} />
            <Button
              variant={drafts.length > 1 ? "secondary" : "default"}
              onClick={() => upload([current])}
              disabled={!canUpload(current)}
            >
              <Upload />
              {drafts.length > 1 ? "Upload this one" : "Upload"}
            </Button>
            {drafts.length > 1 && (
              <Button
                onClick={() => upload(drafts)}
                disabled={!drafts.every(canUpload)}
              >
                <Upload />
                Upload all {drafts.length}
              </Button>
            )}
          </Row>

          {isUploading && <MutedText>Uploading...</MutedText>}
        </>
      )}

      <ErrorText error={error} />
    </Stack>
  );
});

export { UploadForm };
