import { useCallback, useEffect, useState } from 'react';
import { DEVICE_PRESENCE_HEARTBEAT_MS, deviceListSchema, type DeviceList } from '../contracts';
import { reportDevicePresence } from '../device-presence';
import { request } from '../security';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { useAppRouter } from '../routing/app-router';
import { Journal } from '../journal/Journal';
import { DevicesPanel } from './DevicesPanel';
import { OfflinePanel } from './OfflinePanel';
import { devicesRu } from './devices-ru';
import './devices.css';

type DevicesTab = 'devices' | 'offline' | 'journal';

const tabs: { key: DevicesTab; label: string }[] = [
  { key: 'devices', label: settingsRu.devicesList },
  { key: 'offline', label: ru.offlineMode },
  { key: 'journal', label: ru.adminPanel.journalTitle },
];

export function DevicesPage({
  userId,
  reloadKey,
  onForgetCurrent,
  onChange,
  onDeviceChange,
}: {
  userId: string;
  reloadKey?: number | undefined;
  onForgetCurrent: () => Promise<void>;
  onChange: () => void;
  onDeviceChange?: (() => void) | undefined;
}) {
  const router = useAppRouter();
  const active: DevicesTab =
    router.query.tab === 'offline' ? 'offline' : router.query.tab === 'journal' ? 'journal' : 'devices';
  const [list, setList] = useState<DeviceList>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      // Сначала подтверждаем соединение текущего устройства, затем читаем роли,
      // чтобы текущая карточка не мигала «Авторизован» из-за гонки запросов.
      await reportDevicePresence(true);
      setList(await request('devices', deviceListSchema));
    } catch {
      setLoadError(ru.connectionError);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (active !== 'devices') return;
    const refresh = () => {
      if (!document.hidden && navigator.onLine) void loadDevices();
    };
    const timer = window.setInterval(refresh, DEVICE_PRESENCE_HEARTBEAT_MS);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    const onOnline = () => refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [active, loadDevices]);

  function tabHref(tab: DevicesTab) {
    const params = new URLSearchParams(router.search.startsWith('?') ? router.search.slice(1) : router.search);
    if (tab === 'devices') params.delete('tab');
    else params.set('tab', tab);
    const search = params.toString();
    return router.path + (search ? '?' + search : '') + router.hash;
  }

  function selectTab(tab: DevicesTab) {
    const href = tabHref(tab);
    if (href === router.path + router.search + router.hash) return;
    router.navigate(href);
  }

  function openDeviceJournal(deviceId: string) {
    const params = new URLSearchParams({ tab: 'journal', device: deviceId });
    router.navigate(router.path + '?' + params.toString() + router.hash);
  }

  return (
    <div className="devices-page">
      <div className="devices-tabs" role="tablist" aria-label={devicesRu.tabsLabel}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={'devices-tab-' + tab.key}
            aria-selected={active === tab.key}
            aria-controls={'devices-panel-' + tab.key}
            className={'devices-tab' + (active === tab.key ? ' active' : '')}
            onClick={() => selectTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <section
        id="devices-panel-devices"
        role="tabpanel"
        aria-labelledby="devices-tab-devices"
        hidden={active !== 'devices'}
        className="devices-tabpanel"
      >
        <DevicesPanel
          userId={userId}
          list={list}
          loading={loading}
          loadError={loadError}
          reload={loadDevices}
          onForgetCurrent={onForgetCurrent}
          onDeviceChange={onDeviceChange}
          onChange={onChange}
          onOpenJournal={openDeviceJournal}
        />
      </section>
      <section
        id="devices-panel-offline"
        role="tabpanel"
        aria-labelledby="devices-tab-offline"
        hidden={active !== 'offline'}
        className="devices-tabpanel"
      >
        <OfflinePanel userId={userId} list={list} loadError={loadError} reloadDevices={loadDevices} />
      </section>
      <section
        id="devices-panel-journal"
        role="tabpanel"
        aria-labelledby="devices-tab-journal"
        hidden={active !== 'journal'}
        className="devices-tabpanel settings-journal"
      >
        <Journal
          userId={userId}
          reloadKey={reloadKey}
          title={ru.adminPanel.journalTitle}
          hint={ru.adminPanel.personalJournalHint}
        />
      </section>
    </div>
  );
}
