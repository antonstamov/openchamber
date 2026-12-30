import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '@/components/icon/Icon';
import { ActivityItem } from './composer/ui/SessionActivity';
import { useSessionActivity } from './composer/ui/activityDisclosure';
import { Button, ButtonFeedback } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatSessionActivityDuration } from '@/components/session/sessionActivityDurationFormat';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useRevealWhileOpen } from '@/hooks/useRevealWhileOpen';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { opencodeClient } from '@/lib/opencode/client';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import {
  sessionsInTree,
  backgroundShellsOfSessions,
  useBackgroundShellsStore,
  type TrackedShell,
} from '@/sync/background-shells';
import { isForegroundShellStopping, useForegroundShellStopping, useForegroundShellStoppingIds } from './message/parts/foregroundShellStop';
import { renderTerminalOutput } from './message/parts/toolOutput';
import { ShellCallLabel } from './message/parts/toolRow/ShellCallLabel';
import { ToolScrollableSection } from './message/parts/toolRow/ToolScrollableSection';
import { useShellOutput } from './message/parts/useShellOutput';
import { backgroundImagesOfSessions, useBackgroundImagesStore } from '@/sync/background-images';
import type { RunningMediaJob } from '@/lib/opencode/background-image';
import { useDirectorySync } from '@/sync/sync-context';
import { requestMessageFocus } from '@/lib/router/messageFocus';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { State } from '@/sync/types';
import { findShellToolOrigin, type ShellOrigin } from './backgroundShellOrigin';

interface BackgroundShellsStripProps {
  sessionId: string | null;
  directory?: string;
}

const useHasSyncRuntime = (): boolean => {
  // SAFETY: `sync-context` publishes its runtime context on globalThis under this key once imported.
  const syncGlobal = globalThis as unknown;
  // SAFETY: The published value is exactly `React.Context<unknown>`; reading it directly (instead of
  // `useSyncRuntime`, which throws) keeps this strip mountable in tests that render it without a `SyncProvider`.
  const Ctx = (syncGlobal as Record<string, React.Context<unknown>>).__openchamber_sync_runtime_context__;
  const value = React.useContext(Ctx);
  return value !== null;
};

const COMMAND_TOOLTIP_DELAY_MS = 500;

const useTreeIds = (sessionId: string, workingSessionIds: ReadonlySet<string>): ReadonlySet<string> => {
  const treeKey = useGlobalSessionsStore(React.useCallback((state) => (
    workingSessionIds.size === 0
      ? ''
      : sessionsInTree(workingSessionIds, sessionId, (id) => state.entityById.get(id)?.parentID ?? undefined).join('\n')
  ), [sessionId, workingSessionIds]));
  return React.useMemo(() => new Set(treeKey ? treeKey.split('\n') : []), [treeKey]);
};

const useSessionTreeShells = (sessionId: string): TrackedShell[] => {
  const treeIds = useTreeIds(sessionId, useBackgroundShellsStore((state) => state.sessionIds));
  return useBackgroundShellsStore(useShallow(React.useCallback((state) => (
    treeIds.size === 0 ? [] : backgroundShellsOfSessions(state.byId, treeIds)
  ), [treeIds])));
};

const useSessionTreeImages = (sessionId: string): RunningMediaJob[] => {
  const treeIds = useTreeIds(sessionId, useBackgroundImagesStore((state) => state.sessionIds));
  return useBackgroundImagesStore(useShallow(React.useCallback((state) => (
    treeIds.size === 0 ? [] : backgroundImagesOfSessions(state.byId, treeIds)
  ), [treeIds])));
};

/**
 * Where each background command came from: its message. A `shell.started`
 * event carries no transcript position, so the strip joins the shell index
 * (`shellID`, `sessionID` in `@/sync/background-shells`) with the transcript:
 * the `shell` tool part whose metadata names the same `shellID`. The jump then
 * reuses the message-link request (`requestMessageFocus`), which scrolls and
 * highlights like any link.
 */
