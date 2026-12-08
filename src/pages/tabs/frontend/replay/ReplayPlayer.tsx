import React, { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Icon, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { Replayer } from '@grafana/rrweb-replay';
import '@grafana/rrweb-replay/dist/style.css';
import type { ReplayPlayerProps } from './types';
import { typographyFontSize } from '../../../../utils/themeTypography';

const FRAME_MAX_HEIGHT = 480;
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

  const scale = Math.min(
    (container.clientWidth || 800) / dim.width,
    (container.clientHeight || FRAME_MAX_HEIGHT) / dim.height,
    1
  );
  replayer.wrapper.style.transform = `scale(${scale}) translate(-50%, -50%)`;
}

export default function ReplayPlayer({ events, mode, seekToMs }: ReplayPlayerProps) {
  const styles = useStyles2(getStyles);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const replayerRef = useRef<Replayer | null>(null);
  const isSnapshot = mode === 'snapshot';
  const hasEnoughEvents = events.length >= 2;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalTime, setTotalTime] = useState(0);

  useEffect(() => {
    const target = frameRef.current;
    if (!target || !hasEnoughEvents) {
      return;
    }

    const replayer = new Replayer(events as ConstructorParameters<typeof Replayer>[0], {
      root: target,
      speed: 1,
      skipInactive: !isSnapshot,
      showWarning: false,
    });
    replayerRef.current = replayer;

    const meta = replayer.getMetaData();
    setTotalTime(meta.totalTime);

    let alive = true;
    replayer.on('resize', (dimension) => {
      if (!alive) {
        return;
      }
      scaleWrapper(replayer, target, dimension as { width: number; height: number });
    });
    replayer.on('finish', () => {
      // Replayer may fire finish after destroy(); ignore post-teardown callbacks.
      if (!alive) {
        return;
      }
      setPlaying(false);
      setCurrentTime(replayer.getMetaData().totalTime);
    });

    const initialOffset =
      !isSnapshot && seekToMs !== undefined && events.length > 0
        ? Math.min(Math.max(seekToMs, events[0].timestamp), events[events.length - 1].timestamp) - events[0].timestamp
        : 0;
    replayer.pause(initialOffset);
    setCurrentTime(initialOffset);
    setPlaying(false);
    setSpeed(1);

    return () => {
      alive = false;
      replayerRef.current = null;
      try {
        replayer.pause();
        replayer.destroy();
      } catch {
        // Teardown can race with the drawer removing the replay DOM.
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
    setSpeed(nextSpeed);
    replayerRef.current?.setConfig({ speed: nextSpeed });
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
              onChange={(event) => handleSeek(Number(event.currentTarget.value))}
            />
            <div className={styles.speeds} aria-label="Playback speed">
              {SPEED_OPTIONS.map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant={speed === option ? 'primary' : 'secondary'}
                  aria-label={`${option}x speed`}
                  onClick={() => handleSpeed(option)}
                >
                  {option}x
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
    min-width: 0;
  `,
  header: css`
    display: flex;
    align-items: center;
    flex-wrap: wrap;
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
    min-width: 0;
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
    height: min(60vh, ${FRAME_MAX_HEIGHT}px);
    min-height: 240px;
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
      max-width: 100%;
      border: none;
    }
  `,
  controls: css`
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: ${theme.spacing(1)};
    padding: ${theme.spacing(1)};
    border-top: 1px solid ${theme.colors.border.weak};
    background: ${theme.colors.background.secondary};
  `,
  time: css`
    flex: 0 0 auto;
    font-variant-numeric: tabular-nums;
    font-size: ${typographyFontSize(theme, 'sm')};
    color: ${theme.colors.text.secondary};
    white-space: nowrap;
  `,
  scrubber: css`
    flex: 1 1 140px;
    min-width: 100px;
    cursor: pointer;
  `,
  speeds: css`
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    gap: 4px;
  `,
});
