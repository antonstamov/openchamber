import React from 'react';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { isChatDirectoryForHome } from '@/lib/chatDirectories';
import { useSpaceProjectDirectory } from '@/lib/spaces/spaces-store';
import { resolveProjectForSessionDirectory } from '@/lib/projectResolution';
import type { ProjectEntry } from '@/lib/api/types';
import type { WorktreeMetadata } from '@/types/worktree';
import { isDesktopShell } from '@/lib/desktop';
import { desktopHostsGet, redactSensitiveUrl } from '@/lib/desktopHosts';
import { LOCAL_HOST_ID, resolveCurrentDesktopHost, runtimeKeyForDesktopHost, withLocalDesktopHost } from '@/lib/desktopCurrentHost';
import { setDesktopWindowTitle } from '@/lib/desktopNative';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useI18n } from '@/lib/i18n';
import { isContextWindow } from '@/lib/contextWindow/role';
import { isMiniChatWindow } from '@/lib/miniChatWindow';

const APP_TITLE = 'OpenChamber';

const formatProjectLabel = (label: string): string => label.trim();

const getProjectNameFromPath = (path: string): string => {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? '';
};

const buildWindowTitle = (projectLabel: string | null, windowLabel: string | null, instanceLabel: string | null): string => {
  const parts = [projectLabel, windowLabel, instanceLabel, APP_TITLE].filter((part): part is string => typeof part === 'string' && part.trim().length > 0);
  return parts.join(' | ');
};

export const resolveWindowTitleProject = ({
  projects,
  worktreesByProject,
  currentSessionDirectory,
  activeProjectId,
  isChat,
  spaceProjectDirectory,
}: {
  projects: ProjectEntry[];
  worktreesByProject: Map<string, WorktreeMetadata[]>;
  currentSessionDirectory: string | null;
  activeProjectId: string | null;
  isChat: boolean;
  spaceProjectDirectory: string | null;
}): ProjectEntry | null => {
  // A selected session owns the title. A chat session resolves to no project,
  // so a stale global activeProjectId must not leak into the title.
  if (currentSessionDirectory) {
    if (isChat) {
      return null;
    }
    return resolveProjectForSessionDirectory(projects, worktreesByProject, currentSessionDirectory, spaceProjectDirectory);
  }
  if (!activeProjectId) {
    return null;
  }
  return projects.find((project) => project.id === activeProjectId) ?? null;
};

export const useWindowTitle = () => {
  const { t } = useI18n();
  const runtimeKey = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey, getRuntimeKey);
  const windowLabel = isContextWindow()
    ? t('contextPanel.window.title')
    : isMiniChatWindow() ? t('miniChat.window.title') : null;
  const projects = useProjectsStore((state) => state.projects);
  const activeProjectId = useProjectsStore((state) => state.activeProjectId);
  const currentSessionDirectory = useSessionUIStore((state) => state.currentSessionDirectory);
  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const homeDirectory = useDirectoryStore((state) => state.homeDirectory);
  // Subscribed so a space session picks up its project when the spaces list
  // arrives after the session was selected.
  const spaceProjectDirectory = useSpaceProjectDirectory(currentSessionDirectory);
  const isChat = isChatDirectoryForHome(currentSessionDirectory, homeDirectory);

  const activeProject = React.useMemo(() => resolveWindowTitleProject({
    projects,
    worktreesByProject: availableWorktreesByProject,
    currentSessionDirectory,
    activeProjectId,
    isChat,
    spaceProjectDirectory,
  }), [projects, availableWorktreesByProject, currentSessionDirectory, activeProjectId, isChat, spaceProjectDirectory]);

  const projectLabel = React.useMemo(() => {
    if (!activeProject) {
      return null;
    }

    const label = activeProject.label?.trim();
    if (label) {
      return formatProjectLabel(label);
    }

    const pathName = getProjectNameFromPath(activeProject.path);
    if (pathName) {
      return formatProjectLabel(pathName);
    }

    return null;
  }, [activeProject]);

  const [instance, setInstance] = React.useState<{ runtimeKey: string; label: string } | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined' || !isDesktopShell()) {
      return;
    }

    let cancelled = false;

    const refreshInstanceLabel = async () => {
      try {
        const cfg = await desktopHostsGet();
        if (cancelled || getRuntimeKey() !== runtimeKey) return;
        const host = cfg.hosts.find((entry) => runtimeKeyForDesktopHost(entry) === runtimeKey)
          ?? resolveCurrentDesktopHost(withLocalDesktopHost(cfg.hosts, cfg.localOrigin));
        const label = host.id === LOCAL_HOST_ID
          ? t('desktopHostSwitcher.instance.local')
          : host.id === 'custom' && !host.url
            ? t('desktopHostSwitcher.instance.fallback')
            : redactSensitiveUrl(host.label.trim()) || t('desktopHostSwitcher.instance.fallback');
        setInstance({ runtimeKey, label });
      } catch {
        return;
      }
    };

    void refreshInstanceLabel();

    const handleFocus = () => {
      void refreshInstanceLabel();
    };

    window.addEventListener('focus', handleFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocus);
    };
  }, [runtimeKey, t]);

  const instanceLabel = !isDesktopShell()
    ? null
    : instance?.runtimeKey === runtimeKey
      ? instance.label
      : t(runtimeKey === LOCAL_HOST_ID ? 'desktopHostSwitcher.instance.local' : 'desktopHostSwitcher.instance.fallback');
  const title = buildWindowTitle(projectLabel, windowLabel, instanceLabel);

  React.useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = title;
    }

    if (!isDesktopShell()) {
      return;
    }

    const applyTitle = async () => {
      try {
        const isMac = typeof navigator !== 'undefined' && /Macintosh|Mac OS X/.test(navigator.userAgent || '');
        if (isMac) {
          return;
        }

        await setDesktopWindowTitle(title);
      } catch {
        return;
      }
    };

    void applyTitle();
  }, [title]);
};