const useShellOrigins = (
  shells: readonly TrackedShell[],
  directory: string | undefined,
): ReadonlyMap<string, ShellOrigin> => {
  const lookupKey = React.useMemo(
    () => shells.map((shell) => `${shell.sessionID}|${shell.id}`).sort().join('\n'),
    [shells],
  );
  // The subscription converges only on a stable snapshot: a Map built inline
  // is a new identity on every snapshot read, which React answers with another
  // render until it throws "Maximum update depth exceeded". The origins as a
  // string compare by value instead, and the Map is derived from it.
  const originsKey = useDirectorySync(
    React.useCallback(
      (state: State): string => {
        if (!lookupKey) return '';
        return lookupKey.split('\n').map((entry) => {
          const separator = entry.indexOf('|');
          if (separator === -1) return '';
          const sessionID = entry.slice(0, separator);
          const shellID = entry.slice(separator + 1);
          if (!sessionID || !shellID) return '';
          return findShellToolOrigin(state, sessionID, shellID).messageID ?? '';
        }).join('\n');
      },
      [lookupKey],
    ),
    directory,
  );
  return React.useMemo(() => {
    const origins = new Map<string, ShellOrigin>();
    if (!originsKey) return origins;
    const shellIDs = lookupKey ? lookupKey.split('\n').map((entry) => entry.slice(entry.indexOf('|') + 1)) : [];
    originsKey.split('\n').forEach((messageID, index) => {
      const shellID = shellIDs[index];
      if (!shellID || origins.has(shellID)) return;
      origins.set(shellID, messageID ? { messageID } : {});
    });
    return origins;
  }, [lookupKey, originsKey]);
};

/** Its own leaf, so the once-a-second tick re-renders this text alone. */
const ShellElapsed: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const { t } = useI18n();
  const now = useDurationTickerNow(true);
  const label = formatSessionActivityDuration(now - startedAt, t);
  return (
    <span className="shrink-0 typography-meta tabular-nums text-muted-foreground" title={t('chat.backgroundShells.elapsed', { duration: label })}>
      {label}
    </span>
  );
};

const STOP_BUTTON_CLASS = 'typography-meta shrink-0';

const useStopShells = (rootSessionId: string, rootDirectory: string | undefined) => {
  const { t } = useI18n();
  const [stoppingIds, setStoppingIds] = React.useState<ReadonlySet<string>>(() => new Set());

  const stop = React.useCallback((shells: readonly TrackedShell[]) => {
    const pending = shells.filter((shell) => !stoppingIds.has(shell.id) && !isForegroundShellStopping(shell.id));
    if (pending.length === 0) return;
    setStoppingIds((current) => new Set([...current, ...pending.map((shell) => shell.id)]));
    const bySession = new Map<string, [TrackedShell, ...TrackedShell[]]>();
    for (const shell of pending) {
      const group = bySession.get(shell.sessionID);
      if (group) group.push(shell);
      else bySession.set(shell.sessionID, [shell]);
    }
    for (const [sessionID, [first, ...rest]] of bySession) {
      const sessionDirectory = sessionID === rootSessionId
        ? rootDirectory
        : useGlobalSessionsStore.getState().entityById.get(sessionID)?.directory ?? first.directory;
      const toStop = (shell: TrackedShell) => ({ shellID: shell.id, shellDirectory: shell.directory, command: shell.command });
      opencodeClient.stopBackgroundShells({
        sessionID,
        sessionDirectory,
        shells: [toStop(first), ...rest.map(toStop)],
      }).catch(() => {
        setStoppingIds((current) => {
          const next = new Set(current);
          for (const shell of [first, ...rest]) next.delete(shell.id);
          return next;
        });
        toast.error(t('chat.toolPart.background.stopFailed'));
      });
    }
  }, [rootDirectory, rootSessionId, stoppingIds, t]);

  return { stoppingIds, stop };
};

