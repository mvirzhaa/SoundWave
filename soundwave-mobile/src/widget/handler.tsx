'use no memo';
/**
 * Penangan klik & pembaruan widget (berjalan sebagai "headless task" react-native-android-widget).
 * Dipanggil juga saat aplikasi belum dibuka, jadi tidak boleh bergantung pada komponen React aplikasi.
 */
import React from 'react';
import { Linking } from 'react-native';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { getWidgetControls, widgetLink, type WidgetCommand, type WidgetTarget } from './bridge';
import { SoundWaveWidget } from './SoundWaveWidget';
import { readState } from './state';

const CMDS: WidgetCommand[] = ['toggle', 'next', 'prev', 'shuffle', 'play'];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const { widgetInfo, widgetAction, clickAction, clickActionData, renderWidget } = props;
  if (widgetAction === 'WIDGET_DELETED') return;
  const withList = widgetInfo.widgetName === 'SoundWaveList';
  const controls = getWidgetControls();

  if (widgetAction === 'WIDGET_CLICK' && clickAction === 'CMD') {
    const cmd = clickActionData?.cmd as WidgetCommand;
    const id = typeof clickActionData?.id === 'string' ? clickActionData.id : undefined;
    const to = clickActionData?.to === 'play' || clickActionData?.to === 'pause' ? (clickActionData.to as WidgetTarget) : undefined;
    if (CMDS.includes(cmd)) {
      if (controls) {
        try { controls.run(cmd, id, to); } catch { /* pemutar sedang dimuat ulang */ }
        // Beri waktu status pemutar berubah lalu gambar ulang LANGSUNG dari sini (tidak menunggu WidgetSync),
        // supaya ikon putar/jeda selalu mengikuti kondisi sebenarnya.
        if (cmd === 'toggle' && to) {
          for (let i = 0; i < 12; i++) { await sleep(80); if (controls.state().playing === (to === 'play')) break; }
        } else {
          await sleep(250);
        }
        const now = getWidgetControls() ?? controls;
        renderWidget(<SoundWaveWidget s={now.state()} warm withList={withList} />);
        return;
      }
      // Aplikasi tidak sedang berjalan: coba buka aplikasi dengan perintah itu. Bila sistem melarang membuka
      // aplikasi dari latar belakang, widget digambar ulang sehingga ketukan berikutnya membuka aplikasi.
      try { await Linking.openURL(widgetLink(cmd, id, to)); } catch { /* ditangani lewat gambar ulang di bawah */ }
    }
  }

  const live = getWidgetControls();
  const s = live ? live.state() : { ...readState(), playing: false, hasQueue: false };
  renderWidget(<SoundWaveWidget s={s} warm={Boolean(live)} withList={withList} />);
}
