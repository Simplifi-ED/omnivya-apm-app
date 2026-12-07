/**
 * rrweb replay player (#58/#67) — HEAVY MODULE, never import statically.
 *
 * Loaded only through the guarded dynamic import in LazyReplayPlayer.tsx so
 * @grafana/rrweb-replay (and its CSS) land in a separate content-hashed chunk
 * instead of the initial module.js bundle.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Icon, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { Replayer } from '@grafana/rrweb-replay';
import '@grafana/rrweb-replay/dist/style.css';
import type { ReplayPlayerProps } from './types';
import { typographyFontSize } from '../../../../utils/themeTypography';

const FRAME_HEIGHT = 480;
const SPEED_OPTIONS = [1, 2, 4, 8] as const;

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

function scaleWrapper(replayer: Replayer, container: HTMLElement, dim: { width: number; height: number }) {
  if (!dim.width || !dim.height) {
    return;
  }
  const availWidth = container.clientWidth || 800;
  const scale = Math.min(availWidth / dim.width, FRAME_HEIGHT / dim.height, 1);
  replayer.wrapper.style.transform = `scale(${scale}) translate(-50%, -50%)`;
}

export default function ReplayPlayer({ events, mode, seekToMs }: ReplayPlayerProps) {
  const styles = useStyles2(getStyles);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const replayerRef = useRef<Replayer | null>(null);
  const isSnapshot = mode === 'snapshot';
  const hasEnoughEvents = events.length >= 2; // rrweb needs Meta + FullSnapshot at minimum

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalTime, setTotalTime] = useState(0);

  useEffect(() => {
    const target = frameRef.current;
    if (!target || !hasEnoughEvents) {
      return;
    }

    const replayer = new Replayer(events as any, {
      root: target,
      speed: 1,
      skipInactive: !isSnapshot,
      showWarning: false,
    });
    replayerRef.current = replayer;

    const meta = replayer.getMetaData();
    setTotalTime(meta.totalTime);

    replayer.on('resize', (dimension) => {
      scaleWrapper(replayer, target, dimension as { width: number; height: number });
    });
    replayer.on('finish', () => {
      setPlaying(false);
      setCurrentTime(replayer.getMetaData().totalTime);
    });

    // Seek (paused) to the requested absolute timestamp, or frame 0 for snapshots.
    const initialOffset =
      !isSnapshot && seekToMs !== undefined && events.length > 0 ? Math.max(0, seekToMs - events[0].timestamp) : 0;
    replayer.pause(initialOffset);
    setCurrentTime(initialOffset);
    setPlaying(false);
    setSpeed(1);

    return () => {
      replayerRef.current = null;
      try {
        replayer.pause();
        replayer.destroy();
      } catch {
        // Teardown after the drawer unmounted the DOM node — ignore.
      }
    };
  }, [events, isSnapshot, seekToMs, hasEnoughEvents]);

  useEffect(() => {
    if (!playing) {
      return;
    }
    let rafId = 0;
    const tick = () => {
      const replayer = replayerRef.current;
      if (replayer) {
        setCurrentTime(replayer.getCurrentTime());
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing]);

  const togglePlay = () => {
    const replayer = replayerRef.current;
    if (!replayer) {
      return;
    }
    if (playing) {
      replayer.pause();
      setPlaying(false);
      setCurrentTime(replayer.getCurrentTime());
    } else {
      const offset = currentTime >= totalTime ? 0 : currentTime;
      replayer.play(offset);
      setPlaying(true);
    }
  };

  const handleSeek = (nextOffset: number) => {
    const replayer = replayerRef.current;
    if (!replayer) {
      return;
    }
    setCurrentTime(nextOffset);
    if (playing) {
      replayer.play(nextOffset);
    } else {
      replayer.pause(nextOffset);
    }
  };

  const handleSpeed = (nextSpeed: number) => {
    const replayer = replayerRef.current;
    setSpeed(nextSpeed);
    replayer?.setConfig({ speed: nextSpeed });
  };

  if (!hasEnoughEvents) {
    return (
      <Alert severity="info" title="Replay incomplete">
        Not enough replay data was captured for this session to render a frame.
      </Alert>
    );
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.header}>
        {isSnapshot ? (
          <Badge text="Masked snapshot" color="blue" icon="camera" />
        ) : (
          <Badge text="Session replay" color="blue" icon="play" />
        )}
        <span className={styles.privacyNotice}>
          <Icon name="shield" size="sm" /> Recorded with all text and inputs masked at capture time.
        </span>
      </div>
      <div className={styles.player} data-testid="replay-player-container">
        <div ref={frameRef} className={styles.frame} />
        {!isSnapshot && (
          <div className={styles.controls} data-testid="replay-controls">
            <Button
              size="sm"
              variant="secondary"
              icon={playing ? 'pause' : 'play'}
              aria-label={playing ? 'Pause replay' : 'Play replay'}
              onClick={togglePlay}
            />
            <span className={styles.time}>
              {formatDurationMs(currentTime)} / {formatDurationMs(totalTime)}
            </span>
            <input
              type="range"
              aria-label="Replay timeline"
              className={styles.scrubber}
              min={0}
              max={Math.max(1, totalTime)}
              value={Math.min(currentTime, Math.max(1, totalTime))}
              onChange={(e) => handleSeek(Number(e.currentTarget.value))}
            />
            <div className={styles.speeds}>
              {SPEED_OPTIONS.map((opt) => (
                <Button
                  key={opt}
                  size="sm"
                  variant={speed === opt ? 'primary' : 'secondary'}
                  onClick={() => handleSpeed(opt)}
                >
                  {opt}x
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  wrapper: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  header: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  privacyNotice: css`
    color: ${theme.colors.text.secondary};
    font-size: ${typographyFontSize(theme, 'sm')};
    display: inline-flex;
    align-items: center;
    gap: 4px;
  `,
  player: css`
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    overflow: hidden;
    background: ${theme.colors.background.canvas};
    display: flex;
    flex-direction: column;
  `,
  frame: css`
    position: relative;
    width: 100%;
    height: ${FRAME_HEIGHT}px;
    overflow: hidden;
    .replayer-wrapper {
      position: relative;
      float: left;
      clear: both;
      transform-origin: top left;
      left: 50%;
      top: 50%;
    }
    .replayer-wrapper > iframe {
      border: none;
    }
  `,
  controls: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    padding: ${theme.spacing(1)};
    border-top: 1px solid ${theme.colors.border.weak};
    background: ${theme.colors.background.secondary};
  `,
  time: css`
    font-variant-numeric: tabular-nums;
    font-size: ${typographyFontSize(theme, 'sm')};
    color: ${theme.colors.text.secondary};
    white-space: nowrap;
  `,
  scrubber: css`
    flex: 1;
    cursor: pointer;
  `,
  speeds: css`
    display: flex;
    gap: 4px;
  `,
});