export type ShellRowProps = {
  shell: TrackedShell;
  fromSubagent: boolean;
  expanded?: boolean;
  onToggle?: (shellID: string) => void;
  stopping: boolean;
  onStop: (shell: TrackedShell) => void;
  messageID?: string;
  onGoTo: (shell: TrackedShell, messageID: string) => void;
};

export const ShellRow: React.FC<ShellRowProps> = ({ shell, fromSubagent, expanded = false, onToggle, stopping, onStop, messageID, onGoTo }) => {
  const { t } = useI18n();
  const stoppingFromRow = useForegroundShellStopping(shell.id);
  const outputId = React.useId();
  const liveOutput = useShellOutput(shell.id, shell.directory, expanded);
  const output = React.useMemo(() => renderTerminalOutput(liveOutput).trimEnd(), [liveOutput]);
  const title = shell.title?.trim() || undefined;
  const wrapsTitle = title !== undefined && expanded;
  const hasOutput = output.length > 0;
  const rowRef = useRevealWhileOpen<HTMLDivElement>(expanded, hasOutput);

  return (
    <div ref={rowRef}>
      <div className={cn('flex items-center gap-2 ps-3 pe-1.5', wrapsTitle ? 'min-h-8 pointer-coarse:min-h-10' : 'oc-composer-row')}>
        <Tooltip delayDuration={COMMAND_TOOLTIP_DELAY_MS}>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onToggle?.(shell.id)}
              onMouseDown={(event) => event.preventDefault()}
              aria-expanded={expanded}
              aria-controls={expanded ? outputId : undefined}
              className={cn(
                'typography-meta min-w-0 flex-1 shrink justify-start gap-2 px-0 font-normal normal-case has-[>svg]:px-0',
                wrapsTitle && 'h-auto min-h-8 whitespace-normal',
              )}
            >
              <Icon name="terminal-box" className="size-3.5 shrink-0" aria-hidden="true" />
              {title ? (
                <ShellCallLabel
                  title={title}
                  command={shell.command}
                  open={expanded}
                  className="flex-1 typography-meta"
                  titleClassName="text-foreground"
                  commandClassName="font-mono typography-code text-muted-foreground"
                />
              ) : (
                <span dir="ltr" className="min-w-0 flex-1 truncate oc-ui-start-align font-mono typography-code text-foreground">
                  {shell.command}
                </span>
              )}
              {fromSubagent ? (
                <span className="shrink-0 typography-meta text-muted-foreground">{t('chat.backgroundShells.subagent')}</span>
              ) : null}
              <Icon name={expanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-4 shrink-0" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6} className="max-w-[min(36rem,90vw)] [text-wrap:wrap]">
            {title ? (
              <div dir="auto" className="mb-1 oc-ui-start-align whitespace-pre-wrap break-words typography-ui-label">
                {title}
              </div>
            ) : null}
            <ScrollableOverlay as="pre" outerClassName="max-h-[50vh]" className="whitespace-pre-wrap break-words font-mono typography-code" disableHorizontal>
              {shell.command}
            </ScrollableOverlay>
          </TooltipContent>
        </Tooltip>
        <ShellElapsed startedAt={shell.startedAt} />
        {messageID ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => onGoTo(shell, messageID)}
                  onMouseDown={(event) => event.preventDefault()}
                  aria-label={t('chat.backgroundShells.goToMessageAria', { command: shell.command })}
                  className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <Icon name="arrow-up" className="size-3.5" aria-hidden="true" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>{t('contextTooltips.chat.shellGoToMessage')}</TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex shrink-0">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={stopping || stoppingFromRow}
                aria-busy={stopping || stoppingFromRow}
                onClick={() => onStop(shell)}
                onMouseDown={(event) => event.preventDefault()}
                aria-label={t('chat.backgroundShells.stopAria', { command: shell.command })}
                className={STOP_BUTTON_CLASS}
              >
                <ButtonFeedback state={stopping || stoppingFromRow ? 'pending' : null}>{t('chat.backgroundShells.stop')}</ButtonFeedback>
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>{t('contextTooltips.chat.shellStop')}</TooltipContent>
        </Tooltip>
      </div>
      {expanded ? (
        <div id={outputId} className="space-y-1.5 ps-8 pe-3 pb-2">
          <ScrollableOverlay
            as="pre"
            dir="ltr"
            outerClassName="max-h-[min(6rem,12dvh)]"
            className="m-0 whitespace-pre-wrap break-words font-mono typography-code text-muted-foreground"
            disableHorizontal
          >
            {shell.command}
          </ScrollableOverlay>
          {hasOutput ? (
            <ToolScrollableSection maxHeightClass="max-h-[min(12rem,22dvh)]" followKey={output} disableHorizontal>
              <pre dir="ltr" className="m-0 whitespace-pre-wrap break-words font-mono typography-code text-foreground">{output}</pre>
            </ToolScrollableSection>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

const imageName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

const MediaRow: React.FC<{ job: RunningMediaJob; fromSubagent: boolean; directory?: string }> = ({ job, fromSubagent, directory }) => {
  const { t } = useI18n();
  const video = job.kind === 'video';
  const [stopping, setStopping] = React.useState(false);
  const stop = async () => {
    const owner = useGlobalSessionsStore.getState().entityById.get(job.sessionID);
    setStopping(true);
    try {
      await opencodeClient.cancelBackgroundJob(job.id, owner?.directory ?? directory);
    } catch {
      toast.error(t('chat.video.stopFailed'));
    } finally {
      setStopping(false);
    }
  };

  return (
    <div className={cn('flex oc-composer-row items-center gap-2 ps-3 pe-3', video && '@max-[17rem]/jobs:h-auto! @max-[17rem]/jobs:flex-wrap @max-[17rem]/jobs:gap-1 @max-[17rem]/jobs:py-1')}>
      <Icon name={video ? 'file-video' : 'image'} className={cn('size-3.5 shrink-0 text-muted-foreground', video && '@max-[17rem]/jobs:hidden')} />
      <span className={cn('truncate typography-meta text-foreground', video ? 'min-w-0 @max-[17rem]/jobs:w-full' : 'shrink-0')}>{t(video ? 'chat.video.generating' : 'chat.backgroundImages.generating')}</span>
      <Tooltip delayDuration={COMMAND_TOOLTIP_DELAY_MS}>
        <TooltipTrigger asChild>
          <span dir="auto" className={cn('min-w-0 flex-1 truncate font-mono typography-code text-muted-foreground', video && '@max-[17rem]/jobs:basis-full')}>
            {imageName(job.path)}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6} className="max-w-[min(36rem,90vw)] break-words">
          <div className="font-mono typography-code">{job.path}</div>
          {job.model && <div className="typography-meta text-muted-foreground">{job.model}</div>}
        </TooltipContent>
      </Tooltip>
      {fromSubagent ? (
        <span className="shrink-0 typography-meta text-muted-foreground">{t('chat.backgroundShells.subagent')}</span>
      ) : null}
      <ShellElapsed startedAt={job.startedAt} />
      {video && (
        <Button type="button" variant="destructive" size="sm" className={STOP_BUTTON_CLASS} disabled={stopping} aria-busy={stopping}
          aria-label={t('chat.backgroundShells.stopAria', { command: imageName(job.path) })} onClick={() => void stop()}>
          <ButtonFeedback state={stopping ? 'pending' : null}>{t('chat.backgroundShells.stop')}</ButtonFeedback>
        </Button>
      )}
    </div>
  );
};

/**
 * Commands the agent left running in the background (dev servers, watchers,
 * test pages) and images it is generating, as a top row of the composer next
 * to the "looks done" hint. One item is its own row; several collapse into a
 * count that expands in place, so the composer grows by one row unless the
 * user asks for the list.
 */
const StripView: React.FC<{
  sessionId: string;
  directory?: string;
  shells: readonly TrackedShell[];
  images: readonly RunningMediaJob[];
  origins: ReadonlyMap<string, ShellOrigin>;
  expanded: boolean;
  onToggleExpanded: () => void;
  listId: string;
  stoppingIds: ReadonlySet<string>;
  onStop: (shells: readonly TrackedShell[]) => void;
  onStopOne: (shell: TrackedShell) => void;
  onGoTo: (shell: TrackedShell, messageID: string) => void;
}> = ({ sessionId, directory, shells, images, origins, expanded, onToggleExpanded, listId, stoppingIds, onStop, onStopOne, onGoTo }) => {
  const { t } = useI18n();
  // Stops started from a command's chat row count too, so Stop all is off
  // while it would stop nothing and comes back when such a stop fails.
  const foregroundStoppingIds = useForegroundShellStoppingIds();
  const activity = useSessionActivity();
  const [expandedShellIds, setExpandedShellIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggleShell = React.useCallback((shellID: string) => {
    setExpandedShellIds((current) => {
      const next = new Set(current);
      if (next.has(shellID)) next.delete(shellID);
      else next.add(shellID);
      return next;
    });
  }, []);

  const stoppingAll = shells.length > 0 && shells.every((shell) => stoppingIds.has(shell.id) || foregroundStoppingIds.has(shell.id));
  const count = shells.length + images.length;
  const listHeight = shells.some((shell) => expandedShellIds.has(shell.id))
    ? 'max-h-[min(24rem,45dvh)]'
    : 'max-h-[min(12rem,25dvh)]';
  const ariaLabel = images.length === 0 ? t('chat.backgroundShells.aria') : t('chat.backgroundWork.aria');
  const rows = [
    ...shells.map((shell) => {
      const origin = origins.get(shell.id);
      return (
        <ShellRow
          key={shell.id}
          shell={shell}
          fromSubagent={shell.sessionID !== sessionId}
          expanded={expandedShellIds.has(shell.id)}
          onToggle={toggleShell}
          stopping={stoppingIds.has(shell.id)}
          onStop={onStopOne}
          messageID={origin?.messageID}
          onGoTo={onGoTo}
        />
      );
    }),
    ...images.map((job) => <MediaRow key={job.id} job={job} directory={directory} fromSubagent={job.sessionID !== sessionId} />),
  ];

  const stopAll = shells.length > 0 && count > 1 ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Button type="button" variant="destructive" size="sm" disabled={stoppingAll} aria-busy={stoppingAll}
            onClick={() => onStop(shells)} onMouseDown={(event) => event.preventDefault()} className={STOP_BUTTON_CLASS}>
            <ButtonFeedback state={stoppingAll ? 'pending' : null}>{t('chat.backgroundShells.stopAll')}</ButtonFeedback>
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{t('contextTooltips.chat.shellStopAll')}</TooltipContent>
    </Tooltip>
  ) : null;
  const wrap = (children: React.ReactNode) => (
    <ActivityItem kind="jobs" icon={shells.length ? 'terminal-box' : images.some(job => job.kind === 'video') ? 'file-video' : 'image'}
      groupAction={stopAll} count={count} title={ariaLabel} label={t('chat.activity.jobs', { count })}>{children}</ActivityItem>
  );
  if (count === 1) {
    return wrap(
      <div role="group" className="@container/jobs border-b border-edge" aria-label={ariaLabel}>
        <ScrollableOverlay outerClassName={listHeight} disableHorizontal preventOverscroll>
          {rows}
        </ScrollableOverlay>
      </div>
    );
  }

  return wrap(
    <div role="group" className="@container/jobs border-b border-edge" aria-label={ariaLabel}>
      {!activity && <div className="flex oc-composer-row items-center gap-2 ps-3 pe-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onToggleExpanded}
              onMouseDown={(event) => event.preventDefault()}
              aria-expanded={expanded}
              aria-controls={expanded ? listId : undefined}
              className="min-w-0 flex-1 shrink justify-start gap-2 px-0 typography-meta font-normal normal-case has-[>svg]:px-0"
            >
              <Icon name={shells.length ? 'terminal-box' : images.some((job) => job.kind === 'video') ? 'file-video' : 'image'} className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-start">
                {images.length === 0
                  ? t('chat.backgroundShells.count', { count })
                  : t('chat.backgroundWork.count', { count })}
              </span>
              <Icon name={expanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-4 shrink-0" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>{t(expanded ? 'contextTooltips.chat.shellsHide' : 'contextTooltips.chat.shellsShow')}</TooltipContent>
        </Tooltip>
        {stopAll}
      </div>}
      {expanded || activity ? (
        <ScrollableOverlay id={listId} outerClassName={listHeight} disableHorizontal preventOverscroll>
          {rows}
        </ScrollableOverlay>
      ) : null}
    </div>
  );
};

/** Origins need the directory sync store, so only this subtree requires a `SyncProvider`. */
const StripWithOrigins: React.FC<{
  sessionId: string;
  directory?: string;
  shells: readonly TrackedShell[];
  images: readonly RunningMediaJob[];
  expanded: boolean;
  onToggleExpanded: () => void;
  listId: string;
  stoppingIds: ReadonlySet<string>;
  onStop: (shells: readonly TrackedShell[]) => void;
  onStopOne: (shell: TrackedShell) => void;
  onGoTo: (shell: TrackedShell, messageID: string) => void;
}> = ({ directory, shells, ...rest }) => {
  const origins = useShellOrigins(shells, directory);
  return <StripView directory={directory} shells={shells} origins={origins} {...rest} />;
};

const EMPTY_ORIGINS: ReadonlyMap<string, ShellOrigin> = new Map();

export const BackgroundShellsStrip: React.FC<BackgroundShellsStripProps> = React.memo(({ sessionId, directory }) => {
  const shells = useSessionTreeShells(sessionId ?? '');
  const images = useSessionTreeImages(sessionId ?? '');
  const hasRuntime = useHasSyncRuntime();
  const [expanded, setExpanded] = React.useState(false);
  const listId = React.useId();
  const { stoppingIds, stop } = useStopShells(sessionId ?? '', directory);
  const stopOne = React.useCallback((shell: TrackedShell) => stop([shell]), [stop]);
  const toggleExpanded = React.useCallback(() => setExpanded((value) => !value), []);
  const goToMessage = React.useCallback((shell: TrackedShell, messageID: string) => {
    // The row itself stays non-clickable to avoid accidental jumps; only this
    // button navigates, through the same message-link request links and search
    // use, so older history loads and the target highlights.
    if (shell.sessionID !== sessionId) {
      useSessionUIStore.getState().setCurrentSession(shell.sessionID, shell.directory);
    }
    requestMessageFocus(shell.sessionID, messageID);
  }, [sessionId]);

  const count = shells.length + images.length;
  if (!sessionId || count === 0) return null;

  if (!hasRuntime) {
    return (
      <StripView
        sessionId={sessionId}
        directory={directory}
        shells={shells}
        images={images}
        origins={EMPTY_ORIGINS}
        expanded={expanded}
        onToggleExpanded={toggleExpanded}
        listId={listId}
        stoppingIds={stoppingIds}
        onStop={stop}
        onStopOne={stopOne}
        onGoTo={goToMessage}
      />
    );
  }

  return (
    <StripWithOrigins
      sessionId={sessionId}
      directory={directory}
      shells={shells}
      images={images}
      expanded={expanded}
      onToggleExpanded={toggleExpanded}
      listId={listId}
      stoppingIds={stoppingIds}
      onStop={stop}
      onStopOne={stopOne}
      onGoTo={goToMessage}
    />
  );
});

BackgroundShellsStrip.displayName = 'BackgroundShellsStrip';
