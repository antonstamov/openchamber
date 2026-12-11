import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { isSettingsAnchorAvailable, type SettingsSearchAvailabilityContext } from '@/lib/settings/search';

type FieldModule = typeof import('./DictationMicrophoneField');

let DictationMicrophoneField: FieldModule['DictationMicrophoneField'];
let createRoot: typeof import('react-dom/client').createRoot;

const loadAfterDom = async () => {
  ({ createRoot } = await import('react-dom/client'));
  ({ DictationMicrophoneField } = await import('./DictationMicrophoneField'));
};

type PlatformKind = 'web' | 'android' | 'ios' | 'desktop' | 'vscode';

const setPlatform = (kind: PlatformKind) => {
  const w = window as unknown as Record<string, unknown>;
  delete w.Capacitor;
  delete w.__OPENCHAMBER_ELECTRON__;
  delete w.__VSCODE_CONFIG__;
  if (kind === 'android') {
    w.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true };
  }
  if (kind === 'ios') {
    w.Capacitor = { getPlatform: () => 'ios', isNativePlatform: () => true };
  }
  if (kind === 'desktop') {
    w.__OPENCHAMBER_ELECTRON__ = { runtime: 'electron' };
  }
  if (kind === 'vscode') {
    w.__VSCODE_CONFIG__ = {};
  }
};

const searchCtxFor = (kind: PlatformKind): SettingsSearchAvailabilityContext => {
  const base = {
    isDesktopLocalOrigin: false,
    isMac: false,
    isWindows: false,
    isLinux: false,
    routingAvailable: false,
    enterpriseMode: false,
    jevBlockedByEnterprise: false,
    accountsAvailable: false,
    voiceSettings: {
      showMessageTTSButtons: false,
      autoReadAloudEnabled: false,
      voiceProvider: 'browser' as const,
      dictationEnabled: true,
      sttProvider: 'local' as const,
    },
  };
  switch (kind) {
    case 'android':
    case 'ios':
      return { ...base, isVSCode: false, isWeb: false, isDesktop: false, isMobile: true };
    case 'desktop':
      return { ...base, isVSCode: false, isWeb: false, isDesktop: true, isMobile: false };
    case 'vscode':
      return { ...base, isVSCode: true, isWeb: false, isDesktop: false, isMobile: false };
    default:
      return { ...base, isVSCode: false, isWeb: true, isDesktop: false, isMobile: false };
  }
};

describe('DictationMicrophoneField platform visibility', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root | null;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;
  let initialConfig: ReturnType<typeof useConfigStore.getState>;

  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'ResizeObserver', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver'];

  beforeEach(async () => {
    windowInstance = new Window();
    initialConfig = useConfigStore.getState();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
      requestAnimationFrame: windowInstance.requestAnimationFrame.bind(windowInstance),
      cancelAnimationFrame: windowInstance.cancelAnimationFrame.bind(windowInstance),
      MutationObserver: windowInstance.MutationObserver,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = null;
    await loadAfterDom();
  });

  afterEach(async () => {
    try {
      if (root) await act(async () => root?.unmount());
    } finally {
      root = null;
      useConfigStore.setState(initialConfig);
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  const renderField = async (kind: PlatformKind) => {
    setPlatform(kind);
    useConfigStore.setState({ dictationEnabled: true });
    if (!root) root = createRoot(host);
    await act(async () => root?.render(
      <I18nProvider>
        <DictationMicrophoneField />
      </I18nProvider>,
    ));
  };

  const anchor = () => host.querySelector('[data-settings-item="voice.microphone-source"]');

  test('android renders the microphone switch and keeps it searchable', async () => {
    await renderField('android');
    expect(anchor()).not.toBeNull();
    expect(isSettingsAnchorAvailable('voice.microphone-source', searchCtxFor('android'))).toBe(true);
  });

  test('web hides the microphone switch with no UI trace and drops it from search', async () => {
    await renderField('web');
    expect(anchor()).toBeNull();
    expect(host.textContent).not.toContain('icrophone');
    expect(isSettingsAnchorAvailable('voice.microphone-source', searchCtxFor('web'))).toBe(false);
  });

  test('desktop hides the microphone switch with no UI trace and drops it from search', async () => {
    await renderField('desktop');
    expect(anchor()).toBeNull();
    expect(host.textContent).not.toContain('icrophone');
    expect(isSettingsAnchorAvailable('voice.microphone-source', searchCtxFor('desktop'))).toBe(false);
  });

  test('vscode hides the microphone switch with no UI trace and drops it from search', async () => {
    await renderField('vscode');
    expect(anchor()).toBeNull();
    expect(host.textContent).not.toContain('icrophone');
    expect(isSettingsAnchorAvailable('voice.microphone-source', searchCtxFor('vscode'))).toBe(false);
  });

  test('ios hides the microphone switch as a consequence of the android-only gate', async () => {
    await renderField('ios');
    expect(anchor()).toBeNull();
    expect(isSettingsAnchorAvailable('voice.microphone-source', searchCtxFor('ios'))).toBe(false);
  });
});
